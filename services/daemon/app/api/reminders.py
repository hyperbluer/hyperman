"""Reminders CRUD & push-channel test endpoint."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.notifier import (
    build_push_config_payload,
    dispatch_notification,
    save_push_preferences,
)
from app.db.database import get_db
from app.db.models import Reminder
from app.schemas import (
    PushConfigResponse,
    PushConfigUpdateRequest,
    ReminderCreate,
    ReminderResponse,
    ReminderUpdate,
    TestPushRequest,
)

router = APIRouter(
    prefix="/api/v1/reminders",
    tags=["reminders"],
    dependencies=[Depends(require_auth)],
)


def _to_response(rem: Reminder) -> ReminderResponse:
    cond = None
    if rem.condition_json:
        try:
            cond = json.loads(rem.condition_json)
        except json.JSONDecodeError:
            cond = None
    return ReminderResponse(
        id=rem.id,
        title=rem.title,
        body=rem.body,
        trigger_type=rem.trigger_type,
        trigger_at=rem.trigger_at,
        cron_expr=rem.cron_expr,
        condition_json=cond,
        severity=rem.severity,
        deep_link=rem.deep_link,
        linked_domain=rem.linked_domain,
        linked_entity_id=rem.linked_entity_id,
        status=rem.status,
        last_fired_at=rem.last_fired_at,
        created_at=rem.created_at,
        updated_at=rem.updated_at,
    )


@router.get("", response_model=list[ReminderResponse])
def list_reminders(db: Session = Depends(get_db)) -> list[ReminderResponse]:
    rows = db.scalars(select(Reminder).order_by(Reminder.created_at.desc())).all()
    return [_to_response(r) for r in rows]


@router.post("", response_model=ReminderResponse, status_code=status.HTTP_201_CREATED)
def create_reminder(payload: ReminderCreate, db: Session = Depends(get_db)) -> ReminderResponse:
    now = utc_now_iso()
    rem = Reminder(
        id=new_ulid("rem"),
        title=payload.title.strip(),
        body=payload.body,
        trigger_type=payload.trigger_type,
        trigger_at=payload.trigger_at,
        cron_expr=payload.cron_expr,
        condition_json=json.dumps(payload.condition_json, ensure_ascii=False)
        if payload.condition_json is not None
        else None,
        severity=payload.severity,
        deep_link=payload.deep_link,
        linked_domain=payload.linked_domain,
        linked_entity_id=payload.linked_entity_id,
        status="active",
        created_at=now,
        updated_at=now,
    )
    db.add(rem)
    db.commit()
    db.refresh(rem)
    return _to_response(rem)


@router.patch("/{reminder_id}", response_model=ReminderResponse)
def update_reminder(
    reminder_id: str,
    payload: ReminderUpdate,
    db: Session = Depends(get_db),
) -> ReminderResponse:
    rem = db.get(Reminder, reminder_id)
    if not rem:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reminder not found")

    updates = payload.model_dump(exclude_unset=True)
    if "condition_json" in updates:
        val = updates.pop("condition_json")
        rem.condition_json = json.dumps(val, ensure_ascii=False) if val is not None else None
    for k, v in updates.items():
        setattr(rem, k, v)
    rem.updated_at = utc_now_iso()
    db.commit()
    db.refresh(rem)
    return _to_response(rem)


@router.delete("/{reminder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reminder(reminder_id: str, db: Session = Depends(get_db)) -> None:
    rem = db.get(Reminder, reminder_id)
    if not rem:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reminder not found")
    db.delete(rem)
    db.commit()


@router.get("/push-config", response_model=PushConfigResponse)
def get_push_config(db: Session = Depends(get_db)) -> PushConfigResponse:
    return PushConfigResponse(**build_push_config_payload(db))


@router.put("/push-config", response_model=PushConfigResponse)
async def update_push_config(
    payload: PushConfigUpdateRequest,
    db: Session = Depends(get_db),
) -> PushConfigResponse:
    save_push_preferences(db, channels=payload.channels, rules=payload.rules)
    await event_hub.broadcast("reminder.updated", {"action": "push_config_updated"})
    return PushConfigResponse(**build_push_config_payload(db))


@router.post("/test-push")
async def test_push(payload: TestPushRequest) -> dict[str, Any]:
    result = await dispatch_notification(
        title=payload.title,
        body=payload.body,
        severity=payload.severity,
        deep_link=payload.deep_link,
    )
    return {"status": "dispatched", "channels": result}
