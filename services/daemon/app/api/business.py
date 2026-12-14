"""Business Module API: opportunity funnel, active projects, and lightweight CRM."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.linker import delete_linked_reminders, sync_linked_reminder
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import BizContact, BizProject
from app.schemas import (
    BizContactCreate,
    BizContactResponse,
    BizContactUpdate,
    BizProjectCreate,
    BizProjectResponse,
    BizProjectUpdate,
)

router = APIRouter(
    prefix="/api/v1/business",
    tags=["business"],
    dependencies=[Depends(require_auth)],
)


def _project_to_response(p: BizProject) -> BizProjectResponse:
    return BizProjectResponse(
        id=p.id,
        title=p.title,
        stage=p.stage,
        pain_point=p.pain_point,
        monetization_model=p.monetization_model,
        estimated_cost=p.estimated_cost,
        actual_revenue=p.actual_revenue,
        local_repo_path=p.local_repo_path,
        obsidian_note_id=p.obsidian_note_id,
        next_action=p.next_action,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def _contact_to_response(c: BizContact) -> BizContactResponse:
    return BizContactResponse(
        id=c.id,
        name=c.name,
        role_or_company=c.role_or_company,
        contact_channel=c.contact_channel,
        linked_project_ids=json.loads(c.linked_project_ids or "[]"),
        last_contact_at=c.last_contact_at,
        next_followup_at=c.next_followup_at,
        notes_summary=c.notes_summary,
        obsidian_note_id=c.obsidian_note_id,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


# --- Projects & Opportunities ---
@router.get("/projects", response_model=list[BizProjectResponse])
def list_projects(
    stage: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[BizProjectResponse]:
    stmt = select(BizProject).order_by(BizProject.updated_at.desc())
    if stage and stage != "all":
        stmt = stmt.where(BizProject.stage == stage)
    rows = db.scalars(stmt).all()
    return [_project_to_response(r) for r in rows]


@router.post("/projects", response_model=BizProjectResponse, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: BizProjectCreate,
    db: Session = Depends(get_db),
) -> BizProjectResponse:
    try:
        assert_no_secrets(payload.title, payload.pain_point, payload.monetization_model)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    project = BizProject(
        id=new_ulid("biz"),
        title=payload.title.strip(),
        stage=payload.stage,
        pain_point=payload.pain_point,
        monetization_model=payload.monetization_model,
        estimated_cost=payload.estimated_cost,
        actual_revenue=payload.actual_revenue,
        local_repo_path=payload.local_repo_path,
        next_action=payload.next_action,
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    await event_hub.broadcast("business.updated", {"action": "project_created", "id": project.id})
    return _project_to_response(project)


@router.patch("/projects/{project_id}", response_model=BizProjectResponse)
async def update_project(
    project_id: str,
    payload: BizProjectUpdate,
    db: Session = Depends(get_db),
) -> BizProjectResponse:
    project = db.get(BizProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    try:
        assert_no_secrets(payload.title, payload.pain_point, payload.monetization_model)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(project, k, v)
    project.updated_at = utc_now_iso()
    db.commit()
    db.refresh(project)
    await event_hub.broadcast("business.updated", {"action": "project_updated", "id": project.id})
    return _project_to_response(project)


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(project_id: str, db: Session = Depends(get_db)) -> None:
    project = db.get(BizProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    db.delete(project)
    db.commit()
    await event_hub.broadcast("business.updated", {"action": "project_deleted", "id": project_id})


@router.post("/projects/{project_id}/note")
async def create_project_obsidian_note(
    project_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    project = db.get(BizProject, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    is_early = project.stage in {"idea", "research"}
    subdir = "Business/Opportunities" if is_early else "Business/Projects"
    doc_type = "opportunity" if is_early else "project"
    body = (
        f"# {project.title}\n\n"
        f"- **当前阶段**：`{project.stage}`\n"
        f"- **预算估算**：¥{project.estimated_cost:.2f} | "
        f"**实际营收**：¥{project.actual_revenue:.2f}\n"
        f"- **本地代码仓**：`{project.local_repo_path or '未绑定'}`\n\n"
        f"## 痛点与目标客户\n\n{project.pain_point or '（待补充）'}\n\n"
        f"## 变现模式\n\n{project.monetization_model or '（待补充）'}\n\n"
        f"## 下一步行动\n\n{project.next_action or '（待补充）'}\n"
    )
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=subdir,
            filename=project.title,
            doc_type=doc_type,
            title=project.title,
            body=body,
            tags=["business", project.stage],
            related_ids=[project.id],
            extra_frontmatter={"stage": project.stage},
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    project.obsidian_note_id = doc.id
    project.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}


# --- Contacts (Light CRM) ---
@router.get("/contacts", response_model=list[BizContactResponse])
def list_contacts(db: Session = Depends(get_db)) -> list[BizContactResponse]:
    rows = list(db.scalars(select(BizContact).order_by(BizContact.updated_at.desc())).all())
    # Put contacts with earliest next_followup_at on top
    rows.sort(key=lambda c: (c.next_followup_at is None, c.next_followup_at or "9999"))
    return [_contact_to_response(r) for r in rows]


@router.post("/contacts", response_model=BizContactResponse, status_code=status.HTTP_201_CREATED)
async def create_contact(
    payload: BizContactCreate,
    db: Session = Depends(get_db),
) -> BizContactResponse:
    try:
        assert_no_secrets(payload.name, payload.notes_summary)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    contact = BizContact(
        id=new_ulid("cnt"),
        name=payload.name.strip(),
        role_or_company=payload.role_or_company,
        contact_channel=payload.contact_channel,
        linked_project_ids=json.dumps(payload.linked_project_ids, ensure_ascii=False),
        last_contact_at=payload.last_contact_at,
        next_followup_at=payload.next_followup_at,
        notes_summary=payload.notes_summary,
        created_at=now,
        updated_at=now,
    )
    db.add(contact)
    sync_linked_reminder(
        db,
        linked_domain="business",
        linked_entity_id=contact.id,
        title=f"人脉跟进：{contact.name}"
        + (f" ({contact.role_or_company})" if contact.role_or_company else ""),
        body=contact.notes_summary or "商业合作方定时跟进提醒",
        trigger_at=contact.next_followup_at,
        deep_link="/business",
    )
    db.commit()
    db.refresh(contact)
    await event_hub.broadcast("business.updated", {"action": "contact_created", "id": contact.id})
    return _contact_to_response(contact)


@router.patch("/contacts/{contact_id}", response_model=BizContactResponse)
async def update_contact(
    contact_id: str,
    payload: BizContactUpdate,
    db: Session = Depends(get_db),
) -> BizContactResponse:
    contact = db.get(BizContact, contact_id)
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    try:
        assert_no_secrets(payload.name, payload.notes_summary)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    if "linked_project_ids" in updates and updates["linked_project_ids"] is not None:
        contact.linked_project_ids = json.dumps(
            updates.pop("linked_project_ids"), ensure_ascii=False
        )
    for k, v in updates.items():
        setattr(contact, k, v)
    contact.updated_at = utc_now_iso()

    if "next_followup_at" in updates or "name" in updates or "notes_summary" in updates:
        sync_linked_reminder(
            db,
            linked_domain="business",
            linked_entity_id=contact.id,
            title=f"人脉跟进：{contact.name}"
            + (f" ({contact.role_or_company})" if contact.role_or_company else ""),
            body=contact.notes_summary or "商业合作方定时跟进提醒",
            trigger_at=contact.next_followup_at,
            deep_link="/business",
        )

    db.commit()
    db.refresh(contact)
    await event_hub.broadcast("business.updated", {"action": "contact_updated", "id": contact.id})
    return _contact_to_response(contact)


class FollowupDoneRequest(BaseModel):
    note_append: str | None = None
    next_followup_at: str | None = None


@router.post("/contacts/{contact_id}/followup-done", response_model=BizContactResponse)
async def mark_contact_followup_done(
    contact_id: str,
    payload: FollowupDoneRequest,
    db: Session = Depends(get_db),
) -> BizContactResponse:
    contact = db.get(BizContact, contact_id)
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    now = utc_now_iso()
    contact.last_contact_at = now
    contact.next_followup_at = payload.next_followup_at
    if payload.note_append and payload.note_append.strip():
        prefix = f"[{now[:10]}] {payload.note_append.strip()}"
        contact.notes_summary = (
            f"{prefix}\n{contact.notes_summary}" if contact.notes_summary else prefix
        )
    contact.updated_at = now

    sync_linked_reminder(
        db,
        linked_domain="business",
        linked_entity_id=contact.id,
        title=f"人脉跟进：{contact.name}",
        body=contact.notes_summary or "商业合作方定时跟进提醒",
        trigger_at=contact.next_followup_at,
        deep_link="/business",
    )
    db.commit()
    db.refresh(contact)
    await event_hub.broadcast(
        "business.updated", {"action": "contact_followed_up", "id": contact.id}
    )
    return _contact_to_response(contact)


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(contact_id: str, db: Session = Depends(get_db)) -> None:
    contact = db.get(BizContact, contact_id)
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
    delete_linked_reminders(db, linked_domain="business", linked_entity_id=contact.id)
    db.delete(contact)
    db.commit()
    await event_hub.broadcast("business.updated", {"action": "contact_deleted", "id": contact_id})
