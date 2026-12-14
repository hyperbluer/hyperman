"""Global Inbox API: quick capture, AI triage, and one-click conversion."""

from __future__ import annotations

import asyncio
import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.clipper import clip_url_to_obsidian
from app.api.ws import event_hub
from app.core.ai_router import _heuristic_triage, triage_inbox_item
from app.core.ids import new_ulid, utc_now_iso
from app.core.invest_engine import ingest_invest_event
from app.core.llm_client import resolve_default_llm_config
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db, get_session_factory
from app.db.models import BizProject, InboxItem, SoftwareCatalog, Todo
from app.schemas import InboxConvertRequest, InboxCreate, InboxResponse, InboxUpdate

logger = logging.getLogger("hyperman.inbox")
router = APIRouter(prefix="/api/v1/inbox", tags=["inbox"], dependencies=[Depends(require_auth)])

_URL_RE = re.compile(r"https?://[^\s]+", re.IGNORECASE)
_BG_TRIAGE_TASKS: set[asyncio.Task[None]] = set()


async def _run_async_ai_triage(item_id: str, raw_content: str, content_type: str) -> None:
    """Refine inbox AI summary/category in background without blocking quick capture."""
    try:
        triaged = await triage_inbox_item(raw_content, content_type)
        with get_session_factory()() as bg_db:
            row = bg_db.get(InboxItem, item_id)
            if not row or row.status != "pending":
                return
            row.ai_summary = triaged.get("summary")
            row.ai_suggested_type = triaged.get("suggested_type")
            row.ai_suggested_payload = json.dumps(
                triaged.get("suggested_payload") or {}, ensure_ascii=False
            )
            row.updated_at = utc_now_iso()
            bg_db.commit()
            bg_db.refresh(row)
            res = _to_response(row)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
    except Exception as exc:
        logger.debug("Background inbox AI triage failed for %s: %s", item_id, exc)


