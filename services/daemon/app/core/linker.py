"""Cross-module reminder synchronization helper for investing plans & CRM follow-ups."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.ids import new_ulid, utc_now_iso
from app.db.models import Reminder


def sync_linked_reminder(
    db: Session,
    *,
    linked_domain: str,
    linked_entity_id: str,
    title: str,
    body: str,
    trigger_at: str | None,
    deep_link: str,
    severity: str = "normal",
) -> Reminder | None:
    """Create, update, or disable a linked reminder when a due/follow-up timestamp changes."""
    existing = db.scalar(
        select(Reminder).where(
            Reminder.linked_domain == linked_domain,
            Reminder.linked_entity_id == linked_entity_id,
        )
    )
    now = utc_now_iso()

    if not trigger_at:
        if existing and existing.status == "active":
            existing.status = "disabled"
            existing.updated_at = now
        return existing

    # Normalize bare YYYY-MM-DD into a morning 09:00 local-ish UTC ISO timestamp if needed
    normalized_ts = trigger_at.strip()
    if len(normalized_ts) == 10 and normalized_ts[4] == "-" and normalized_ts[7] == "-":
        normalized_ts = f"{normalized_ts}T01:00:00+00:00"

    if existing:
        existing.title = title
        existing.body = body
        existing.trigger_at = normalized_ts
        existing.deep_link = deep_link
        existing.severity = severity
        if existing.status != "fired":
            existing.status = "active"
        existing.updated_at = now
        return existing

    rem = Reminder(
        id=new_ulid("rem"),
        title=title,
        body=body,
        trigger_type="once",
        trigger_at=normalized_ts,
        severity=severity,
        deep_link=deep_link,
        linked_domain=linked_domain,
        linked_entity_id=linked_entity_id,
        status="active",
        created_at=now,
        updated_at=now,
    )
    db.add(rem)
    return rem


def delete_linked_reminders(db: Session, *, linked_domain: str, linked_entity_id: str) -> None:
    rows = db.scalars(
        select(Reminder).where(
            Reminder.linked_domain == linked_domain,
            Reminder.linked_entity_id == linked_entity_id,
        )
    ).all()
    for row in rows:
        db.delete(row)
