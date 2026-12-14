"""Lightweight K12 Study Companion API (Profiles, Materials, Targeted Quizzes, Mistakes, Tutor)."""

from __future__ import annotations

import asyncio
import json
import mimetypes
import re
import secrets
from collections import Counter
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse, Response
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.obsidian_sync import obsidian_sync
from app.core.study_engine import (
    DEFAULT_SUBJECTS,
    _next_review_iso,
    ask_study_tutor,
    auto_grade_study_quiz,
    create_study_reminder,
    ensure_default_study_profile,
    ensure_subject_folders,
    extract_question_from_upload,
    generate_quiz_pdf_bytes,
    generate_targeted_quiz,
    get_active_study_profile,
    grade_study_quiz,
    normalize_quiz_question,
    parse_material_with_ai_vision,
    parse_single_material,
    parse_study_materials_batch,
    parse_subjects,
    render_material_page_image,
    render_material_preview_html,
    render_quiz_markdown,
    resolve_material_file_path,
    resolve_materials_dir,
    review_study_mistake,
    save_quiz_pdf_to_downloads,
    save_uploaded_material,
    scan_study_materials,
)
from app.core.url_guard import verify_scoped_token
from app.db.database import get_db, get_session_factory
from app.db.models import StudyMaterial, StudyMistake, StudyProfile, StudyQuiz
from app.schemas import (
    StudyBatchParseRequest,
    StudyBatchParseResponse,
    StudyMaterialResponse,
    StudyMistakeCreate,
    StudyMistakeResponse,
    StudyMistakeReviewRequest,
    StudyMistakeUpdate,
    StudyOverviewResponse,
    StudyProfileCreate,
    StudyProfileResponse,
    StudyProfileUpdate,
    StudyQuizAutoGradeRequest,
    StudyQuizAutoGradeResponse,
    StudyQuizGenerateRequest,
    StudyQuizGradeRequest,
    StudyQuizQuestion,
    StudyQuizResponse,
    StudyScanResponse,
    StudyTutorExtractResponse,
    StudyTutorRequest,
    StudyTutorResponse,
)

router = APIRouter(
    prefix="/api/v1/study",
    tags=["study"],
    dependencies=[Depends(require_auth)],
)

# Public-link router for direct mobile/WeChat PDF opening (validates Bearer, Cookie, or ?token=)
pdf_router = APIRouter(prefix="/api/v1/study", tags=["study"])


def _require_auth_for_pdf(
    request: Request,
    authorization: str | None = Header(default=None),
    hyperman_token: str | None = Cookie(default=None),
    token: str | None = Query(default=None),
) -> str:
    provided = ""
    if authorization and authorization.startswith("Bearer "):
        provided = authorization.removeprefix("Bearer ").strip()
    elif hyperman_token:
        provided = hyperman_token.strip()
    elif token:
        provided = token.strip()

    if not provided:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing auth token",
        )
    if secrets.compare_digest(provided, cfg_module.settings.auth_token):
        return provided
    quiz_id = request.path_params.get("quiz_id")
    if quiz_id and verify_scoped_token(
        cfg_module.settings.auth_token, f"quiz_pdf:{quiz_id}", provided
    ):
        return provided
    material_id = request.path_params.get("material_id")
    if material_id and verify_scoped_token(
        cfg_module.settings.auth_token, f"material_page:{material_id}", provided
    ):
        return provided
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid auth token",
    )


@pdf_router.get("/quizzes/{quiz_id}/pdf", dependencies=[Depends(_require_auth_for_pdf)])
async def get_quiz_pdf(
    quiz_id: str,
    include_answers: bool = Query(default=False),
    download: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> Response:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")

    def _render() -> bytes:
        with get_session_factory()() as bg_db:
            q = bg_db.get(StudyQuiz, quiz_id)
            if not q:
                raise FileNotFoundError("Quiz not found")
            return generate_quiz_pdf_bytes(bg_db, q, include_answers=include_answers)

    pdf_bytes = await asyncio.to_thread(_render)
    suffix = "答案解析" if include_answers else "练习卷"
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", quiz.title or quiz.subject).strip("_")[:50]
    filename = f"{safe_title}_{suffix}.pdf"
    encoded_name = quote(filename)
    disposition = "attachment" if download else "inline"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{encoded_name}",
            "Cache-Control": "no-store",
        },
    )


