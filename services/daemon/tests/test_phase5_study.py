"""Phase 5 tests: K12 Study Companion (PDF/Word indexer, targeted quiz, mistakes, tutor)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


def _make_sample_docx(paragraphs: list[str]) -> bytes:
    """Create a minimal valid .docx archive in memory for offline Word extraction tests."""
    p_xml = "".join(
        f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs
    )
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{p_xml}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))
    return buf.getvalue()


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_phase5_study_token_123")
    vault_dir = tmp_path / "vault"
    vault_dir.mkdir()
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import backup as backup_module
    from app.core import invest_engine as inv_module
    from app.core import obsidian_sync as obs_module
    from app.db import database as db_module

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    backup_module.settings = fresh
    inv_module.settings = fresh
    obs_module.settings = fresh
    db_module.settings = fresh

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, vault_dir, fresh


def test_study_folder_docx_scan_upload_and_targeted_quiz_loop(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, vault_dir, fresh = client
    headers = {"Authorization": "Bearer hm_phase5_study_token_123"}

    # 1. Default profile & default 语文/数学/英语 folders auto-created
    ov = tc.get("/api/v1/study/overview", headers=headers).json()
    profile = ov["active_profile"]
    assert profile["subjects"] == ["语文", "数学", "英语"]
    base_dir = Path(profile["materials_dir"])
    assert (base_dir / "语文").is_dir()
    assert (base_dir / "数学").is_dir()
    assert (base_dir / "英语").is_dir()

    # 2. Drop a real Word (.docx) worksheet into 数学/ and scan
    math_docx = _make_sample_docx(
        [
            "五年级上册第三单元 小数除法练习卷",
            "1. 计算：12.6 ÷ 0.3 = （ ）",
            "2. 一块长方形菜地面积是 18.4 平方米，宽是 2.3 米，长是多少米？",
            "3. 妈妈买了 4.5 千克苹果花了 36 元，每千克苹果多少元？",
        ]
    )
    (base_dir / "数学" / "第三单元小数除法.docx").write_bytes(math_docx)

    scan1 = tc.post("/api/v1/study/materials/scan", headers=headers).json()
    assert scan1["scanned"] == 1
    assert scan1["added"] == 1
    assert scan1["updated"] == 0

    # Incremental hash dedup: second scan makes 0 updates
    scan2 = tc.post("/api/v1/study/materials/scan", headers=headers).json()
    assert scan2["added"] == 0
    assert scan2["updated"] == 0

    # 3. Direct multipart upload into 英语/
    eng_docx = _make_sample_docx(
        [
            "Unit 3 Past Tense Practice",
            "1. She ____ (go) to the park yesterday.",
            "2. They ____ (not watch) TV last night.",
        ]
    )
    up = tc.post(
        "/api/v1/study/materials/upload",
        headers=headers,
        data={"subject": "英语"},
        files={
            "file": (
                "Unit3-过去式专项.docx",
                eng_docx,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert up.status_code == 201
    assert up.json()["subject"] == "英语"
    assert up.json()["parse_status"] == "ok"

    mats = tc.get("/api/v1/study/materials?subject=数学", headers=headers).json()
    assert len(mats) == 1
    assert "第三单元" in mats[0]["topics"]
    mat_detail = tc.get(f"/api/v1/study/materials/{mats[0]['id']}", headers=headers).json()
    assert "12.6 ÷ 0.3" in mat_detail["extracted_text"]

    # 4. Generate quiz WITHOUT LLM (local fallback extracts real questions from .docx)
    qz_fb = tc.post(
        "/api/v1/study/quizzes/generate",
        headers=headers,
        json={"subject": "数学", "question_count": 2, "include_mistakes": False},
    )
    assert qz_fb.status_code == 201
    fb_body = qz_fb.json()
    assert fb_body["generated_by_llm"] is False
    assert fb_body["total_count"] == 2
    assert "第三单元小数除法" in fb_body["source_titles"]

    # 5. Grade quiz -> mark #1 correct, #2 wrong -> auto-record mistake + reminder
    graded = tc.patch(
        f"/api/v1/study/quizzes/{fb_body['id']}/grade",
        headers=headers,
        json={
            "results": [
                {"index": 1, "user_result": "correct"},
                {"index": 2, "user_result": "wrong", "error_reason": "calculation"},
            ],
            "auto_record_mistakes": True,
            "create_review_reminder": True,
        },
    )
    assert graded.status_code == 200
    assert graded.json()["correct_count"] == 1
    assert graded.json()["wrong_count"] == 1

    mistakes = tc.get("/api/v1/study/mistakes?subject=数学", headers=headers).json()
    assert len(mistakes) == 1
    mk_id = mistakes[0]["id"]
    assert mistakes[0]["error_reason"] == "calculation"
    assert mistakes[0]["reminder_id"] is not None

    # 6. Enable default LLM and test grounded targeted quiz + dual-mode tutor + LLM usage logging
    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-study-test-key-9999", "is_enabled": True, "is_default": True},
    )

    from app.core import llm_client

    seen_prompts: list[str] = []

    async def fake_stream(**kwargs):
        user_msg = kwargs["messages"][0]["content"]
        seen_prompts.append(user_msg)
        if "学校/老师发来的本地题库参考资料" in user_msg:
            yield (
                "delta",
                '{"title":"数学·小数除法错题巩固卷","questions":[{"type":"应用题",'
                '"stem":"一块长方形花坛面积是 21.6 平方米，宽是 2.4 米，长是多少米？",'
                '"options":[],"answer":"9 米","explanation":"长 = 面积 ÷ 宽 = 21.6 ÷ 2.4 = 9",'
                '"source_ref":"第三单元小数除法.docx","knowledge_point":"小数除法应用题"}]}',
            )
            yield ("usage", {"prompt_tokens": 210, "completion_tokens": 95})
        else:
            yield (
                "delta",
                '{"answer_summary":"先找出面积和宽的关系，别急着算，一起来看公式。",'
                '"guidance_steps":["第一步：回忆长方形面积等于长乘以宽。","第二步：已知面积和宽，怎么求长？"],'
                '"guiding_question":"面积 21.6 除以宽 2.4，小数点该怎么移动呢？",'
                '"parent_teaching_tip":null,"knowledge_point":"小数除法",'
                '"suggested_error_reason":"calculation"}',
            )
            yield ("usage", {"prompt_tokens": 110, "completion_tokens": 60})

    monkeypatch.setattr(llm_client, "stream_llm_chat", fake_stream)

    qz_llm = tc.post(
        "/api/v1/study/quizzes/generate",
        headers=headers,
        json={
            "subject": "数学",
            "material_ids": [mats[0]["id"]],
            "question_count": 1,
            "difficulty": "standard",
            "include_mistakes": True,
        },
    )
    assert qz_llm.status_code == 201
    llm_body = qz_llm.json()
    assert llm_body["generated_by_llm"] is True
    assert llm_body["used_mistakes"] is True
    assert llm_body["questions"][0]["source_ref"] == "第三单元小数除法.docx"
    # Verify both local school worksheet & student mistake were passed in prompt
    assert "12.6 ÷ 0.3" in seen_prompts[0]
    assert "学生近期未掌握错题" in seen_prompts[0]

    # Export quiz to Obsidian
    exp = tc.post(f"/api/v1/study/quizzes/{llm_body['id']}/export-note", headers=headers)
    assert exp.status_code == 200
    assert (vault_dir / exp.json()["rel_path"]).exists()

    # Dual-mode AI Tutor
    tut = tc.post(
        "/api/v1/study/tutor",
        headers=headers,
        json={"subject": "数学", "mode": "guide", "question": "21.6 ÷ 2.4 怎么算？"},
    )
    assert tut.status_code == 200
    assert tut.json()["generated_by_llm"] is True
    assert tut.json()["guiding_question"] is not None

    # Verify both study_quiz and study_tutor were tracked in LLM usage summary!
    usage = tc.get("/api/v1/llm/usage/summary?days=7", headers=headers).json()
    feats = {f["feature"] for f in usage["by_feature"]}
    assert "study_quiz" in feats
    assert "study_tutor" in feats

    # Verify Today Cockpit live brief reflects K12 Study + AI usage in real time
    brief = tc.get("/api/v1/brief/today", headers=headers).json()
    mb = brief["morning_brief"]
    assert mb["study_summary"]["materials_count"] == 2
    assert mb["study_summary"]["unmastered_mistakes"] == 1
    assert mb["ai_summary"]["configured"] is True
    assert mb["ai_summary"]["today_calls"] >= 2
    assert mb["stats"]["study_unmastered_mistakes"] == 1
    assert mb["stats"]["ai_today_calls"] >= 2

    # 7. Spaced-review mistake mastery loop (3 passes -> mastered)
    for expected_status in ("reviewing", "reviewing", "mastered"):
        rv = tc.post(
            f"/api/v1/study/mistakes/{mk_id}/review",
            headers=headers,
            json={"passed": True},
        )
        assert rv.status_code == 200
        assert rv.json()["mastery_status"] == expected_status

    # 8. Original file stream + Word HTML preview + Image upload & AI Vision parsing
    raw_file = tc.get(f"/api/v1/study/materials/{mats[0]['id']}/file", headers=headers)
    assert raw_file.status_code == 200
    assert len(raw_file.content) > 50

    html_prev = tc.get(f"/api/v1/study/materials/{mats[0]['id']}/preview-html", headers=headers)
    assert html_prev.status_code == 200
    assert "12.6 ÷ 0.3" in html_prev.json()["html"]
    assert "<p>" in html_prev.json()["html"]

    # Upload a minimal 1x1 PNG image and run on-demand AI Vision precision parse
    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xff\xff?"
        b"\x00\x05\xfe\x02\xfeA\x89\x19\x9d\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    img_up = tc.post(
        "/api/v1/study/materials/upload",
        headers=headers,
        data={"subject": "数学"},
        files={"file": ("微信题目截图.png", tiny_png, "image/png")},
    )
    assert img_up.status_code == 201
    img_id = img_up.json()["id"]

    from app.core import study_engine

    async def fake_vision(**kwargs):
        return (
            "1. 计算分数：3/4 + 1/2 = （ ）\n2. 竖式计算：2.5 × 0.4 = （ ）",
            {"provider_name": "DeepSeek", "model": "deepseek-vl"},
        )

    monkeypatch.setattr(study_engine, "complete_default_llm_vision", fake_vision)
    vis = tc.post(f"/api/v1/study/materials/{img_id}/ai-vision", headers=headers)
    assert vis.status_code == 200
    assert vis.json()["parse_status"] == "ok"
    assert "3/4 + 1/2" in vis.json()["extracted_text"]

    # 9. Fast directory index (index_only=true) + batch parse + manual single-file parse
    (base_dir / "语文" / "第一单元古诗默写.txt").write_text(
        "1. 默写《静夜思》\n2. 解释“举头望明月”的意思", encoding="utf-8"
    )
    (base_dir / "语文" / "第二单元阅读理解.txt").write_text(
        "1. 阅读短文回答问题：文章中心思想是什么？", encoding="utf-8"
    )
    fast = tc.post("/api/v1/study/materials/scan?index_only=true", headers=headers).json()
    assert fast["added"] == 2
    assert fast["parsed"] == 0
    assert fast["pending_count"] == 2

    cn_mats = tc.get("/api/v1/study/materials?subject=语文", headers=headers).json()
    assert len(cn_mats) == 2
    assert all(m["parse_status"] == "pending" for m in cn_mats)

    # Parse a single manually selected file
    one = tc.post(f"/api/v1/study/materials/{cn_mats[0]['id']}/parse", headers=headers)
    assert one.status_code == 200
    assert one.json()["parse_status"] == "ok"

    # Parse remaining pending files via batch endpoint
    batch = tc.post(
        "/api/v1/study/materials/parse-batch",
        headers=headers,
        json={"subject": "语文", "limit": 5},
    ).json()
    assert batch["processed"] == 1
    assert batch["succeeded"] == 1
    assert batch["remaining_pending"] == 0

    # Regression: lone UTF-16 surrogates (e.g. \ud835 from PDF math fonts) must not crash SQLite
    assert study_engine._clean_utf8_text("数学公式 \ud835\x00 x+1=2") == "数学公式  x+1=2"

    # 10. Printable A4 Chinese PDF export (Bearer header + ?token= for mobile/WeChat links)
    import io

    from pypdf import PdfReader

    quiz_id = qz_fb.json()["id"]
    assert tc.get(f"/api/v1/study/quizzes/{quiz_id}/pdf").status_code == 401
    assert tc.get(f"/api/v1/study/quizzes/{quiz_id}/pdf?token=wrong").status_code == 401

    pdf_blank = tc.get(
        f"/api/v1/study/quizzes/{quiz_id}/pdf?include_answers=false",
        headers=headers,
    )
    assert pdf_blank.status_code == 200
    assert pdf_blank.headers["content-type"] == "application/pdf"
    assert pdf_blank.content.startswith(b"%PDF")
    reader_blank = PdfReader(io.BytesIO(pdf_blank.content))
    assert len(reader_blank.pages) >= 1

    pdf_key = tc.get(
        f"/api/v1/study/quizzes/{quiz_id}/pdf?include_answers=true&token=hm_phase5_study_token_123"
    )
    assert pdf_key.status_code == 200
    assert pdf_key.headers["content-type"] == "application/pdf"
    assert pdf_key.content.startswith(b"%PDF")
    reader_key = PdfReader(io.BytesIO(pdf_key.content))
    assert len(reader_key.pages) >= 1

    # 11. Question normalization (types, per-line options, sub-questions, safe SVG) & save-pdf
    norm_mcq = study_engine.normalize_quiz_question(
        {
            "type": "校内原题精选",
            "stem": "3. 如果|a|=8，那么 a 的值是（ ） A.-8 B.-8或8 C.8 D.以上都不对",
            "options": [],
            "diagram_svg": (
                '<svg viewBox="0 0 200 60"><script>alert(1)</script>'
                '<line x1="10" y1="30" x2="190" y2="30" stroke="#000"/></svg>'
            ),
        },
        index=1,
        subject="数学",
    )
    assert norm_mcq["type"] == "选择题"
    assert norm_mcq["stem"] == "如果|a|=8，那么 a 的值是（ ）"
    assert norm_mcq["options"] == ["A. -8", "B. -8或8", "C. 8", "D. 以上都不对"]
    assert norm_mcq["diagram_svg"] is not None
    assert "<script>" not in norm_mcq["diagram_svg"]

    norm_sub = study_engine.normalize_quiz_question(
        {
            "type": "",
            "stem": "6. 化简：（1）|-(-7)|= （2）-|+3|= （3）|-5|=",
            "options": [],
        },
        index=2,
        subject="数学",
    )
    assert norm_sub["type"] == "化简题"
    assert "\n（1）" in norm_sub["stem"]
    assert "\n（2）" in norm_sub["stem"]

    # Desktop save-pdf endpoint (with open_app=false in headless test)
    saved_pdf = tc.post(
        f"/api/v1/study/quizzes/{quiz_id}/save-pdf?include_answers=false&open_app=false",
        headers=headers,
    )
    assert saved_pdf.status_code == 200
    saved_info = saved_pdf.json()
    assert Path(saved_info["path"]).exists()
    assert saved_info["size_bytes"] > 500
    Path(saved_info["path"]).unlink(missing_ok=True)

    # Original image material page-image stream
    page_img = tc.get(
        f"/api/v1/study/materials/{img_id}/page-image?page=1&token=hm_phase5_study_token_123"
    )
    assert page_img.status_code == 200
    assert page_img.headers["content-type"].startswith("image/")

    # 12. Regression: when default LLM is configured but times out, tutor reports real timeout error
    #     instead of misleadingly claiming "尚未配置全局默认大模型"
    monkeypatch.setattr(
        study_engine,
        "resolve_default_llm_config",
        lambda: {"provider_name": "magpie", "model": "chatgpt/gpt-6.1-terra"},
    )

    async def fake_timeout_llm(**kwargs):
        raise TimeoutError("模型 chatgpt/gpt-6.1-terra 响应超时（超过 90 秒）")

    monkeypatch.setattr(study_engine, "complete_default_llm_json", fake_timeout_llm)
    tut_to = tc.post(
        "/api/v1/study/tutor",
        headers=headers,
        json={"subject": "数学", "mode": "guide", "question": "解方程 2x+3=11"},
    )
    assert tut_to.status_code == 200
    tut_body = tut_to.json()
    assert tut_body["generated_by_llm"] is False
    assert "尚未配置全局默认大模型" not in tut_body["answer_summary"]
    assert "gpt-6.1-terra" in tut_body["answer_summary"]
    assert "响应超时" in tut_body["answer_summary"]

    # 13. AI Tutor file upload & camera photo question recognition
    sample_txt = "一个三角形底是 8 厘米，高是 5 厘米，面积是多少平方厘米？".encode()
    txt_up = tc.post(
        "/api/v1/study/tutor/extract-question",
        headers=headers,
        data={"subject": "数学", "prefer_ai_vision": "false"},
        files={"file": ("应用题.txt", sample_txt, "text/plain")},
    )
    assert txt_up.status_code == 200
    assert txt_up.json()["ocr_engine"] == "document_parser"
    assert "三角形" in txt_up.json()["extracted_text"]

    # Camera photo -> AI Vision mode
    async def fake_tutor_vision(**kwargs):
        return (
            "已知 |a| = 5，求 a 的值。【图示信息：数轴标出原点】",
            {"provider_name": "DeepSeek", "model": "deepseek-vl"},
        )

    monkeypatch.setattr(study_engine, "complete_default_llm_vision", fake_tutor_vision)
    cam_up = tc.post(
        "/api/v1/study/tutor/extract-question",
        headers=headers,
        data={"subject": "数学", "prefer_ai_vision": "true"},
        files={"file": ("camera_photo.png", tiny_png, "image/png")},
    )
    assert cam_up.status_code == 200
    assert cam_up.json()["ocr_engine"] == "llm_vision"
    assert "|a| = 5" in cam_up.json()["extracted_text"]

    # Camera photo -> fast local Vision OCR path
    monkeypatch.setattr(
        study_engine,
        "_run_macos_vision_ocr",
        lambda path, max_pages=1: ("解方程：3x - 7 = 14，求 x 的值。", 1, None),
    )
    cam_local = tc.post(
        "/api/v1/study/tutor/extract-question",
        headers=headers,
        data={"subject": "数学", "prefer_ai_vision": "false"},
        files={"file": ("homework.jpg", tiny_png, "image/jpeg")},
    )
    assert cam_local.status_code == 200
    assert cam_local.json()["ocr_engine"] == "macos_vision"
    assert "3x - 7 = 14" in cam_local.json()["extracted_text"]

    # 14. All question types student_answer persistence & auto-grade endpoint
    async def fake_llm_auto_grade(**kwargs):
        return (
            {
                "items": [
                    {
                        "index": 1,
                        "user_result": "correct",
                        "error_reason": None,
                        "feedback": "解题步骤清晰，结果正确",
                    }
                ]
            },
            {"provider_name": "DeepSeek", "model": "deepseek-flash"},
        )

    monkeypatch.setattr(study_engine, "complete_default_llm_json", fake_llm_auto_grade)
    ag = tc.post(
        f"/api/v1/study/quizzes/{llm_body['id']}/auto-grade",
        headers=headers,
        json={"answers": [{"index": 1, "student_answer": "21.6 ÷ 2.4 = 9（米）"}]},
    )
    assert ag.status_code == 200
    ag_body = ag.json()
    assert ag_body["graded_by_llm"] is True
    assert ag_body["items"][0]["user_result"] == "correct"

    saved_ans = tc.patch(
        f"/api/v1/study/quizzes/{llm_body['id']}/grade",
        headers=headers,
        json={
            "results": [
                {
                    "index": 1,
                    "user_result": "correct",
                    "student_answer": "21.6 ÷ 2.4 = 9（米）",
                }
            ],
            "auto_record_mistakes": False,
        },
    )
    assert saved_ans.status_code == 200
    assert saved_ans.json()["questions"][0]["student_answer"] == "21.6 ÷ 2.4 = 9（米）"
