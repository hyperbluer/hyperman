"""Personal Routines / Scheduled AI Automations CRUD, NL parse & execution API (v0.3.0)."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.routine_engine import (
    BUILTIN_ROUTINE_TEMPLATES,
    detect_local_timezone,
    execute_routine,
    list_all_routines,
    parse_natural_language_routine,
    routine_run_to_dict,
    routine_to_dict,
    sanitize_channels,
    sanitize_obsidian_subdir,
    sanitize_write_whitelist,
    validate_cron_and_next_run,
)
from app.core.scheduler import daemon_scheduler
from app.db.database import get_db
from app.db.models import AgentRoutine, AgentRoutineRun
from app.schemas import (
    RoutineCreate,
    RoutineParseRequest,
    RoutineParseResponse,
    RoutineResponse,
    RoutineRunRequest,
    RoutineRunResponse,
    RoutineTemplateItem,
    RoutineUpdate,
)

router = APIRouter(
    prefix="/api/v1/routines",
    tags=["routines"],
    dependencies=[Depends(require_auth)],
)


@router.get("/templates", response_model=list[RoutineTemplateItem])
def list_routine_templates() -> list[RoutineTemplateItem]:
    return [RoutineTemplateItem(**item) for item in BUILTIN_ROUTINE_TEMPLATES]


@router.post("/parse", response_model=RoutineParseResponse)
async def parse_routine_instruction(
    payload: RoutineParseRequest,
    db: Session = Depends(get_db),
) -> RoutineParseResponse:
    draft = await parse_natural_language_routine(db, payload.instruction)
    return RoutineParseResponse(**draft)


@router.get("", response_model=list[RoutineResponse])
def list_routines(db: Session = Depends(get_db)) -> list[RoutineResponse]:
    rows = list_all_routines(db)
    return [RoutineResponse(**routine_to_dict(r)) for r in rows]


@router.post("", response_model=RoutineResponse, status_code=status.HTTP_201_CREATED)
async def create_routine(
    payload: RoutineCreate,
    db: Session = Depends(get_db),
) -> RoutineResponse:
    try:
        resolved_tz, next_run_iso = validate_cron_and_next_run(
            payload.cron_expr, payload.timezone or detect_local_timezone()
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    channels = sanitize_channels(payload.channels)
    write_whitelist = (
        sanitize_write_whitelist(payload.allowed_write_tools)
        if payload.allow_write_tools
        else []
    )
    now = utc_now_iso()
    routine = AgentRoutine(
        id=new_ulid("rtn"),
        kind=payload.kind,
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
        prompt=payload.prompt.strip(),
        cron_expr=" ".join(payload.cron_expr.strip().split()),
        timezone=resolved_tz,
        enabled=1 if payload.enabled else 0,
        allow_write_tools=1 if (payload.allow_write_tools and write_whitelist) else 0,
        allowed_write_tools_json=json.dumps(write_whitelist, ensure_ascii=False),
        channels_json=json.dumps(channels, ensure_ascii=False),
        obsidian_subdir=sanitize_obsidian_subdir(payload.obsidian_subdir),
        provider_id=(payload.provider_id or "").strip() or None,
        model=(payload.model or "").strip() or None,
        max_steps=payload.max_steps,
        next_run_at=next_run_iso if payload.enabled else None,
        created_at=now,
        updated_at=now,
    )
    db.add(routine)
    db.commit()
    db.refresh(routine)

    daemon_scheduler.upsert_routine_job(routine)
    await event_hub.broadcast("routines.updated", {"action": "created", "id": routine.id})
    return RoutineResponse(**routine_to_dict(routine))


@router.patch("/{routine_id}", response_model=RoutineResponse)
async def update_routine(
    routine_id: str,
    payload: RoutineUpdate,
    db: Session = Depends(get_db),
) -> RoutineResponse:
    routine = db.get(AgentRoutine, routine_id)
    if routine is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routine not found")

    if payload.name is not None:
        routine.name = payload.name.strip() or routine.name
    if payload.description is not None:
        routine.description = payload.description.strip() or None
    if payload.prompt is not None:
        routine.prompt = payload.prompt.strip() or routine.prompt

    next_cron = (
        " ".join(payload.cron_expr.strip().split())
        if payload.cron_expr is not None
        else routine.cron_expr
    )
    next_tz = payload.timezone if payload.timezone is not None else routine.timezone
    try:
        resolved_tz, next_run_iso = validate_cron_and_next_run(next_cron, next_tz)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    routine.cron_expr = next_cron
    routine.timezone = resolved_tz

    if payload.enabled is not None:
        routine.enabled = 1 if payload.enabled else 0
    if payload.channels is not None:
        routine.channels_json = json.dumps(sanitize_channels(payload.channels), ensure_ascii=False)
    if payload.obsidian_subdir is not None:
        routine.obsidian_subdir = sanitize_obsidian_subdir(payload.obsidian_subdir)
    if payload.provider_id is not None:
        routine.provider_id = payload.provider_id.strip() or None
    if payload.model is not None:
        routine.model = payload.model.strip() or None
    if payload.max_steps is not None:
        routine.max_steps = payload.max_steps

    # Recompute write permission boundary atomically
    allow_writes = (
        payload.allow_write_tools
        if payload.allow_write_tools is not None
        else bool(routine.allow_write_tools)
    )
    raw_whitelist = (
        payload.allowed_write_tools
        if payload.allowed_write_tools is not None
        else json.loads(routine.allowed_write_tools_json or "[]")
    )
    clean_whitelist = sanitize_write_whitelist(raw_whitelist) if allow_writes else []
    routine.allow_write_tools = 1 if (allow_writes and clean_whitelist) else 0
    routine.allowed_write_tools_json = json.dumps(clean_whitelist, ensure_ascii=False)

    routine.next_run_at = next_run_iso if routine.enabled else None
    routine.updated_at = utc_now_iso()
    db.commit()
    db.refresh(routine)

    daemon_scheduler.upsert_routine_job(routine)
    await event_hub.broadcast("routines.updated", {"action": "updated", "id": routine.id})
    return RoutineResponse(**routine_to_dict(routine))


@router.delete("/{routine_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_routine(routine_id: str, db: Session = Depends(get_db)) -> None:
    routine = db.get(AgentRoutine, routine_id)
    if routine is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routine not found")
    db.delete(routine)
    db.commit()
    daemon_scheduler.remove_routine_job(routine_id)
    await event_hub.broadcast("routines.updated", {"action": "deleted", "id": routine_id})


@router.post("/{routine_id}/run")
async def run_routine_now(
    routine_id: str,
    payload: RoutineRunRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    routine = db.get(AgentRoutine, routine_id)
    if routine is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routine not found")
    res = await execute_routine(
        routine_id,
        trigger_source="dry_run" if payload.dry_run else "manual",
        dry_run=payload.dry_run,
    )
    return res


@router.get("/{routine_id}/runs", response_model=list[RoutineRunResponse])
def list_routine_runs(
    routine_id: str,
    limit: int = 20,
    db: Session = Depends(get_db),
) -> list[RoutineRunResponse]:
    routine = db.get(AgentRoutine, routine_id)
    if routine is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routine not found")
    cap = max(1, min(limit, 50))
    rows = db.scalars(
        select(AgentRoutineRun)
        .where(AgentRoutineRun.routine_id == routine_id)
        .order_by(AgentRoutineRun.id.desc())
        .limit(cap)
    ).all()
    return [RoutineRunResponse(**routine_run_to_dict(r)) for r in rows]