@pdf_router.get(
    "/materials/{material_id}/page-image",
    dependencies=[Depends(_require_auth_for_pdf)],
)
async def get_material_page_image(
    material_id: str,
    page: int = Query(default=1, ge=1, le=60),
    db: Session = Depends(get_db),
) -> Response:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")

    def _render() -> tuple[bytes, str]:
        with get_session_factory()() as bg_db:
            mat = bg_db.get(StudyMaterial, material_id)
            if not mat:
                raise FileNotFoundError("Material not found")
            return render_material_page_image(bg_db, mat, page=page)

    try:
        img_bytes, media_type = await asyncio.to_thread(_render)
    except (ValueError, FileNotFoundError, RuntimeError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return Response(
        content=img_bytes,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.post("/quizzes/{quiz_id}/save-pdf")
async def save_quiz_pdf(
    quiz_id: str,
    include_answers: bool = Query(default=False),
    open_app: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")

    def _run() -> dict[str, object]:
        with get_session_factory()() as bg_db:
            q = bg_db.get(StudyQuiz, quiz_id)
            if not q:
                raise FileNotFoundError("Quiz not found")
            return save_quiz_pdf_to_downloads(
                bg_db,
                q,
                include_answers=include_answers,
                open_app=open_app,
            )

    return await asyncio.to_thread(_run)


def _profile_to_response(p: StudyProfile) -> StudyProfileResponse:
    base_dir, is_custom = resolve_materials_dir(p)
    return StudyProfileResponse(
        id=p.id,
        name=p.name,
        stage=p.stage,
        grade=p.grade,
        subjects=parse_subjects(p.subjects_json),
        materials_dir=str(base_dir),
        is_custom_dir=is_custom,
        is_active=bool(p.is_active),
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def _material_to_response(m: StudyMaterial, include_text: bool = False) -> StudyMaterialResponse:
    topics: list[str] = []
    try:
        parsed = json.loads(m.topics_json or "[]")
        if isinstance(parsed, list):
            topics = [str(t) for t in parsed if str(t).strip()]
    except json.JSONDecodeError:
        topics = []
    return StudyMaterialResponse(
        id=m.id,
        profile_id=m.profile_id,
        subject=m.subject,
        title=m.title,
        rel_path=m.rel_path,
        file_ext=m.file_ext,
        file_size=m.file_size,
        page_count=m.page_count,
        summary=m.summary,
        topics=topics,
        parse_status=m.parse_status,
        parse_error=m.parse_error,
        text_length=len(m.extracted_text or ""),
        extracted_text=m.extracted_text if include_text else None,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _quiz_to_response(q: StudyQuiz, generated_by_llm: bool = True) -> StudyQuizResponse:
    raw_qs = json.loads(q.questions_json or "[]")
    questions = [
        StudyQuizQuestion(
            **normalize_quiz_question(
                item,
                index=int(item.get("index") or idx),
                subject=q.subject,
            )
        )
        for idx, item in enumerate(raw_qs, start=1)
        if isinstance(item, dict)
    ]
    return StudyQuizResponse(
        id=q.id,
        profile_id=q.profile_id,
        subject=q.subject,
        title=q.title,
        difficulty=q.difficulty,
        used_mistakes=bool(q.used_mistakes),
        source_material_ids=json.loads(q.source_material_ids_json or "[]"),
        source_titles=json.loads(q.source_titles_json or "[]"),
        questions=questions,
        total_count=q.total_count,
        correct_count=q.correct_count,
        wrong_count=q.wrong_count,
        status=q.status,
        obsidian_note_id=q.obsidian_note_id,
        generated_by_llm=generated_by_llm,
        created_at=q.created_at,
        updated_at=q.updated_at,
    )


def _mistake_to_response(m: StudyMistake) -> StudyMistakeResponse:
    return StudyMistakeResponse(
        id=m.id,
        profile_id=m.profile_id,
        subject=m.subject,
        knowledge_point=m.knowledge_point,
        error_reason=m.error_reason,
        question_text=m.question_text,
        student_answer=m.student_answer,
        correct_answer=m.correct_answer,
        analysis=m.analysis,
        source_ref=m.source_ref,
        mastery_status=m.mastery_status,
        review_count=m.review_count,
        next_review_at=m.next_review_at,
        reminder_id=m.reminder_id,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


# --- Overview & Profiles ---


@router.get("/overview", response_model=StudyOverviewResponse)
def get_study_overview(
    profile_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> StudyOverviewResponse:
    profile = get_active_study_profile(db, profile_id)
    mats = db.scalars(
        select(StudyMaterial).where(StudyMaterial.profile_id == profile.id)
    ).all()
    by_subj: dict[str, int] = {}
    for m in mats:
        by_subj[m.subject] = by_subj.get(m.subject, 0) + 1

    quizzes_count = (
        db.scalar(
            select(func.count())
            .select_from(StudyQuiz)
            .where(StudyQuiz.profile_id == profile.id)
        )
        or 0
    )

    mistakes = db.scalars(
        select(StudyMistake).where(
            StudyMistake.profile_id == profile.id,
            StudyMistake.mastery_status != "mastered",
        )
    ).all()
    now_iso = utc_now_iso()
    due_count = sum(1 for m in mistakes if m.next_review_at and m.next_review_at <= now_iso)
    kp_counter = Counter((m.subject, m.knowledge_point) for m in mistakes)
    weak_points = [
        {"subject": subj, "knowledge_point": kp, "count": cnt}
        for (subj, kp), cnt in kp_counter.most_common(6)
    ]

    return StudyOverviewResponse(
        active_profile=_profile_to_response(profile),
        materials_count=len(mats),
        materials_by_subject=by_subj,
        quizzes_count=int(quizzes_count),
        unmastered_mistakes=len(mistakes),
        due_review_mistakes=due_count,
        weak_points=weak_points,
    )


@router.get("/profiles", response_model=list[StudyProfileResponse])
def list_profiles(db: Session = Depends(get_db)) -> list[StudyProfileResponse]:
    ensure_default_study_profile(db)
    rows = db.scalars(
        select(StudyProfile).order_by(StudyProfile.is_active.desc(), StudyProfile.created_at.asc())
    ).all()
    return [_profile_to_response(r) for r in rows]


@router.post("/profiles", response_model=StudyProfileResponse, status_code=status.HTTP_201_CREATED)
async def create_profile(
    payload: StudyProfileCreate,
    db: Session = Depends(get_db),
) -> StudyProfileResponse:
    now = utc_now_iso()
    cleaned_subjects = [s.strip() for s in payload.subjects if s.strip()] or list(DEFAULT_SUBJECTS)
    if payload.is_active:
        db.execute(update(StudyProfile).values(is_active=0))
    profile = StudyProfile(
        id=new_ulid("stu"),
        name=payload.name.strip(),
        stage=payload.stage,
        grade=payload.grade.strip(),
        subjects_json=json.dumps(cleaned_subjects, ensure_ascii=False),
        materials_dir=(payload.materials_dir.strip() if payload.materials_dir else None) or None,
        is_active=1 if payload.is_active else 0,
        created_at=now,
        updated_at=now,
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    base_dir, _ = resolve_materials_dir(profile)
    ensure_subject_folders(base_dir, cleaned_subjects)
    await event_hub.broadcast("study.updated", {"action": "profile_created", "id": profile.id})
    return _profile_to_response(profile)


@router.patch("/profiles/{profile_id}", response_model=StudyProfileResponse)
async def update_profile(
    profile_id: str,
    payload: StudyProfileUpdate,
    db: Session = Depends(get_db),
) -> StudyProfileResponse:
    profile = db.get(StudyProfile, profile_id)
    if not profile:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study profile not found")

    if payload.name is not None:
        profile.name = payload.name.strip()
    if payload.stage is not None:
        profile.stage = payload.stage
    if payload.grade is not None:
        profile.grade = payload.grade.strip()
    if payload.subjects is not None:
        cleaned = [s.strip() for s in payload.subjects if s.strip()] or list(DEFAULT_SUBJECTS)
        profile.subjects_json = json.dumps(cleaned, ensure_ascii=False)
    if payload.materials_dir is not None:
        profile.materials_dir = payload.materials_dir.strip() or None
    if payload.is_active is True:
        db.execute(update(StudyProfile).values(is_active=0))
        profile.is_active = 1

    profile.updated_at = utc_now_iso()
    db.commit()
    db.refresh(profile)
    base_dir, _ = resolve_materials_dir(profile)
    ensure_subject_folders(base_dir, parse_subjects(profile.subjects_json))
    await event_hub.broadcast("study.updated", {"action": "profile_updated", "id": profile.id})
    return _profile_to_response(profile)


@router.delete("/profiles/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(profile_id: str, db: Session = Depends(get_db)) -> None:
    total = db.scalar(select(func.count()).select_from(StudyProfile)) or 0
    if total <= 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="至少保留一个学习档案",
        )
    profile = db.get(StudyProfile, profile_id)
    if not profile:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study profile not found")
    db.delete(profile)
    db.commit()
    await event_hub.broadcast("study.updated", {"action": "profile_deleted", "id": profile_id})


# --- Local Materials Library (Fixed Folder PDF/Word Sync + Upload) ---


@router.get("/materials", response_model=list[StudyMaterialResponse])
def list_materials(
    profile_id: str | None = Query(default=None),
    subject: str | None = Query(default=None),
    q: str | None = Query(default=None),
    include_text: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[StudyMaterialResponse]:
    profile = get_active_study_profile(db, profile_id)
    stmt = select(StudyMaterial).where(StudyMaterial.profile_id == profile.id)
    if subject and subject != "all":
        stmt = stmt.where(StudyMaterial.subject == subject)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                StudyMaterial.title.ilike(like),
                StudyMaterial.rel_path.ilike(like),
                StudyMaterial.topics_json.ilike(like),
                StudyMaterial.extracted_text.ilike(like),
            )
        )
    rows = db.scalars(stmt.order_by(StudyMaterial.updated_at.desc())).all()
    return [_material_to_response(r, include_text=include_text) for r in rows]


@router.get("/materials/{material_id}", response_model=StudyMaterialResponse)
def get_material(material_id: str, db: Session = Depends(get_db)) -> StudyMaterialResponse:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    return _material_to_response(row, include_text=True)


@router.get("/materials/{material_id}/file")
def get_material_file(material_id: str, db: Session = Depends(get_db)) -> FileResponse:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    try:
        file_path = resolve_material_file_path(db, row)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    media_type = mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
    encoded_name = quote(file_path.name)
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{encoded_name}"},
    )


@router.get("/materials/{material_id}/preview-html")
def get_material_preview_html(material_id: str, db: Session = Depends(get_db)) -> dict[str, str]:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    try:
        html_doc = render_material_preview_html(db, row)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"html": html_doc, "title": row.title, "file_ext": row.file_ext}


@router.post("/materials/{material_id}/ai-vision", response_model=StudyMaterialResponse)
async def ai_vision_parse_material(
    material_id: str,
    max_pages: int = Query(default=8, ge=1, le=20),
    db: Session = Depends(get_db),
) -> StudyMaterialResponse:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    try:
        updated = await parse_material_with_ai_vision(db, row, max_pages=max_pages)
    except (ValueError, FileNotFoundError, RuntimeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("study.updated", {"action": "material_vision_parsed", "id": row.id})
    await event_hub.broadcast("llm.updated", {"action": "usage", "feature": "study_vision"})
    return _material_to_response(updated, include_text=True)


@router.post("/materials/scan", response_model=StudyScanResponse)
async def scan_materials(
    profile_id: str | None = Query(default=None),
    index_only: bool = Query(default=False),
    parse_limit: int = Query(default=5, ge=0, le=20),
    db: Session = Depends(get_db),
) -> StudyScanResponse:
    profile = get_active_study_profile(db, profile_id)
    pid = profile.id

    def _run() -> dict:
        with get_session_factory()() as bg_db:
            prof = get_active_study_profile(bg_db, pid)
            return scan_study_materials(
                bg_db,
                prof,
                index_only=index_only,
                parse_limit=parse_limit,
            )

    res = await asyncio.to_thread(_run)
    await event_hub.broadcast("study.updated", {"action": "materials_scanned"})
    return StudyScanResponse(**res)


@router.post("/materials/parse-batch", response_model=StudyBatchParseResponse)
async def parse_materials_batch(
    payload: StudyBatchParseRequest,
    db: Session = Depends(get_db),
) -> StudyBatchParseResponse:
    profile = get_active_study_profile(db, payload.profile_id)
    pid = profile.id

    def _run() -> StudyBatchParseResponse:
        with get_session_factory()() as bg_db:
            prof = get_active_study_profile(bg_db, pid)
            res = parse_study_materials_batch(
                bg_db,
                prof,
                material_ids=payload.material_ids or None,
                subject=payload.subject,
                limit=payload.limit,
                force=payload.force,
            )
            return StudyBatchParseResponse(
                processed=res["processed"],
                succeeded=res["succeeded"],
                empty_scanned=res["empty_scanned"],
                failed=res["failed"],
                remaining_pending=res["remaining_pending"],
                items=[_material_to_response(m, include_text=False) for m in res["items"]],
            )

    out = await asyncio.to_thread(_run)
    await event_hub.broadcast("study.updated", {"action": "materials_parsed"})
    return out


@router.post("/materials/{material_id}/parse", response_model=StudyMaterialResponse)
async def parse_one_material(
    material_id: str,
    db: Session = Depends(get_db),
) -> StudyMaterialResponse:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    mid = row.id

    def _run() -> StudyMaterialResponse:
        with get_session_factory()() as bg_db:
            m = bg_db.get(StudyMaterial, mid)
            if not m:
                raise ValueError("Material not found")
            prof = get_active_study_profile(bg_db, m.profile_id)
            base_dir, _ = resolve_materials_dir(prof)
            updated = parse_single_material(bg_db, m, base_dir)
            return _material_to_response(updated, include_text=True)

    resp = await asyncio.to_thread(_run)
    await event_hub.broadcast("study.updated", {"action": "material_parsed", "id": mid})
    return resp


@router.post(
    "/materials/upload",
    response_model=StudyMaterialResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_material(
    file: UploadFile = File(...),
    subject: str = Form(default="数学"),
    profile_id: str | None = Form(default=None),
    db: Session = Depends(get_db),
) -> StudyMaterialResponse:
    profile = get_active_study_profile(db, profile_id)
    max_bytes = 30 * 1024 * 1024
    buf = bytearray()
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="单文件大小不能超过 30MB",
            )
    raw = bytes(buf)
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传文件为空")
    try:
        mat = save_uploaded_material(db, profile, subject, file.filename or "worksheet.pdf", raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("study.updated", {"action": "material_uploaded", "id": mat.id})
    return _material_to_response(mat, include_text=False)


@router.delete("/materials/{material_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_material(
    material_id: str,
    delete_file: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> None:
    row = db.get(StudyMaterial, material_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Material not found")
    if delete_file and row.profile_id:
        profile = db.get(StudyProfile, row.profile_id)
        if profile:
            base_dir, _ = resolve_materials_dir(profile)
            base_resolved = base_dir.resolve()
            target = (base_resolved / row.rel_path).resolve()
            if target.is_relative_to(base_resolved) and target.exists():
                target.unlink(missing_ok=True)
    db.delete(row)
    db.commit()
    await event_hub.broadcast("study.updated", {"action": "material_deleted", "id": material_id})


# --- Targeted Quiz Generation, Grading & Obsidian Export ---


@router.get("/quizzes", response_model=list[StudyQuizResponse])
def list_quizzes(
    profile_id: str | None = Query(default=None),
    subject: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[StudyQuizResponse]:
    profile = get_active_study_profile(db, profile_id)
    stmt = select(StudyQuiz).where(StudyQuiz.profile_id == profile.id)
    if subject and subject != "all":
        stmt = stmt.where(StudyQuiz.subject == subject)
    rows = db.scalars(stmt.order_by(StudyQuiz.id.desc()).limit(30)).all()
    return [_quiz_to_response(r) for r in rows]


@router.post("/quizzes/generate", response_model=StudyQuizResponse, status_code=201)
async def generate_quiz(
    payload: StudyQuizGenerateRequest,
    db: Session = Depends(get_db),
) -> StudyQuizResponse:
    profile = get_active_study_profile(db, payload.profile_id)
    quiz, by_llm = await generate_targeted_quiz(
        db,
        profile=profile,
        subject=payload.subject.strip(),
        material_ids=payload.material_ids,
        question_count=payload.question_count,
        difficulty=payload.difficulty,
        include_mistakes=payload.include_mistakes,
        focus_note=payload.focus_note,
    )
    await event_hub.broadcast("study.updated", {"action": "quiz_generated", "id": quiz.id})
    return _quiz_to_response(quiz, generated_by_llm=by_llm)


@router.patch("/quizzes/{quiz_id}/grade", response_model=StudyQuizResponse)
async def grade_quiz(
    quiz_id: str,
    payload: StudyQuizGradeRequest,
    db: Session = Depends(get_db),
) -> StudyQuizResponse:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")
    updated, _recorded = grade_study_quiz(
        db,
        quiz=quiz,
        results=[r.model_dump() for r in payload.results],
        auto_record_mistakes=payload.auto_record_mistakes,
        create_review_reminder=payload.create_review_reminder,
    )
    await event_hub.broadcast("study.updated", {"action": "quiz_graded", "id": quiz.id})
    return _quiz_to_response(updated)


@router.post("/quizzes/{quiz_id}/auto-grade", response_model=StudyQuizAutoGradeResponse)
async def auto_grade_quiz(
    quiz_id: str,
    payload: StudyQuizAutoGradeRequest,
    db: Session = Depends(get_db),
) -> StudyQuizAutoGradeResponse:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")
    res = await auto_grade_study_quiz(
        db,
        quiz=quiz,
        answers=[a.model_dump() for a in payload.answers],
    )
    return StudyQuizAutoGradeResponse(**res)


@router.post("/quizzes/{quiz_id}/export-note")
async def export_quiz_note(
    quiz_id: str,
    include_answers: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")
    body = render_quiz_markdown(quiz, include_answers=include_answers)
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Study",
            filename=f"{quiz.created_at[:10]}-{quiz.subject}-{quiz.title[:28]}.md",
            doc_type="study_quiz",
            title=quiz.title,
            tags=["study", quiz.subject],
            body=body,
            related_ids=[quiz.id],
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    quiz.obsidian_note_id = doc.id
    quiz.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}


@router.delete("/quizzes/{quiz_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_quiz(quiz_id: str, db: Session = Depends(get_db)) -> None:
    quiz = db.get(StudyQuiz, quiz_id)
    if not quiz:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found")
    db.delete(quiz)
    db.commit()
    await event_hub.broadcast("study.updated", {"action": "quiz_deleted", "id": quiz_id})


# --- Lightweight Mistake Notebook & Spaced Review ---


@router.get("/mistakes", response_model=list[StudyMistakeResponse])
def list_mistakes(
    profile_id: str | None = Query(default=None),
    subject: str | None = Query(default=None),
    status_filter: str = Query(default="all", alias="status"),
    db: Session = Depends(get_db),
) -> list[StudyMistakeResponse]:
    profile = get_active_study_profile(db, profile_id)
    stmt = select(StudyMistake).where(StudyMistake.profile_id == profile.id)
    if subject and subject != "all":
        stmt = stmt.where(StudyMistake.subject == subject)
    if status_filter and status_filter != "all":
        stmt = stmt.where(StudyMistake.mastery_status == status_filter)
    rows = db.scalars(stmt.order_by(StudyMistake.id.desc()).limit(100)).all()
    return [_mistake_to_response(r) for r in rows]


@router.post("/mistakes", response_model=StudyMistakeResponse, status_code=201)
async def create_mistake(
    payload: StudyMistakeCreate,
    db: Session = Depends(get_db),
) -> StudyMistakeResponse:
    profile = get_active_study_profile(db, payload.profile_id)
    now = utc_now_iso()
    next_rev = _next_review_iso(1)
    mk = StudyMistake(
        id=new_ulid("stk"),
        profile_id=profile.id,
        subject=payload.subject.strip(),
        knowledge_point=payload.knowledge_point.strip() or "综合考点",
        error_reason=payload.error_reason,
        question_text=payload.question_text.strip(),
        student_answer=payload.student_answer.strip() if payload.student_answer else None,
        correct_answer=payload.correct_answer.strip() if payload.correct_answer else None,
        analysis=payload.analysis.strip() if payload.analysis else None,
        source_ref=payload.source_ref.strip() if payload.source_ref else None,
        mastery_status="unmastered",
        review_count=0,
        next_review_at=next_rev,
        created_at=now,
        updated_at=now,
    )
    db.add(mk)
    if payload.create_reminder:
        rem = create_study_reminder(
            db,
            title=f"复盘{mk.subject}错题：{mk.knowledge_point}",
            remind_at=next_rev,
            mistake_id=mk.id,
        )
        mk.reminder_id = rem.id
    db.commit()
    db.refresh(mk)
    await event_hub.broadcast("study.updated", {"action": "mistake_created", "id": mk.id})
    return _mistake_to_response(mk)


@router.patch("/mistakes/{mistake_id}", response_model=StudyMistakeResponse)
async def update_mistake(
    mistake_id: str,
    payload: StudyMistakeUpdate,
    db: Session = Depends(get_db),
) -> StudyMistakeResponse:
    mk = db.get(StudyMistake, mistake_id)
    if not mk:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mistake not found")
    for field in (
        "subject",
        "knowledge_point",
        "error_reason",
        "question_text",
        "student_answer",
        "correct_answer",
        "analysis",
        "source_ref",
        "mastery_status",
    ):
        val = getattr(payload, field)
        if val is not None:
            setattr(mk, field, val.strip() if isinstance(val, str) else val)
    if payload.mastery_status == "mastered":
        mk.next_review_at = None
    mk.updated_at = utc_now_iso()
    db.commit()
    db.refresh(mk)
    await event_hub.broadcast("study.updated", {"action": "mistake_updated", "id": mk.id})
    return _mistake_to_response(mk)


@router.post("/mistakes/{mistake_id}/review", response_model=StudyMistakeResponse)
async def review_mistake(
    mistake_id: str,
    payload: StudyMistakeReviewRequest,
    db: Session = Depends(get_db),
) -> StudyMistakeResponse:
    mk = db.get(StudyMistake, mistake_id)
    if not mk:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mistake not found")
    updated = review_study_mistake(
        db,
        mistake=mk,
        passed=payload.passed,
        create_reminder=payload.create_reminder,
    )
    await event_hub.broadcast("study.updated", {"action": "mistake_reviewed", "id": mk.id})
    return _mistake_to_response(updated)


@router.delete("/mistakes/{mistake_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_mistake(mistake_id: str, db: Session = Depends(get_db)) -> None:
    mk = db.get(StudyMistake, mistake_id)
    if not mk:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mistake not found")
    db.delete(mk)
    db.commit()
    await event_hub.broadcast("study.updated", {"action": "mistake_deleted", "id": mistake_id})


# --- Dual-Mode AI Tutor ---


@router.post("/tutor", response_model=StudyTutorResponse)
async def tutor_explain(
    payload: StudyTutorRequest,
    db: Session = Depends(get_db),
) -> StudyTutorResponse:
    profile = get_active_study_profile(db, payload.profile_id)
    res = await ask_study_tutor(
        db,
        profile=profile,
        subject=payload.subject.strip(),
        mode=payload.mode,
        question=payload.question,
        student_attempt=payload.student_attempt,
        material_ids=payload.material_ids,
    )
    return StudyTutorResponse(**res)


@router.post("/tutor/extract-question", response_model=StudyTutorExtractResponse)
async def tutor_extract_question(
    file: UploadFile = File(...),
    subject: str = Form(default="数学"),
    prefer_ai_vision: bool = Form(default=False),
) -> StudyTutorExtractResponse:
    content = await file.read()
    try:
        res = await extract_question_from_upload(
            content=content,
            filename=file.filename or "question.jpg",
            subject=subject.strip() or "数学",
            prefer_ai_vision=prefer_ai_vision,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return StudyTutorExtractResponse(**res)
