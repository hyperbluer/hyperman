"""Todo CRUD API with real-time WebSocket broadcasts."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.linker import delete_linked_reminders, sync_linked_reminder
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import Reminder, Todo
from app.schemas import TodoCreate, TodoResponse, TodoUpdate

router = APIRouter(prefix="/api/v1/todos", tags=["todos"], dependencies=[Depends(require_auth)])


def _to_response(todo: Todo, remind_at: str | None = None) -> TodoResponse:
    try:
        tags = json.loads(todo.tags or "[]")
    except json.JSONDecodeError:
        tags = []
    return TodoResponse(
        id=todo.id,
        title=todo.title,
        description=todo.description,
        status=todo.status,
        priority=todo.priority,
        due_at=todo.due_at,
        remind_at=remind_at,
        rrule=todo.rrule,
        tags=tags,
        linked_domain=todo.linked_domain,
        linked_entity_id=todo.linked_entity_id,
        obsidian_note_id=todo.obsidian_note_id,
        completed_at=todo.completed_at,
        created_at=todo.created_at,
        updated_at=todo.updated_at,
    )


def _active_reminder_map(db: Session) -> dict[str, str | None]:
    rems = db.scalars(
        select(Reminder).where(
            Reminder.linked_domain == "todo",
            Reminder.status == "active",
        )
    ).all()
    return {r.linked_entity_id: r.trigger_at for r in rems if r.linked_entity_id}


@router.get("", response_model=list[TodoResponse])
def list_todos(
    status_filter: str | None = Query(default=None, alias="status"),
    due: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[TodoResponse]:
    stmt = select(Todo).order_by(Todo.priority.asc(), Todo.created_at.desc())
    if status_filter and status_filter != "all":
        stmt = stmt.where(Todo.status == status_filter)
    rows = db.scalars(stmt).all()

    if due == "today":
        today_prefix = datetime.now(UTC).strftime("%Y-%m-%d")
        rows = [r for r in rows if r.due_at and r.due_at.startswith(today_prefix)]

    rem_map = _active_reminder_map(db)
    return [_to_response(r, rem_map.get(r.id)) for r in rows]


@router.post("", response_model=TodoResponse, status_code=status.HTTP_201_CREATED)
async def create_todo(payload: TodoCreate, db: Session = Depends(get_db)) -> TodoResponse:
    try:
        assert_no_secrets(payload.title, payload.description)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    todo = Todo(
        id=new_ulid("td"),
        title=payload.title.strip(),
        description=payload.description,
        status=payload.status,
        priority=payload.priority,
        due_at=payload.due_at,
        rrule=payload.rrule,
        tags=json.dumps(payload.tags, ensure_ascii=False),
        linked_domain=payload.linked_domain,
        linked_entity_id=payload.linked_entity_id,
        obsidian_note_id=payload.obsidian_note_id,
        completed_at=now if payload.status == "done" else None,
        created_at=now,
        updated_at=now,
    )
    db.add(todo)

    effective_remind = payload.remind_at or (payload.due_at if payload.enable_reminder else None)
    if effective_remind and todo.status not in {"done", "cancelled"}:
        sync_linked_reminder(
            db,
            linked_domain="todo",
            linked_entity_id=todo.id,
            title=f"待办提醒：{todo.title}",
            body=todo.description or f"优先级 P{todo.priority} · 截止 {todo.due_at or '未设置'}",
            trigger_at=effective_remind,
            deep_link="/todos",
            severity="critical" if todo.priority == 0 else "normal",
        )

    db.commit()
    db.refresh(todo)

    res = _to_response(todo, effective_remind)
    await event_hub.broadcast("todo.updated", {"action": "created", "todo": res.model_dump()})
    return res


@router.patch("/{todo_id}", response_model=TodoResponse)
async def update_todo(
    todo_id: str,
    payload: TodoUpdate,
    db: Session = Depends(get_db),
) -> TodoResponse:
    todo = db.get(Todo, todo_id)
    if not todo:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Todo not found")

    try:
        assert_no_secrets(payload.title, payload.description)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    remind_at_provided = "remind_at" in updates
    remind_at_val = updates.pop("remind_at", None)
    enable_rem_provided = "enable_reminder" in updates
    enable_rem_val = updates.pop("enable_reminder", None)
    now = utc_now_iso()

    if "tags" in updates and updates["tags"] is not None:
        todo.tags = json.dumps(updates.pop("tags"), ensure_ascii=False)
    for field_name, val in updates.items():
        setattr(todo, field_name, val)

    if payload.status == "done" and not todo.completed_at:
        todo.completed_at = now
    elif payload.status and payload.status != "done":
        todo.completed_at = None

    todo.updated_at = now

    if todo.status in {"done", "cancelled"}:
        sync_linked_reminder(
            db,
            linked_domain="todo",
            linked_entity_id=todo.id,
            title=f"待办提醒：{todo.title}",
            body=todo.description or "",
            trigger_at=None,
            deep_link="/todos",
        )
    elif remind_at_provided or enable_rem_provided or "due_at" in updates or "title" in updates:
        if enable_rem_val is False:
            target_remind = None
        elif remind_at_provided:
            target_remind = remind_at_val
        elif enable_rem_val is True:
            target_remind = todo.due_at
        else:
            existing_map = _active_reminder_map(db)
            target_remind = existing_map.get(todo.id)

        if target_remind or enable_rem_val is False or remind_at_provided:
            sync_linked_reminder(
                db,
                linked_domain="todo",
                linked_entity_id=todo.id,
                title=f"待办提醒：{todo.title}",
                body=todo.description or f"优先级 P{todo.priority} · 截止 {todo.due_at or '-'}",
                trigger_at=target_remind,
                deep_link="/todos",
                severity="critical" if todo.priority == 0 else "normal",
            )

    db.commit()
    db.refresh(todo)

    rem_map = _active_reminder_map(db)
    res = _to_response(todo, rem_map.get(todo.id))
    await event_hub.broadcast("todo.updated", {"action": "updated", "todo": res.model_dump()})
    return res


@router.delete("/{todo_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_todo(todo_id: str, db: Session = Depends(get_db)) -> None:
    todo = db.get(Todo, todo_id)
    if not todo:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Todo not found")
    delete_linked_reminders(db, linked_domain="todo", linked_entity_id=todo.id)
    db.delete(todo)
    db.commit()
    await event_hub.broadcast("todo.updated", {"action": "deleted", "id": todo_id})
