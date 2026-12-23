"""Personal Skills CRUD & Knowledge Notes sync API (v0.3.0 P1-2)."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.core.skills_engine import (
    ensure_builtin_skills,
    skill_to_dict,
    slugify_skill_name,
    sync_skills_to_obsidian,
)
from app.db.database import get_db
from app.db.models import PersonalSkill
from app.schemas import PersonalSkillCreate, PersonalSkillResponse, PersonalSkillUpdate

router = APIRouter(
    prefix="/api/v1/skills",
    tags=["skills"],
    dependencies=[Depends(require_auth)],
)


@router.get("", response_model=list[PersonalSkillResponse])
def list_skills(
    enabled_only: bool = False,
    db: Session = Depends(get_db),
) -> list[PersonalSkillResponse]:
    ensure_builtin_skills(db)
    stmt = select(PersonalSkill).order_by(
        PersonalSkill.is_builtin.desc(), PersonalSkill.updated_at.desc()
    )
    if enabled_only:
        stmt = stmt.where(PersonalSkill.enabled == 1)
    rows = db.scalars(stmt).all()
    return [PersonalSkillResponse(**skill_to_dict(r)) for r in rows]


@router.post("", response_model=PersonalSkillResponse, status_code=status.HTTP_201_CREATED)
async def create_skill(
    payload: PersonalSkillCreate,
    db: Session = Depends(get_db),
) -> PersonalSkillResponse:
    try:
        assert_no_secrets(payload.name, payload.description or "", payload.prompt_template)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc

    slug = slugify_skill_name(payload.slug or payload.name)
    if db.scalar(select(PersonalSkill).where(PersonalSkill.slug == slug)) is not None:
        slug = f"{slug}-{new_ulid()[-4:].lower()}"

    now = utc_now_iso()
    skill = PersonalSkill(
        id=new_ulid("skl"),
        slug=slug,
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
        category=(payload.category or "general").strip().lower()[:32],
        prompt_template=payload.prompt_template.strip(),
        recommended_tools_json=json.dumps(payload.recommended_tools or [], ensure_ascii=False),
        is_builtin=0,
        enabled=1 if payload.enabled else 0,
        created_at=now,
        updated_at=now,
    )
    db.add(skill)
    db.commit()
    db.refresh(skill)
    await event_hub.broadcast("skills.updated", {"action": "created", "id": skill.id})
    return PersonalSkillResponse(**skill_to_dict(skill))


@router.patch("/{skill_id}", response_model=PersonalSkillResponse)
async def update_skill(
    skill_id: str,
    payload: PersonalSkillUpdate,
    db: Session = Depends(get_db),
) -> PersonalSkillResponse:
    skill = db.get(PersonalSkill, skill_id)
    if skill is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill not found")

    next_name = payload.name.strip() if payload.name is not None else skill.name
    next_desc = (
        (payload.description or "").strip() or None
        if payload.description is not None
        else skill.description
    )
    next_prompt = (
        payload.prompt_template.strip()
        if payload.prompt_template is not None
        else skill.prompt_template
    )
    try:
        assert_no_secrets(next_name, next_desc or "", next_prompt)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc

    skill.name = next_name or skill.name
    skill.description = next_desc
    skill.prompt_template = next_prompt or skill.prompt_template
    if payload.slug is not None and payload.slug.strip():
        candidate = slugify_skill_name(payload.slug)
        conflict = db.scalar(
            select(PersonalSkill).where(
                PersonalSkill.slug == candidate, PersonalSkill.id != skill.id
            )
        )
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"技能指令 /{candidate} 已存在",
            )
        skill.slug = candidate
    if payload.category is not None:
        skill.category = payload.category.strip().lower()[:32] or skill.category
    if payload.recommended_tools is not None:
        skill.recommended_tools_json = json.dumps(payload.recommended_tools, ensure_ascii=False)
    if payload.enabled is not None:
        skill.enabled = 1 if payload.enabled else 0
    skill.updated_at = utc_now_iso()
    db.commit()
    db.refresh(skill)
    await event_hub.broadcast("skills.updated", {"action": "updated", "id": skill.id})
    return PersonalSkillResponse(**skill_to_dict(skill))


@router.delete("/{skill_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_skill(skill_id: str, db: Session = Depends(get_db)) -> None:
    skill = db.get(PersonalSkill, skill_id)
    if skill is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Skill not found")
    db.delete(skill)
    db.commit()
    await event_hub.broadcast("skills.updated", {"action": "deleted", "id": skill_id})


@router.post("/sync-obsidian")
async def sync_skills_obsidian(db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        res = sync_skills_to_obsidian(db)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("obsidian.changed", {"action": "skills_synced"})
    return res