def _to_response(item: InboxItem) -> InboxResponse:
    payload = None
    if item.ai_suggested_payload:
        try:
            payload = json.loads(item.ai_suggested_payload)
        except json.JSONDecodeError:
            payload = None
    return InboxResponse(
        id=item.id,
        source=item.source,
        content_type=item.content_type,
        raw_content=item.raw_content,
        ai_summary=item.ai_summary,
        ai_suggested_type=item.ai_suggested_type,
        ai_suggested_payload=payload,
        status=item.status,
        converted_entity_type=item.converted_entity_type,
        converted_entity_id=item.converted_entity_id,
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


@router.get("", response_model=list[InboxResponse])
def list_inbox(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[InboxResponse]:
    stmt = select(InboxItem).order_by(InboxItem.created_at.desc()).limit(limit)
    if status_filter and status_filter != "all":
        stmt = stmt.where(InboxItem.status == status_filter)
    rows = db.scalars(stmt).all()
    return [_to_response(row) for row in rows]


@router.post("", response_model=InboxResponse, status_code=status.HTTP_201_CREATED)
async def create_inbox_item(
    payload: InboxCreate,
    db: Session = Depends(get_db),
) -> InboxResponse:
    try:
        assert_no_secrets(payload.raw_content)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    item = InboxItem(
        id=new_ulid("inb"),
        source=payload.source,
        content_type=payload.content_type,
        raw_content=payload.raw_content.strip(),
        status="pending",
        created_at=now,
        updated_at=now,
    )

    should_bg_triage = False
    if payload.auto_triage:
        if payload.async_triage:
            # Instant 0ms local heuristic triage so quick capture returns immediately (<15ms)
            instant = _heuristic_triage(item.raw_content, item.content_type)
            item.ai_summary = instant.get("summary")
            item.ai_suggested_type = instant.get("suggested_type")
            item.ai_suggested_payload = json.dumps(
                instant.get("suggested_payload") or {}, ensure_ascii=False
            )
            should_bg_triage = resolve_default_llm_config() is not None
        else:
            triaged = await triage_inbox_item(item.raw_content, item.content_type)
            item.ai_summary = triaged.get("summary")
            item.ai_suggested_type = triaged.get("suggested_type")
            item.ai_suggested_payload = json.dumps(
                triaged.get("suggested_payload") or {}, ensure_ascii=False
            )

    db.add(item)
    db.commit()
    db.refresh(item)

    res = _to_response(item)
    await event_hub.broadcast("inbox.created", res.model_dump())
    if payload.auto_triage and not should_bg_triage:
        await event_hub.broadcast("inbox.triaged", res.model_dump())
    if should_bg_triage:
        task = asyncio.create_task(
            _run_async_ai_triage(item.id, item.raw_content, item.content_type)
        )
        _BG_TRIAGE_TASKS.add(task)
        task.add_done_callback(_BG_TRIAGE_TASKS.discard)
    return res


@router.post("/{item_id}/convert", response_model=InboxResponse)
async def convert_inbox_item(
    item_id: str,
    payload: InboxConvertRequest,
    db: Session = Depends(get_db),
) -> InboxResponse:
    item = db.get(InboxItem, item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inbox item not found")

    now = utc_now_iso()
    if payload.target_type == "archive":
        item.status = "archived"
        item.updated_at = now
        db.commit()
        db.refresh(item)
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    if payload.target_type == "todo":
        todo_title = (payload.title or item.ai_summary or item.raw_content.splitlines()[0]).strip()
        todo = Todo(
            id=new_ulid("td"),
            title=todo_title[:200],
            description=item.raw_content if item.raw_content != todo_title else None,
            status="todo",
            priority=payload.priority,
            due_at=payload.due_at,
            tags=json.dumps(payload.tags, ensure_ascii=False),
            created_at=now,
            updated_at=now,
        )
        db.add(todo)
        item.status = "processed"
        item.converted_entity_type = "todo"
        item.converted_entity_id = todo.id
        item.updated_at = now
        db.commit()
        db.refresh(item)
        await event_hub.broadcast("todo.updated", {"id": todo.id, "action": "created"})
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    if payload.target_type == "obsidian_clipping":
        url_match = _URL_RE.search(item.raw_content)
        target_url = url_match.group(0) if url_match else item.raw_content
        clip = await clip_url_to_obsidian(
            db,
            url=target_url,
            title_override=payload.title,
            extra_tags=payload.tags,
        )
        item.status = "processed"
        item.converted_entity_type = "obsidian_clipping"
        item.converted_entity_id = clip.doc_id
        item.updated_at = now
        db.commit()
        db.refresh(item)
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    if payload.target_type == "invest_event":
        evt_title = (payload.title or item.ai_summary or item.raw_content.splitlines()[0]).strip()
        evt, _ = await ingest_invest_event(
            db,
            source="manual",
            title=evt_title[:120],
            content=item.raw_content,
        )
        item.status = "processed"
        item.converted_entity_type = "invest_event"
        item.converted_entity_id = evt.id
        item.updated_at = now
        db.commit()
        db.refresh(item)
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    if payload.target_type == "biz_project":
        proj_title = (payload.title or item.ai_summary or item.raw_content.splitlines()[0]).strip()
        project = BizProject(
            id=new_ulid("biz"),
            title=proj_title[:120],
            stage="idea",
            pain_point=item.raw_content,
            created_at=now,
            updated_at=now,
        )
        db.add(project)
        item.status = "processed"
        item.converted_entity_type = "biz_project"
        item.converted_entity_id = project.id
        item.updated_at = now
        db.commit()
        db.refresh(item)
        await event_hub.broadcast(
            "business.updated", {"action": "project_created", "id": project.id}
        )
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    if payload.target_type == "software":
        sw_name = (payload.title or item.raw_content.splitlines()[0]).strip()[:80]
        slug_base = re.sub(r"[^a-zA-Z0-9]+", "-", sw_name.lower()).strip("-") or "tool"
        sw = SoftwareCatalog(
            id=new_ulid("sw"),
            name=sw_name,
            slug=f"{slug_base}-{new_ulid()[-5:].lower()}",
            category="dev",
            platforms='["mac"]',
            status="active",
            official_url=item.raw_content if item.content_type == "url" else None,
            created_at=now,
            updated_at=now,
        )
        db.add(sw)
        item.status = "processed"
        item.converted_entity_type = "software"
        item.converted_entity_id = sw.id
        item.updated_at = now
        db.commit()
        db.refresh(item)
        await event_hub.broadcast("software.updated", {"action": "created", "id": sw.id})
        res = _to_response(item)
        await event_hub.broadcast("inbox.triaged", res.model_dump())
        return res

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported target_type")


@router.patch("/{item_id}", response_model=InboxResponse)
async def update_inbox_item(
    item_id: str,
    payload: InboxUpdate,
    db: Session = Depends(get_db),
) -> InboxResponse:
    item = db.get(InboxItem, item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inbox item not found")

    try:
        assert_no_secrets(payload.raw_content, payload.ai_summary)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updates = payload.model_dump(exclude_unset=True)
    if "raw_content" in updates and updates["raw_content"] is not None:
        item.raw_content = updates.pop("raw_content").strip()
    for k, v in updates.items():
        setattr(item, k, v)
    item.updated_at = utc_now_iso()
    db.commit()
    db.refresh(item)
    res = _to_response(item)
    await event_hub.broadcast("inbox.triaged", res.model_dump())
    return res


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_inbox_item(item_id: str, db: Session = Depends(get_db)) -> None:
    item = db.get(InboxItem, item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inbox item not found")
    db.delete(item)
    db.commit()
