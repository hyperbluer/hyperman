"""Personal Assistant Agent Tool Registry & Interactive Write-Approval Broker (v0.2.0)."""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.agent_hub import agent_hub, detect_providers
from app.core.brief_engine import generate_morning_brief, today_date_str
from app.core.ids import new_ulid, utc_now_iso
from app.core.linker import sync_linked_reminder
from app.core.mcp_client import namespaced_mcp_tool_name
from app.core.memory_engine import (
    create_memory,
    delete_memory,
    episode_to_dict,
    list_episodes,
    list_memories,
    memory_to_dict,
)
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.core.skills_engine import ensure_builtin_skills, skill_to_dict, slugify_skill_name
from app.core.study_engine import _next_review_iso, get_active_study_profile
from app.core.web_research import (
    load_web_search_config,
)
from app.core.web_research import (
    read_web_pages as read_web_pages_core,
)
from app.core.web_research import (
    run_web_search as run_web_search_core,
)
from app.db.models import (
    AgentRoutine,
    AgentSession,
    BizContact,
    BizProject,
    CostLedger,
    DailyBrief,
    InboxItem,
    InvestAsset,
    InvestEvent,
    InvestPlan,
    McpServer,
    ObsidianDoc,
    PersonalSkill,
    Reminder,
    SoftwareCatalog,
    StudyMistake,
    Todo,
)

logger = logging.getLogger("hyperman.agent_tools")

ToolMode = Literal["read", "write"]
ToolResultTuple = tuple[dict[str, Any], list[tuple[str, dict[str, Any]]]]
ToolHandler = Callable[[Session, dict[str, Any]], ToolResultTuple | Awaitable[ToolResultTuple]]


@dataclass(frozen=True)
class AgentToolSpec:
    name: str
    label: str
    description: str
    mode: ToolMode
    parameters: dict[str, Any]
    handler: ToolHandler

    def to_llm_schema(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "parameters": self.parameters,
        }

    def to_public_info(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "label": self.label,
            "description": self.description,
            "mode": self.mode,
        }


# --- Interactive Write-Approval Broker ---


@dataclass
class PendingToolApproval:
    approval_id: str
    conversation_id: str
    tool_call_id: str
    tool_name: str
    tool_label: str
    arguments: dict[str, Any]
    created_at: float = field(default_factory=time.monotonic)
    event: asyncio.Event = field(default_factory=asyncio.Event)
    decision: Literal["approve", "reject"] | None = None
    auto_approve_writes: bool = False


class ToolApprovalBroker:
    """In-memory async broker pausing write tool calls until user approves or rejects."""

    def __init__(self) -> None:
        self._pending: dict[str, PendingToolApproval] = {}

    def create(
        self,
        *,
        conversation_id: str,
        tool_call_id: str,
        tool_name: str,
        tool_label: str,
        arguments: dict[str, Any],
    ) -> PendingToolApproval:
        entry = PendingToolApproval(
            approval_id=new_ulid("apr"),
            conversation_id=conversation_id,
            tool_call_id=tool_call_id,
            tool_name=tool_name,
            tool_label=tool_label,
            arguments=arguments,
        )
        self._pending[entry.approval_id] = entry
        return entry

    def get(self, approval_id: str) -> PendingToolApproval | None:
        return self._pending.get(approval_id)

    def resolve(
        self,
        approval_id: str,
        *,
        conversation_id: str,
        decision: Literal["approve", "reject"],
        auto_approve_writes: bool = False,
    ) -> PendingToolApproval | None:
        entry = self._pending.get(approval_id)
        if entry is None or entry.conversation_id != conversation_id:
            return None
        entry.decision = decision
        entry.auto_approve_writes = bool(auto_approve_writes)
        entry.event.set()
        return entry

    def cleanup(self, approval_id: str) -> None:
        self._pending.pop(approval_id, None)

    def list_for_conversation(self, conversation_id: str) -> list[dict[str, Any]]:
        return [
            {
                "approval_id": e.approval_id,
                "tool_call_id": e.tool_call_id,
                "name": e.tool_name,
                "label": e.tool_label,
                "arguments": e.arguments,
            }
            for e in self._pending.values()
            if e.conversation_id == conversation_id and e.decision is None
        ]


tool_approval_broker = ToolApprovalBroker()


# --- Read Tools ---


def _tool_list_todos(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    status_filter = str(args.get("status") or "active").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 50))
    stmt = select(Todo)
    if status_filter == "active":
        stmt = stmt.where(Todo.status.in_(["todo", "doing"]))
    elif status_filter in {"todo", "doing", "done", "cancelled"}:
        stmt = stmt.where(Todo.status == status_filter)
    priority = args.get("priority")
    if priority is not None and str(priority).strip() != "":
        try:
            stmt = stmt.where(Todo.priority == int(priority))
        except (TypeError, ValueError):
            pass
    stmt = stmt.order_by(Todo.priority.asc(), Todo.due_at.asc(), Todo.id.desc()).limit(limit)
    rows = db.scalars(stmt).all()
    items = [
        {
            "id": r.id,
            "title": r.title,
            "status": r.status,
            "priority": r.priority,
            "due_at": r.due_at,
            "tags": json.loads(r.tags) if r.tags else [],
            "description": (r.description or "")[:200] or None,
        }
        for r in rows
    ]
    return {"ok": True, "count": len(items), "todos": items}, []


def _tool_list_reminders(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    status_filter = str(args.get("status") or "active").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 50))
    stmt = select(Reminder)
    if status_filter != "all":
        stmt = stmt.where(Reminder.status == status_filter)
    stmt = stmt.order_by(Reminder.trigger_at.asc(), Reminder.id.desc()).limit(limit)
    rows = db.scalars(stmt).all()
    items = [
        {
            "id": r.id,
            "title": r.title,
            "body": (r.body or "")[:200] or None,
            "trigger_type": r.trigger_type,
            "trigger_at": r.trigger_at,
            "cron_expr": r.cron_expr,
            "severity": r.severity,
            "status": r.status,
        }
        for r in rows
    ]
    return {"ok": True, "count": len(items), "reminders": items}, []


def _tool_list_inbox(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    status_filter = str(args.get("status") or "pending").strip().lower()
    limit = max(1, min(int(args.get("limit") or 15), 40))
    stmt = select(InboxItem)
    if status_filter != "all":
        stmt = stmt.where(InboxItem.status == status_filter)
    stmt = stmt.order_by(InboxItem.id.desc()).limit(limit)
    rows = db.scalars(stmt).all()
    items = [
        {
            "id": r.id,
            "source": r.source,
            "content_type": r.content_type,
            "raw_content": r.raw_content[:300],
            "ai_summary": r.ai_summary,
            "ai_suggested_type": r.ai_suggested_type,
            "status": r.status,
            "created_at": r.created_at,
        }
        for r in rows
    ]
    return {"ok": True, "count": len(items), "inbox_items": items}, []


async def _tool_search_obsidian(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    from app.core.embeddings import hybrid_search_knowledge

    query = str(args.get("query") or "").strip()
    limit = max(1, min(int(args.get("limit") or 8), 20))
    if not query:
        rows = db.scalars(
            select(ObsidianDoc).order_by(ObsidianDoc.updated_at.desc()).limit(limit)
        ).all()
        return {
            "ok": True,
            "count": len(rows),
            "used_vector": False,
            "notes": [
                {
                    "id": d.id,
                    "title": d.title,
                    "rel_path": d.rel_path,
                    "doc_type": d.doc_type,
                    "tags": json.loads(d.tags) if d.tags else [],
                    "updated_at": d.updated_at,
                }
                for d in rows
            ],
        }, []

    hybrid = await hybrid_search_knowledge(db, query, entity_types=("obsidian",), limit=limit)
    notes: list[dict[str, Any]] = []
    for item in hybrid.get("results") or []:
        meta = item.get("meta") or {}
        notes.append(
            {
                "id": item.get("entity_id"),
                "title": item.get("title"),
                "rel_path": meta.get("rel_path") or "",
                "doc_type": meta.get("doc_type") or "note",
                "snippet": item.get("snippet") or "",
                "retrieval_mode": item.get("retrieval_mode") or "fts",
            }
        )
    return {
        "ok": True,
        "query": query,
        "used_vector": bool(hybrid.get("used_vector")),
        "count": len(notes),
        "notes": notes,
    }, []


def _tool_read_obsidian_note(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    doc_id = str(args.get("doc_id") or "").strip()
    rel_path = str(args.get("rel_path") or "").strip()
    doc: ObsidianDoc | None = None
    if doc_id:
        doc = db.get(ObsidianDoc, doc_id)
    elif rel_path:
        doc = db.scalar(select(ObsidianDoc).where(ObsidianDoc.rel_path == rel_path))
    if doc is None:
        return {"ok": False, "error": "未找到对应的 Obsidian 笔记"}, []

    vault = obsidian_sync.vault_root
    if not vault:
        return {"ok": False, "error": "尚未配置 Obsidian Vault 路径"}, []
    full_path = (vault / doc.rel_path).resolve()
    try:
        full_path.relative_to(vault.resolve())
    except ValueError:
        return {"ok": False, "error": "非法路径"}, []
    if not full_path.is_file():
        return {"ok": False, "error": f"笔记文件不存在: {doc.rel_path}"}, []
    content = full_path.read_text(encoding="utf-8", errors="replace")
    return {
        "ok": True,
        "id": doc.id,
        "title": doc.title,
        "rel_path": doc.rel_path,
        "content": content[:6000],
        "truncated": len(content) > 6000,
    }, []


def _tool_get_today_brief(db: Session, _args: dict[str, Any]) -> ToolResultTuple:
    today_str = datetime.now().strftime("%Y-%m-%d")
    active_todos = db.scalars(
        select(Todo)
        .where(Todo.status.in_(["todo", "doing"]))
        .order_by(Todo.priority.asc(), Todo.due_at.asc())
        .limit(10)
    ).all()
    active_reminders = db.scalars(
        select(Reminder)
        .where(Reminder.status == "active")
        .order_by(Reminder.trigger_at.asc())
        .limit(8)
    ).all()
    pending_inbox = db.scalars(
        select(InboxItem)
        .where(InboxItem.status == "pending")
        .order_by(InboxItem.id.desc())
        .limit(5)
    ).all()
    brief_row = db.get(DailyBrief, today_str)
    return {
        "ok": True,
        "date": today_str,
        "active_todos": [
            {"id": t.id, "title": t.title, "priority": t.priority, "due_at": t.due_at}
            for t in active_todos
        ],
        "active_reminders": [
            {"id": r.id, "title": r.title, "trigger_at": r.trigger_at, "severity": r.severity}
            for r in active_reminders
        ],
        "pending_inbox_count": len(pending_inbox),
        "pending_inbox_preview": [i.ai_summary or i.raw_content[:80] for i in pending_inbox],
        "has_daily_brief": brief_row is not None,
    }, []


def _tool_query_investing(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    keyword = str(args.get("keyword") or "").strip().lower()
    assets = db.scalars(
        select(InvestAsset).order_by(InvestAsset.sort_order.asc(), InvestAsset.id.asc()).limit(30)
    ).all()
    if keyword:
        assets = [
            a
            for a in assets
            if keyword in a.symbol.lower()
            or keyword in a.name.lower()
            or keyword in (a.core_thesis or "").lower()
        ]
    events = db.scalars(
        select(InvestEvent)
        .order_by(InvestEvent.published_at.desc(), InvestEvent.id.desc())
        .limit(10)
    ).all()
    if keyword:
        events = [
            e
            for e in events
            if keyword in e.title.lower()
            or keyword in e.content.lower()
            or keyword in (e.ai_impact_analysis or "").lower()
        ]
    return {
        "ok": True,
        "watchlist": [
            {
                "id": a.id,
                "market": a.market,
                "symbol": a.symbol,
                "name": a.name,
                "group_type": a.group_type,
                "core_thesis": (a.core_thesis or "")[:240] or None,
            }
            for a in assets[:15]
        ],
        "recent_events": [
            {
                "id": e.id,
                "title": e.title,
                "sentiment": e.sentiment,
                "published_at": e.published_at,
                "ai_impact_analysis": (e.ai_impact_analysis or "")[:260] or None,
            }
            for e in events[:8]
        ],
    }, []


def _tool_query_study_mistakes(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    subject = str(args.get("subject") or "").strip()
    status_filter = str(args.get("mastery_status") or "unmastered").strip()
    limit = max(1, min(int(args.get("limit") or 10), 25))
    stmt = select(StudyMistake)
    if subject:
        stmt = stmt.where(StudyMistake.subject == subject)
    if status_filter and status_filter != "all":
        stmt = stmt.where(StudyMistake.mastery_status == status_filter)
    stmt = stmt.order_by(StudyMistake.id.desc()).limit(limit)
    rows = db.scalars(stmt).all()
    return {
        "ok": True,
        "count": len(rows),
        "mistakes": [
            {
                "id": m.id,
                "subject": m.subject,
                "knowledge_point": m.knowledge_point,
                "error_reason": m.error_reason,
                "question_text": m.question_text[:240],
                "mastery_status": m.mastery_status,
                "next_review_at": m.next_review_at,
            }
            for m in rows
        ],
    }, []


# --- Write Tools (Require user confirmation by default!) ---


def _tool_create_todo(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "title 不能为空"}, []
    description = str(args.get("description") or "").strip() or None
    assert_no_secrets(title, description)
    priority = int(args.get("priority") if args.get("priority") is not None else 2)
    priority = max(0, min(priority, 3))
    due_at = str(args.get("due_at") or "").strip() or None
    raw_tags = args.get("tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()][:8]
        if isinstance(raw_tags, list)
        else ["agent"]
    )
    now = utc_now_iso()
    todo = Todo(
        id=new_ulid("tod"),
        title=title[:200],
        description=description,
        status="todo",
        priority=priority,
        due_at=due_at,
        tags=json.dumps(tags, ensure_ascii=False),
        created_at=now,
        updated_at=now,
    )
    db.add(todo)
    db.commit()
    db.refresh(todo)
    return (
        {
            "ok": True,
            "todo": {
                "id": todo.id,
                "title": todo.title,
                "priority": todo.priority,
                "due_at": todo.due_at,
                "status": todo.status,
            },
        },
        [("todo.updated", {"action": "created", "id": todo.id})],
    )


def _tool_complete_todo(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    todo_id = str(args.get("todo_id") or "").strip()
    if not todo_id:
        return {"ok": False, "error": "todo_id 不能为空"}, []
    todo = db.get(Todo, todo_id)
    if todo is None:
        return {"ok": False, "error": f"未找到待办: {todo_id}"}, []
    now = utc_now_iso()
    todo.status = "done"
    todo.completed_at = now
    todo.updated_at = now
    db.commit()
    db.refresh(todo)
    return (
        {"ok": True, "todo": {"id": todo.id, "title": todo.title, "status": todo.status}},
        [("todo.updated", {"action": "completed", "id": todo.id})],
    )


def _tool_create_reminder(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "title 不能为空"}, []
    body = str(args.get("body") or "").strip() or None
    assert_no_secrets(title, body)
    trigger_at = str(args.get("trigger_at") or "").strip() or None
    severity = str(args.get("severity") or "normal").strip().lower()
    if severity not in {"low", "normal", "high", "urgent"}:
        severity = "normal"
    now = utc_now_iso()
    rem = Reminder(
        id=new_ulid("rem"),
        title=title[:200],
        body=body,
        trigger_type="once",
        trigger_at=trigger_at,
        severity=severity,
        status="active",
        created_at=now,
        updated_at=now,
    )
    db.add(rem)
    db.commit()
    db.refresh(rem)
    return (
        {
            "ok": True,
            "reminder": {
                "id": rem.id,
                "title": rem.title,
                "trigger_at": rem.trigger_at,
                "severity": rem.severity,
            },
        },
        [("reminder.updated", {"action": "created", "id": rem.id})],
    )


def _tool_capture_inbox(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    raw_content = str(args.get("raw_content") or "").strip()
    if not raw_content:
        return {"ok": False, "error": "raw_content 不能为空"}, []
    assert_no_secrets(raw_content)
    content_type = str(args.get("content_type") or "text").strip()
    now = utc_now_iso()
    item = InboxItem(
        id=new_ulid("inb"),
        source="agent_chat",
        content_type=content_type,
        raw_content=raw_content,
        status="pending",
        created_at=now,
        updated_at=now,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return (
        {"ok": True, "inbox_item": {"id": item.id, "raw_content": item.raw_content[:120]}},
        [("inbox.created", {"action": "created", "id": item.id})],
    )


def _tool_create_obsidian_note(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    body = str(args.get("body") or "").strip()
    if not title or not body:
        return {"ok": False, "error": "title 和 body 均不能为空"}, []
    assert_no_secrets(title, body)
    subdir = str(args.get("subdir") or "Agent").strip() or "Agent"
    raw_tags = args.get("tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()][:8]
        if isinstance(raw_tags, list)
        else ["agent"]
    )
    cleaned_title = "".join(ch if ch not in '/\\:*?"<>|' else "-" for ch in title)
    safe_title = cleaned_title[:48].strip() or "note"
    date_prefix = datetime.now().strftime("%Y-%m-%d")
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir=subdir,
            filename=f"{date_prefix}-{safe_title}.md",
            doc_type="note",
            title=title,
            tags=tags,
            body=body,
        )
    except RuntimeError as exc:
        return {"ok": False, "error": str(exc)}, []
    return (
        {"ok": True, "note": {"id": doc.id, "title": doc.title, "rel_path": doc.rel_path}},
        [("obsidian.changed", {"action": "created", "doc_id": doc.id})],
    )


def _tool_search_memory(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    query = str(args.get("query") or "").strip()
    category = str(args.get("category") or "").strip() or None
    limit = max(1, min(int(args.get("limit") or 10), 25))
    rows = list_memories(db, category=category, query=query or None, limit=limit, touch_access=True)
    return {
        "ok": True,
        "count": len(rows),
        "memories": [
            {
                "id": m.id,
                "category": m.category,
                "content": m.content,
                "importance": m.importance,
                "pinned": bool(m.pinned),
            }
            for m in rows
        ],
    }, []


def _tool_save_memory(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    content = str(args.get("content") or "").strip()
    if not content:
        return {"ok": False, "error": "content 不能为空"}, []
    category = str(args.get("category") or "fact").strip()
    importance = int(args.get("importance") if args.get("importance") is not None else 3)
    pinned = bool(args.get("pinned", False))
    raw_tags = args.get("tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()][:8]
        if isinstance(raw_tags, list)
        else []
    )
    mem, created = create_memory(
        db,
        content=content,
        category=category,
        tags=tags,
        importance=importance,
        pinned=pinned,
    )
    return (
        {"ok": True, "created": created, "memory": memory_to_dict(mem)},
        [("memories.updated", {"action": "created" if created else "updated", "id": mem.id})],
    )


def _tool_forget_memory(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    memory_id = str(args.get("memory_id") or "").strip()
    if not memory_id:
        return {"ok": False, "error": "memory_id 不能为空"}, []
    ok = delete_memory(db, memory_id)
    if not ok:
        return {"ok": False, "error": f"未找到记忆: {memory_id}"}, []
    return (
        {"ok": True, "deleted_id": memory_id},
        [("memories.updated", {"action": "deleted", "id": memory_id})],
    )


def _tool_search_episodes(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    query = str(args.get("query") or "").strip()
    limit = max(1, min(int(args.get("limit") or 8), 20))
    rows = list_episodes(db, query=query or None, limit=limit)
    return {
        "ok": True,
        "count": len(rows),
        "episodes": [episode_to_dict(ep) for ep in rows],
    }, []


def _tool_list_business_projects(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    stage = str(args.get("stage") or "all").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 50))
    stmt = select(BizProject).order_by(BizProject.updated_at.desc())
    if stage and stage != "all":
        stmt = stmt.where(BizProject.stage == stage)
    rows = db.scalars(stmt.limit(limit)).all()
    return {
        "ok": True,
        "count": len(rows),
        "projects": [
            {
                "id": p.id,
                "title": p.title,
                "stage": p.stage,
                "pain_point": (p.pain_point or "")[:200] or None,
                "monetization_model": (p.monetization_model or "")[:200] or None,
                "estimated_cost": p.estimated_cost,
                "actual_revenue": p.actual_revenue,
                "next_action": p.next_action,
            }
            for p in rows
        ],
    }, []


def _tool_list_software_catalog(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    category = str(args.get("category") or "all").strip().lower()
    keyword = str(args.get("keyword") or "").strip().lower()
    limit = max(1, min(int(args.get("limit") or 25), 60))
    stmt = select(SoftwareCatalog).order_by(SoftwareCatalog.name.asc())
    if category and category != "all":
        stmt = stmt.where(SoftwareCatalog.category == category)
    rows = list(db.scalars(stmt).all())
    if keyword:
        rows = [
            s
            for s in rows
            if keyword in s.name.lower()
            or keyword in s.slug.lower()
            or keyword in (s.official_url or "").lower()
        ]
    rows = rows[:limit]
    return {
        "ok": True,
        "count": len(rows),
        "software": [
            {
                "id": s.id,
                "name": s.name,
                "category": s.category,
                "platforms": json.loads(s.platforms or '["mac"]'),
                "status": s.status,
                "billing_cycle": s.billing_cycle,
                "price_amount": s.price_amount,
                "price_currency": s.price_currency,
                "next_renewal_at": s.next_renewal_at,
                "official_url": s.official_url,
            }
            for s in rows
        ],
    }, []


# --- Rich Domain Write Tools (Investing, Brief, Software, Business) ---

_VALID_INVEST_MARKETS = {
    "CN_A",
    "ETF",
    "FUND",
    "INDEX",
    "SECTOR",
    "HK",
    "US",
    "GOLD",
    "FUTURES",
    "CRYPTO",
}
_VALID_INVEST_GROUPS = {"holding", "watchlist", "sector_track"}
_VALID_PLAN_DIRECTIONS = {"buy", "add", "reduce", "sell", "observe"}
_VALID_BIZ_STAGES = {"idea", "research", "validating", "active", "paused", "archived"}
_VALID_SW_CATEGORIES = {"dev", "ai", "productivity", "finance", "ops"}
_VALID_SW_STATUSES = {"active", "backup", "deprecated"}
_VALID_SW_CYCLES = {"free", "monthly", "yearly", "one_time"}


def _tool_add_invest_asset(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    symbol = str(args.get("symbol") or "").strip().upper()
    name = str(args.get("name") or "").strip()
    if not symbol or not name:
        return {"ok": False, "error": "symbol 和 name 均不能为空"}, []
    market = str(args.get("market") or "CN_A").strip().upper()
    if market not in _VALID_INVEST_MARKETS:
        market = "CN_A"
    group_type = str(args.get("group_type") or "watchlist").strip().lower()
    if group_type not in _VALID_INVEST_GROUPS:
        group_type = "watchlist"
    core_thesis = str(args.get("core_thesis") or "").strip() or None
    raw_tags = args.get("sector_tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()][:8]
        if isinstance(raw_tags, list)
        else []
    )
    assert_no_secrets(name, core_thesis, " ".join(tags))

    now = utc_now_iso()
    existing = db.scalar(
        select(InvestAsset).where(
            InvestAsset.market == market,
            InvestAsset.symbol == symbol,
        )
    )
    if existing is not None:
        existing.name = name[:128]
        existing.group_type = group_type
        if core_thesis is not None:
            existing.core_thesis = core_thesis
        if tags:
            existing.sector_tags = json.dumps(tags, ensure_ascii=False)
        existing.updated_at = now
        db.commit()
        db.refresh(existing)
        asset = existing
        action = "asset_updated"
    else:
        asset = InvestAsset(
            id=new_ulid("ast"),
            market=market,
            symbol=symbol[:32],
            name=name[:128],
            group_type=group_type,
            sector_tags=json.dumps(tags, ensure_ascii=False),
            core_thesis=core_thesis,
            alert_rules_json="[]",
            sort_order=0,
            created_at=now,
            updated_at=now,
        )
        db.add(asset)
        db.commit()
        db.refresh(asset)
        action = "asset_created"

    return (
        {
            "ok": True,
            "action": action,
            "asset": {
                "id": asset.id,
                "market": asset.market,
                "symbol": asset.symbol,
                "name": asset.name,
                "group_type": asset.group_type,
                "core_thesis": asset.core_thesis,
            },
        },
        [("invest.updated", {"action": action, "id": asset.id})],
    )


def _tool_create_invest_plan(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    asset_id = str(args.get("asset_id") or "").strip()
    symbol = str(args.get("symbol") or "").strip().upper()
    entry_logic = str(args.get("entry_logic") or "").strip()
    if not entry_logic:
        return {"ok": False, "error": "entry_logic（逻辑说明）不能为空"}, []

    asset: InvestAsset | None = None
    if asset_id:
        asset = db.get(InvestAsset, asset_id)
    elif symbol:
        asset = db.scalar(select(InvestAsset).where(InvestAsset.symbol == symbol))
    if asset is None:
        return {"ok": False, "error": "未找到对应的自选/持仓标的，请先添加到持仓或观察池"}, []

    direction = str(args.get("direction") or "observe").strip().lower()
    if direction not in _VALID_PLAN_DIRECTIONS:
        direction = "observe"
    catalyst = str(args.get("catalyst") or "").strip() or None
    stop_loss_rule = str(args.get("stop_loss_rule") or "").strip() or None
    target_rule = str(args.get("target_rule") or "").strip() or None
    review_due_at = str(args.get("review_due_at") or "").strip() or None
    assert_no_secrets(entry_logic, catalyst, stop_loss_rule, target_rule)

    now = utc_now_iso()
    plan = InvestPlan(
        id=new_ulid("pln"),
        asset_id=asset.id,
        direction=direction,
        entry_logic=entry_logic,
        catalyst=catalyst,
        stop_loss_rule=stop_loss_rule,
        target_rule=target_rule,
        review_due_at=review_due_at,
        status="planned",
        created_at=now,
        updated_at=now,
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return (
        {
            "ok": True,
            "plan": {
                "id": plan.id,
                "asset_id": asset.id,
                "asset_symbol": asset.symbol,
                "asset_name": asset.name,
                "direction": plan.direction,
                "entry_logic": plan.entry_logic,
                "status": plan.status,
            },
        },
        [("invest.updated", {"action": "plan_created", "id": plan.id})],
    )


def _tool_create_invest_flash(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    content = str(args.get("content") or "").strip()
    if not title or not content:
        return {"ok": False, "error": "title 和 content 均不能为空"}, []
    sentiment = str(args.get("sentiment") or "neutral").strip().lower()
    if sentiment not in {"bullish", "bearish", "neutral"}:
        sentiment = "neutral"
    analysis = str(args.get("ai_impact_analysis") or "").strip() or None
    assert_no_secrets(title, content, analysis)

    matched_ids: list[str] = []
    raw_syms = args.get("symbols")
    if isinstance(raw_syms, list) and raw_syms:
        syms_upper = {str(s).strip().upper() for s in raw_syms if str(s).strip()}
        for a in db.scalars(select(InvestAsset)).all():
            if a.symbol.upper() in syms_upper or a.name in syms_upper:
                matched_ids.append(a.id)
    else:
        combined = f"{title} {content}".upper()
        for a in db.scalars(select(InvestAsset)).all():
            if a.symbol.upper() in combined or a.name.upper() in combined:
                matched_ids.append(a.id)

    now = utc_now_iso()
    evt = InvestEvent(
        id=new_ulid("iev"),
        source="agent_flash",
        external_id=None,
        title=title[:240],
        content=content[:4000],
        published_at=now,
        matched_asset_ids=json.dumps(matched_ids, ensure_ascii=False),
        sentiment=sentiment,
        relevance_score=80 if matched_ids else 50,
        ai_impact_analysis=analysis,
        notified=0,
        created_at=now,
    )
    db.add(evt)
    db.commit()
    db.refresh(evt)
    return (
        {
            "ok": True,
            "event": {
                "id": evt.id,
                "title": evt.title,
                "sentiment": evt.sentiment,
                "matched_asset_count": len(matched_ids),
            },
        },
        [("invest.updated", {"action": "event_created", "id": evt.id})],
    )


def _tool_generate_daily_brief(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    target_date = str(args.get("date") or "").strip() or today_date_str()
    row = generate_morning_brief(db, target_date=target_date)
    morning: dict[str, Any] = {}
    if row.morning_brief_json:
        try:
            morning = json.loads(row.morning_brief_json)
        except json.JSONDecodeError:
            morning = {}
    return (
        {
            "ok": True,
            "date": row.date,
            "morning_brief": morning,
        },
        [("brief.updated", {"date": row.date})],
    )


def _slugify_software(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or f"sw-{new_ulid()[-6:].lower()}"


def _tool_add_software_item(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"ok": False, "error": "软件名称 name 不能为空"}, []
    category = str(args.get("category") or "dev").strip().lower()
    if category not in _VALID_SW_CATEGORIES:
        category = "dev"
    status_val = str(args.get("status") or "active").strip().lower()
    if status_val not in _VALID_SW_STATUSES:
        status_val = "active"
    billing_cycle = str(args.get("billing_cycle") or "free").strip().lower()
    if billing_cycle not in _VALID_SW_CYCLES:
        billing_cycle = "free"
    official_url = str(args.get("official_url") or "").strip() or None
    next_renewal_at = str(args.get("next_renewal_at") or "").strip() or None
    price_amount = float(args.get("price_amount") or 0.0)
    price_currency = str(args.get("price_currency") or "CNY").strip().upper()[:16]
    raw_platforms = args.get("platforms")
    platforms = (
        [str(p).strip() for p in raw_platforms if str(p).strip()][:6]
        if isinstance(raw_platforms, list) and raw_platforms
        else ["mac"]
    )
    assert_no_secrets(name, official_url)

    base_slug = _slugify_software(str(args.get("slug") or name))
    slug = base_slug
    if db.scalar(select(SoftwareCatalog).where(SoftwareCatalog.slug == slug)) is not None:
        slug = f"{base_slug}-{new_ulid()[-5:].lower()}"

    now = utc_now_iso()
    sw = SoftwareCatalog(
        id=new_ulid("sw"),
        name=name[:128],
        slug=slug[:128],
        category=category,
        platforms=json.dumps(platforms, ensure_ascii=False),
        status=status_val,
        official_url=official_url,
        billing_cycle=billing_cycle,
        price_amount=price_amount,
        price_currency=price_currency,
        next_renewal_at=next_renewal_at,
        created_at=now,
        updated_at=now,
    )
    db.add(sw)
    db.flush()

    if next_renewal_at:
        try:
            dt = datetime.strptime(next_renewal_at[:10], "%Y-%m-%d")
            remind_ts = f"{(dt - timedelta(days=7)).strftime('%Y-%m-%d')}T01:00:00+00:00"
        except ValueError:
            remind_ts = next_renewal_at
        sync_linked_reminder(
            db,
            linked_domain="software",
            linked_entity_id=sw.id,
            title=f"软件续费前 7 天提醒：{sw.name}",
            body=(
                f"到期日 {sw.next_renewal_at} · 周期 {sw.billing_cycle} · "
                f"金额 {sw.price_amount} {sw.price_currency}"
            ),
            trigger_at=remind_ts,
            deep_link="/software",
            severity="critical",
        )

    db.commit()
    db.refresh(sw)
    return (
        {
            "ok": True,
            "software": {
                "id": sw.id,
                "name": sw.name,
                "slug": sw.slug,
                "category": sw.category,
                "billing_cycle": sw.billing_cycle,
                "price_amount": sw.price_amount,
                "price_currency": sw.price_currency,
                "next_renewal_at": sw.next_renewal_at,
            },
        },
        [("software.updated", {"action": "created", "id": sw.id})],
    )


def _tool_create_business_project(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "商业项目名称 title 不能为空"}, []
    stage = str(args.get("stage") or "idea").strip().lower()
    if stage not in _VALID_BIZ_STAGES:
        stage = "idea"
    pain_point = str(args.get("pain_point") or "").strip() or None
    monetization_model = str(args.get("monetization_model") or "").strip() or None
    next_action = str(args.get("next_action") or "").strip() or None
    local_repo_path = str(args.get("local_repo_path") or "").strip() or None
    estimated_cost = float(args.get("estimated_cost") or 0.0)
    actual_revenue = float(args.get("actual_revenue") or 0.0)
    assert_no_secrets(title, pain_point, monetization_model, next_action)

    now = utc_now_iso()
    project = BizProject(
        id=new_ulid("biz"),
        title=title[:200],
        stage=stage,
        pain_point=pain_point,
        monetization_model=monetization_model,
        estimated_cost=estimated_cost,
        actual_revenue=actual_revenue,
        local_repo_path=local_repo_path,
        next_action=next_action,
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return (
        {
            "ok": True,
            "project": {
                "id": project.id,
                "title": project.title,
                "stage": project.stage,
                "pain_point": project.pain_point,
                "monetization_model": project.monetization_model,
                "next_action": project.next_action,
            },
        },
        [("business.updated", {"action": "project_created", "id": project.id})],
    )


def _tool_update_business_project(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    project_id = str(args.get("project_id") or "").strip()
    if not project_id:
        return {"ok": False, "error": "project_id 不能为空"}, []
    project = db.get(BizProject, project_id)
    if project is None:
        return {"ok": False, "error": f"未找到商业项目: {project_id}"}, []

    if args.get("stage") is not None:
        st = str(args["stage"]).strip().lower()
        if st in _VALID_BIZ_STAGES:
            project.stage = st
    for field_name in ("title", "pain_point", "monetization_model", "next_action"):
        if args.get(field_name) is not None:
            val = str(args[field_name]).strip()
            assert_no_secrets(val)
            setattr(project, field_name, val or None)
    if args.get("estimated_cost") is not None:
        project.estimated_cost = float(args["estimated_cost"])
    if args.get("actual_revenue") is not None:
        project.actual_revenue = float(args["actual_revenue"])

    project.updated_at = utc_now_iso()
    db.commit()
    db.refresh(project)
    return (
        {
            "ok": True,
            "project": {
                "id": project.id,
                "title": project.title,
                "stage": project.stage,
                "next_action": project.next_action,
                "actual_revenue": project.actual_revenue,
            },
        },
        [("business.updated", {"action": "project_updated", "id": project.id})],
    )


# --- P1 Domain Tools: Dev Coding Agents, Costs, CRM, Web Clipper, K12 Mistake ---

_VALID_COST_CATEGORIES = {
    "software_sub",
    "llm_api",
    "infra",
    "business_cost",
    "business_revenue",
    "other",
}
_VALID_AGENT_PROVIDERS = {"antigravity", "codex", "codebuddy", "opencode"}
_VALID_ERROR_REASONS = {"concept", "careless", "calculation", "reading", "method"}


def _tool_list_dev_agent_sessions(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    limit = max(1, min(int(args.get("limit") or 15), 40))
    sessions = db.scalars(
        select(AgentSession).order_by(AgentSession.updated_at.desc()).limit(limit)
    ).all()
    providers = [
        {"provider": p.provider, "available": p.available, "version": p.version}
        for p in detect_providers()
    ]
    return {
        "ok": True,
        "providers": providers,
        "sessions": [
            {
                "id": s.id,
                "provider": s.provider,
                "title": s.title,
                "workspace_path": s.workspace_path,
                "status": s.status,
                "updated_at": s.updated_at,
            }
            for s in sessions
        ],
    }, []


async def _tool_dispatch_dev_agent_task(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    prompt = str(args.get("prompt") or "").strip()
    if not prompt:
        return {"ok": False, "error": "prompt 任务说明不能为空"}, []
    assert_no_secrets(prompt)

    session_id = str(args.get("session_id") or "").strip()
    session: AgentSession | None = db.get(AgentSession, session_id) if session_id else None
    if session is None:
        provider = str(args.get("provider") or "codex").strip().lower()
        if provider not in _VALID_AGENT_PROVIDERS:
            provider = "codex"
        workspace_path = str(args.get("workspace_path") or "").strip()
        if not workspace_path:
            return {
                "ok": False,
                "error": "未指定 session_id 时，必须提供 workspace_path（本地代码目录路径）",
            }, []
        title = str(args.get("title") or prompt[:40]).strip()
        assert_no_secrets(title, workspace_path)
        now = utc_now_iso()
        session = AgentSession(
            id=new_ulid("agt"),
            provider=provider,
            workspace_path=workspace_path,
            title=title[:120],
            status="idle",
            created_at=now,
            updated_at=now,
        )
        db.add(session)
        db.commit()
        db.refresh(session)

    updated = await agent_hub.submit_prompt(
        db,
        session,
        prompt=prompt,
        require_approval=bool(args.get("require_approval", False)),
        dry_run=bool(args.get("dry_run", False)),
    )
    return (
        {
            "ok": True,
            "session": {
                "id": updated.id,
                "provider": updated.provider,
                "title": updated.title,
                "workspace_path": updated.workspace_path,
                "status": updated.status,
            },
        },
        [("agent.updated", {"action": "dispatched", "session_id": updated.id})],
    )


def _tool_query_costs(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    category = str(args.get("category") or "all").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 60))
    stmt = select(CostLedger).order_by(CostLedger.occurred_at.desc(), CostLedger.id.desc())
    if category and category != "all":
        stmt = stmt.where(CostLedger.category == category)
    rows = list(db.scalars(stmt.limit(limit)).all())
    total_out = round(sum(r.amount for r in rows if r.direction == "out"), 2)
    total_in = round(sum(r.amount for r in rows if r.direction == "in"), 2)
    return {
        "ok": True,
        "count": len(rows),
        "total_out_raw": total_out,
        "total_in_raw": total_in,
        "entries": [
            {
                "id": r.id,
                "title": r.title,
                "category": r.category,
                "direction": r.direction,
                "amount": r.amount,
                "currency": r.currency,
                "occurred_at": r.occurred_at,
                "note": r.note,
            }
            for r in rows
        ],
    }, []


def _tool_add_cost_entry(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    title = str(args.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "title 不能为空"}, []
    try:
        amount = float(args.get("amount"))
    except (TypeError, ValueError):
        return {"ok": False, "error": "amount 必须是有效数字"}, []
    if amount <= 0:
        return {"ok": False, "error": "amount 必须大于 0"}, []
    category = str(args.get("category") or "other").strip().lower()
    if category not in _VALID_COST_CATEGORIES:
        category = "other"
    direction = str(args.get("direction") or "out").strip().lower()
    if category == "business_revenue":
        direction = "in"
    elif direction not in {"out", "in"}:
        direction = "out"
    currency = str(args.get("currency") or "CNY").strip().upper()[:16]
    note = str(args.get("note") or "").strip() or None
    assert_no_secrets(title, note)

    now = utc_now_iso()
    occurred_at = str(args.get("occurred_at") or "").strip() or now[:10]
    entry = CostLedger(
        id=new_ulid("cst"),
        category=category,
        title=title[:200],
        amount=round(amount, 2),
        direction=direction,
        currency=currency,
        occurred_at=occurred_at,
        note=note,
        created_at=now,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return (
        {
            "ok": True,
            "entry": {
                "id": entry.id,
                "title": entry.title,
                "amount": entry.amount,
                "currency": entry.currency,
                "direction": entry.direction,
                "category": entry.category,
                "occurred_at": entry.occurred_at,
            },
        },
        [("costs.updated", {"action": "created", "id": entry.id})],
    )


def _tool_list_business_contacts(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    keyword = str(args.get("keyword") or "").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 50))
    rows = list(db.scalars(select(BizContact).order_by(BizContact.updated_at.desc())).all())
    if keyword:
        rows = [
            c
            for c in rows
            if keyword in c.name.lower()
            or keyword in (c.role_or_company or "").lower()
            or keyword in (c.notes_summary or "").lower()
        ]
    rows = rows[:limit]
    return {
        "ok": True,
        "count": len(rows),
        "contacts": [
            {
                "id": c.id,
                "name": c.name,
                "role_or_company": c.role_or_company,
                "contact_channel": c.contact_channel,
                "next_followup_at": c.next_followup_at,
                "notes_summary": (c.notes_summary or "")[:200] or None,
            }
            for c in rows
        ],
    }, []


def _tool_add_business_contact(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    name = str(args.get("name") or "").strip()
    if not name:
        return {"ok": False, "error": "联系人姓名 name 不能为空"}, []
    role_or_company = str(args.get("role_or_company") or "").strip() or None
    contact_channel = str(args.get("contact_channel") or "").strip() or None
    next_followup_at = str(args.get("next_followup_at") or "").strip() or None
    notes_summary = str(args.get("notes_summary") or "").strip() or None
    assert_no_secrets(name, role_or_company, contact_channel, notes_summary)

    now = utc_now_iso()
    contact = BizContact(
        id=new_ulid("ctc"),
        name=name[:128],
        role_or_company=role_or_company,
        contact_channel=contact_channel,
        linked_project_ids="[]",
        next_followup_at=next_followup_at,
        notes_summary=notes_summary,
        created_at=now,
        updated_at=now,
    )
    db.add(contact)
    db.commit()
    db.refresh(contact)
    return (
        {
            "ok": True,
            "contact": {
                "id": contact.id,
                "name": contact.name,
                "role_or_company": contact.role_or_company,
                "next_followup_at": contact.next_followup_at,
            },
        },
        [("business.updated", {"action": "contact_created", "id": contact.id})],
    )


async def _tool_clip_url_to_obsidian(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    url = str(args.get("url") or "").strip()
    if not url:
        return {"ok": False, "error": "url 不能为空"}, []
    title_override = str(args.get("title") or "").strip() or None
    raw_tags = args.get("tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()][:8]
        if isinstance(raw_tags, list)
        else []
    )
    from app.api.clipper import clip_url_to_obsidian

    clipped = await clip_url_to_obsidian(
        db,
        url=url,
        title_override=title_override,
        extra_tags=tags,
    )
    return (
        {
            "ok": True,
            "doc_id": clipped.doc_id,
            "rel_path": clipped.rel_path,
            "title": clipped.title,
            "summary": clipped.summary,
            "tags": clipped.tags,
        },
        [],
    )


def _tool_add_study_mistake(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    question_text = str(args.get("question_text") or "").strip()
    if not question_text:
        return {"ok": False, "error": "question_text 题目内容不能为空"}, []
    subject = str(args.get("subject") or "数学").strip()[:64]
    knowledge_point = str(args.get("knowledge_point") or "综合考点").strip()[:128]
    error_reason = str(args.get("error_reason") or "concept").strip().lower()
    if error_reason not in _VALID_ERROR_REASONS:
        error_reason = "concept"
    student_answer = str(args.get("student_answer") or "").strip() or None
    correct_answer = str(args.get("correct_answer") or "").strip() or None
    analysis = str(args.get("analysis") or "").strip() or None
    assert_no_secrets(question_text, student_answer, correct_answer, analysis)

    profile = get_active_study_profile(db)
    now = utc_now_iso()
    next_rev = _next_review_iso(0)
    mk = StudyMistake(
        id=new_ulid("smk"),
        profile_id=profile.id,
        subject=subject,
        knowledge_point=knowledge_point,
        error_reason=error_reason,
        question_text=question_text[:4000],
        student_answer=student_answer,
        correct_answer=correct_answer,
        analysis=analysis,
        mastery_status="unmastered",
        review_count=0,
        next_review_at=next_rev,
        created_at=now,
        updated_at=now,
    )
    db.add(mk)
    db.commit()
    db.refresh(mk)
    return (
        {
            "ok": True,
            "mistake": {
                "id": mk.id,
                "subject": mk.subject,
                "knowledge_point": mk.knowledge_point,
                "next_review_at": mk.next_review_at,
            },
        },
        [("study.updated", {"action": "mistake_created", "id": mk.id})],
    )


async def _tool_web_search(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    query = str(args.get("query") or "").strip()
    if not query:
        return {"ok": False, "error": "query 不能为空"}, []
    max_results_raw = args.get("max_results")
    max_results = int(max_results_raw) if max_results_raw is not None else None
    freshness = str(args.get("freshness") or "").strip() or None
    provider = str(args.get("provider") or "").strip() or None
    res = await run_web_search_core(
        db,
        query,
        max_results=max_results,
        freshness=freshness,
        provider_override=provider,
    )
    return res, []


async def _tool_read_web_pages(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    raw_urls = args.get("urls")
    urls: list[str] = []
    if isinstance(raw_urls, list):
        urls = [str(u).strip() for u in raw_urls if str(u).strip()]
    elif isinstance(raw_urls, str) and raw_urls.strip():
        urls = [raw_urls.strip()]
    elif args.get("url"):
        urls = [str(args["url"]).strip()]
    if not urls:
        return {"ok": False, "error": "请提供至少一个有效的 http/https URL"}, []

    cfg = load_web_search_config(db)
    max_chars_raw = args.get("max_chars_per_page")
    max_chars = (
        int(max_chars_raw)
        if max_chars_raw is not None
        else int(cfg.get("max_page_chars") or 10000)
    )
    res = await read_web_pages_core(
        urls,
        timeout_s=float(cfg.get("fetch_timeout_s") or 15.0),
        max_chars_per_page=max_chars,
    )
    return res, []


def _tool_list_skills(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    ensure_builtin_skills(db)
    query = str(args.get("query") or "").strip().lower()
    category = str(args.get("category") or "").strip().lower()
    enabled_only = bool(args.get("enabled_only"))

    stmt = select(PersonalSkill).order_by(
        PersonalSkill.is_builtin.desc(), PersonalSkill.updated_at.desc()
    )
    if enabled_only:
        stmt = stmt.where(PersonalSkill.enabled == 1)
    if category:
        stmt = stmt.where(PersonalSkill.category == category)
    rows = db.scalars(stmt).all()

    items: list[dict[str, Any]] = []
    tokens = [tok for tok in query.split() if tok] if query else []
    for row in rows:
        data = skill_to_dict(row)
        if tokens:
            haystack = " ".join(
                [
                    data["name"],
                    data["slug"],
                    data.get("description") or "",
                    data["category"],
                    data["prompt_template"],
                ]
            ).lower()
            if not all(tok in haystack for tok in tokens):
                continue
        items.append(data)
    return {"ok": True, "count": len(items), "skills": items[:30]}, []


def _tool_upsert_skill(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    ensure_builtin_skills(db)
    name = str(args.get("name") or "").strip()
    prompt_template = str(args.get("prompt_template") or "").strip()
    if not name or not prompt_template:
        return {"ok": False, "error": "name 和 prompt_template 均为必填项"}, []

    description = str(args.get("description") or "").strip() or None
    category = str(args.get("category") or "general").strip().lower()[:32] or "general"
    raw_slug = str(args.get("slug") or "").strip()
    raw_tools = args.get("recommended_tools")
    recommended_tools = (
        [str(t).strip() for t in raw_tools if str(t).strip()][:8]
        if isinstance(raw_tools, list)
        else []
    )
    enabled = bool(args.get("enabled", True))
    assert_no_secrets(name, description or "", prompt_template)

    skill_id = str(args.get("skill_id") or "").strip()
    existing: PersonalSkill | None = None
    if skill_id:
        existing = db.get(PersonalSkill, skill_id)
    slug = slugify_skill_name(raw_slug or name)
    if existing is None:
        existing = db.scalar(select(PersonalSkill).where(PersonalSkill.slug == slug))

    now = utc_now_iso()
    if existing is not None:
        existing.name = name[:128]
        existing.description = description
        existing.category = category
        existing.prompt_template = prompt_template
        if recommended_tools:
            existing.recommended_tools_json = json.dumps(recommended_tools, ensure_ascii=False)
        existing.enabled = 1 if enabled else 0
        existing.updated_at = now
        db.commit()
        db.refresh(existing)
        return (
            {"ok": True, "action": "updated", "skill": skill_to_dict(existing)},
            [("skills.updated", {"action": "updated", "id": existing.id})],
        )

    skill = PersonalSkill(
        id=new_ulid("skl"),
        slug=slug,
        name=name[:128],
        description=description,
        category=category,
        prompt_template=prompt_template,
        recommended_tools_json=json.dumps(recommended_tools, ensure_ascii=False),
        is_builtin=0,
        enabled=1 if enabled else 0,
        created_at=now,
        updated_at=now,
    )
    db.add(skill)
    db.commit()
    db.refresh(skill)
    return (
        {"ok": True, "action": "created", "skill": skill_to_dict(skill)},
        [("skills.updated", {"action": "created", "id": skill.id})],
    )


def _tool_list_mcp_servers(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    query = str(args.get("query") or "").strip().lower()
    enabled_only = bool(args.get("enabled_only"))
    stmt = select(McpServer).order_by(McpServer.created_at.desc())
    if enabled_only:
        stmt = stmt.where(McpServer.enabled == 1)
    rows = db.scalars(stmt).all()

    tokens = [tok for tok in query.split() if tok] if query else []
    servers: list[dict[str, Any]] = []
    for srv in rows:
        try:
            raw_tools = json.loads(srv.cached_tools_json or "[]")
        except json.JSONDecodeError:
            raw_tools = []
        tools = [
            {
                "name": str(t["name"]),
                "namespaced_name": namespaced_mcp_tool_name(srv.slug, str(t["name"])),
                "description": str(t.get("description") or ""),
                "mode": "read" if srv.tool_mode == "read" else "write",
            }
            for t in raw_tools
            if isinstance(t, dict) and t.get("name")
        ]
        if tokens:
            haystack = " ".join(
                [
                    srv.name,
                    srv.slug,
                    srv.transport,
                    srv.url or "",
                    srv.command or "",
                    " ".join(f"{t['name']} {t['description']}" for t in tools),
                ]
            ).lower()
            if not all(tok in haystack for tok in tokens):
                continue
        servers.append(
            {
                "id": srv.id,
                "name": srv.name,
                "slug": srv.slug,
                "transport": srv.transport,
                "enabled": bool(srv.enabled),
                "tool_mode": "read" if srv.tool_mode == "read" else "write",
                "last_status": srv.last_status,
                "tool_count": len(tools),
                "tools": tools,
            }
        )
    return {"ok": True, "count": len(servers), "servers": servers}, []


def _tool_list_routines(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    from app.core.routine_engine import routine_to_dict

    enabled_only = bool(args.get("enabled_only"))
    stmt = select(AgentRoutine).order_by(AgentRoutine.id.desc())
    if enabled_only:
        stmt = stmt.where(AgentRoutine.enabled == 1)
    rows = db.scalars(stmt).all()
    items = [routine_to_dict(r) for r in rows]
    return {"ok": True, "count": len(items), "routines": items}, []


def _tool_create_routine(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    from app.core.routine_engine import (
        detect_local_timezone,
        routine_to_dict,
        sanitize_channels,
        sanitize_obsidian_subdir,
        validate_cron_and_next_run,
    )
    from app.core.scheduler import daemon_scheduler

    name = str(args.get("name") or "").strip()
    prompt = str(args.get("prompt") or "").strip()
    cron_expr = " ".join(str(args.get("cron_expr") or "").strip().split())
    if not name or not prompt or not cron_expr:
        return {"ok": False, "error": "name、prompt 和 cron_expr 均为必填项"}, []

    tz_input = str(args.get("timezone") or "").strip() or detect_local_timezone()
    try:
        resolved_tz, next_run_iso = validate_cron_and_next_run(cron_expr, tz_input)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}, []

    raw_channels = args.get("channels") if isinstance(args.get("channels"), list) else ["desktop"]
    channels = sanitize_channels(raw_channels)
    enabled = bool(args.get("enabled", True))
    now = utc_now_iso()
    routine = AgentRoutine(
        id=new_ulid("rtn"),
        name=name[:160],
        description=str(args.get("description") or "").strip() or None,
        prompt=prompt,
        cron_expr=cron_expr,
        timezone=resolved_tz,
        enabled=1 if enabled else 0,
        allow_write_tools=0,
        allowed_write_tools_json="[]",
        channels_json=json.dumps(channels, ensure_ascii=False),
        obsidian_subdir=sanitize_obsidian_subdir(str(args.get("obsidian_subdir") or "")),
        max_steps=5,
        next_run_at=next_run_iso if enabled else None,
        created_at=now,
        updated_at=now,
    )
    db.add(routine)
    db.commit()
    db.refresh(routine)
    daemon_scheduler.upsert_routine_job(routine)
    return (
        {"ok": True, "routine": routine_to_dict(routine)},
        [("routines.updated", {"action": "created", "id": routine.id})],
    )


def _tool_toggle_routine(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    from app.core.routine_engine import routine_to_dict, validate_cron_and_next_run
    from app.core.scheduler import daemon_scheduler

    routine_id = str(args.get("routine_id") or "").strip()
    if not routine_id:
        return {"ok": False, "error": "routine_id 不能为空"}, []
    routine = db.get(AgentRoutine, routine_id)
    if routine is None:
        return {"ok": False, "error": f"未找到定时自动化任务: {routine_id}"}, []
    enabled = bool(args.get("enabled", not bool(routine.enabled)))
    routine.enabled = 1 if enabled else 0
    if enabled:
        try:
            _, next_iso = validate_cron_and_next_run(routine.cron_expr, routine.timezone)
            routine.next_run_at = next_iso
        except ValueError:
            pass
    else:
        routine.next_run_at = None
    routine.updated_at = utc_now_iso()
    db.commit()
    db.refresh(routine)
    daemon_scheduler.upsert_routine_job(routine)
    return (
        {"ok": True, "routine": routine_to_dict(routine)},
        [("routines.updated", {"action": "updated", "id": routine.id})],
    )


async def _tool_run_routine_now(db: Session, args: dict[str, Any]) -> ToolResultTuple:
    from app.core.routine_engine import execute_routine

    routine_id = str(args.get("routine_id") or "").strip()
    if not routine_id:
        return {"ok": False, "error": "routine_id 不能为空"}, []
    dry_run = bool(args.get("dry_run", True))
    res = await execute_routine(
        routine_id,
        trigger_source="dry_run" if dry_run else "manual",
        dry_run=dry_run,
    )
    return res, []


# --- Registry ---

PERSONAL_AGENT_TOOLS: list[AgentToolSpec] = [
    AgentToolSpec(
        name="get_today_brief",
        label="查看今日概览",
        description="Get today's summary: active todos, active reminders, and pending inbox items.",
        mode="read",
        parameters={"type": "object", "properties": {}, "required": []},
        handler=_tool_get_today_brief,
    ),
    AgentToolSpec(
        name="list_todos",
        label="查询待办",
        description=(
            "List personal todos filtered by status (active/todo/doing/done/all) "
            "and optional priority (0=highest..3=low)."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "status": {
                    "type": "string",
                    "enum": ["active", "todo", "doing", "done", "all"],
                    "description": "Filter by status, default active (todo + doing).",
                },
                "priority": {
                    "type": "integer",
                    "description": "Optional priority filter: 0 (P0), 1 (P1), 2 (P2), 3 (P3).",
                },
                "limit": {"type": "integer", "description": "Max items to return (default 20)."},
            },
            "required": [],
        },
        handler=_tool_list_todos,
    ),
    AgentToolSpec(
        name="list_reminders",
        label="查询提醒",
        description="List personal reminders filtered by status (active/fired/dismissed/all).",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "status": {"type": "string", "description": "Default 'active', or 'all'."},
                "limit": {"type": "integer", "description": "Max items (default 20)."},
            },
            "required": [],
        },
        handler=_tool_list_reminders,
    ),
    AgentToolSpec(
        name="list_inbox",
        label="查询收件箱",
        description="List captured inbox items (default status='pending').",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "status": {"type": "string", "description": "pending / processed / all."},
                "limit": {"type": "integer", "description": "Max items (default 15)."},
            },
            "required": [],
        },
        handler=_tool_list_inbox,
    ),
    AgentToolSpec(
        name="search_obsidian",
        label="搜索 Obsidian 笔记",
        description=(
            "Search the user's Obsidian knowledge base notes by keyword "
            "(or list recent notes if query is empty)."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search keywords."},
                "limit": {"type": "integer", "description": "Max results (default 8)."},
            },
            "required": [],
        },
        handler=_tool_search_obsidian,
    ),
    AgentToolSpec(
        name="read_obsidian_note",
        label="读取 Obsidian 笔记",
        description=(
            "Read the full markdown content of a specific Obsidian note "
            "by doc_id or rel_path."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "doc_id": {"type": "string", "description": "Document ID from search_obsidian."},
                "rel_path": {"type": "string", "description": "Relative path inside the vault."},
            },
            "required": [],
        },
        handler=_tool_read_obsidian_note,
    ),
    AgentToolSpec(
        name="query_investing",
        label="查询投研自选与快讯",
        description="Query the user's investing watchlist assets and recent catalyst news events.",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "keyword": {
                    "type": "string",
                    "description": "Optional symbol/name/topic keyword filter.",
                },
            },
            "required": [],
        },
        handler=_tool_query_investing,
    ),
    AgentToolSpec(
        name="query_study_mistakes",
        label="查询 K12 错题本",
        description="Query K12 study mistakes by subject and mastery_status.",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "subject": {"type": "string", "description": "e.g. 数学, 语文, 英语."},
                "mastery_status": {
                    "type": "string",
                    "description": "unmastered / mastered / all (default unmastered).",
                },
                "limit": {"type": "integer", "description": "Max items (default 10)."},
            },
            "required": [],
        },
        handler=_tool_query_study_mistakes,
    ),
    AgentToolSpec(
        name="create_todo",
        label="创建待办",
        description=(
            "Create a new personal todo item. "
            "(Write action; may require user confirmation.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Concise todo title."},
                "description": {"type": "string", "description": "Optional details."},
                "priority": {
                    "type": "integer",
                    "description": "Priority 0 (urgent/P0) to 3 (low/P3), default 2.",
                },
                "due_at": {
                    "type": "string",
                    "description": "Optional ISO datetime/date (e.g. 2026-12-22T09:00:00).",
                },
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional list of tags.",
                },
            },
            "required": ["title"],
        },
        handler=_tool_create_todo,
    ),
    AgentToolSpec(
        name="complete_todo",
        label="完成待办",
        description="Mark an existing todo as done by its todo_id. (Write action.)",
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "todo_id": {"type": "string", "description": "Todo ID from list_todos."},
            },
            "required": ["todo_id"],
        },
        handler=_tool_complete_todo,
    ),
    AgentToolSpec(
        name="create_reminder",
        label="创建提醒",
        description="Create a new personal reminder. (Write action.)",
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Reminder title."},
                "body": {"type": "string", "description": "Optional reminder details."},
                "trigger_at": {
                    "type": "string",
                    "description": "ISO datetime string to fire (e.g. 2026-12-22T09:00:00).",
                },
                "severity": {
                    "type": "string",
                    "enum": ["low", "normal", "high", "urgent"],
                    "description": "Severity level, default normal.",
                },
            },
            "required": ["title"],
        },
        handler=_tool_create_reminder,
    ),
    AgentToolSpec(
        name="capture_inbox",
        label="收入收件箱",
        description="Capture a quick note, link, or idea into the user's Inbox. (Write action.)",
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "raw_content": {"type": "string", "description": "Content to capture."},
                "content_type": {
                    "type": "string",
                    "description": "text or url (default text).",
                },
            },
            "required": ["raw_content"],
        },
        handler=_tool_capture_inbox,
    ),
    AgentToolSpec(
        name="create_obsidian_note",
        label="写入 Obsidian 笔记",
        description=(
            "Create a structured Markdown note inside the user's Obsidian Vault. "
            "(Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Note title."},
                "body": {"type": "string", "description": "Markdown content."},
                "subdir": {
                    "type": "string",
                    "description": "Subdirectory under Hyperman/ (default Agent).",
                },
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional note tags.",
                },
            },
            "required": ["title", "body"],
        },
        handler=_tool_create_obsidian_note,
    ),
    AgentToolSpec(
        name="search_memory",
        label="检索长期记忆",
        description=(
            "Search the user's long-term personal memories "
            "(profile, preference, rule, fact) by keyword or category."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Optional search keywords."},
                "category": {
                    "type": "string",
                    "enum": ["profile", "preference", "rule", "fact"],
                    "description": "Optional category filter.",
                },
                "limit": {"type": "integer", "description": "Max items (default 10)."},
            },
            "required": [],
        },
        handler=_tool_search_memory,
    ),
    AgentToolSpec(
        name="save_memory",
        label="保存长期记忆",
        description=(
            "Save a stable personal profile, preference, rule, or long-term fact "
            "into long-term memory. Never store passwords or API keys. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "Concise memory statement."},
                "category": {
                    "type": "string",
                    "enum": ["profile", "preference", "rule", "fact"],
                    "description": "Memory category (default fact).",
                },
                "importance": {
                    "type": "integer",
                    "description": "Importance 1..5 (4-5 auto-injected into prompt; default 3).",
                },
                "pinned": {
                    "type": "boolean",
                    "description": "Pin as core memory always injected into chat.",
                },
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional tags.",
                },
            },
            "required": ["content"],
        },
        handler=_tool_save_memory,
    ),
    AgentToolSpec(
        name="forget_memory",
        label="删除长期记忆",
        description=(
            "Delete an outdated or incorrect long-term memory by memory_id. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "memory_id": {"type": "string", "description": "Memory ID from search_memory."},
            },
            "required": ["memory_id"],
        },
        handler=_tool_forget_memory,
    ),
    AgentToolSpec(
        name="search_episodes",
        label="检索中期情景记忆",
        description=(
            "Search medium-term episodic summaries of past conversations, "
            "recent decisions, and open items by keyword."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Optional search keywords."},
                "limit": {"type": "integer", "description": "Max items (default 8)."},
            },
            "required": [],
        },
        handler=_tool_search_episodes,
    ),
    AgentToolSpec(
        name="list_business_projects",
        label="查询商业项目",
        description=(
            "List business / side-project opportunities filtered by optional stage "
            "(idea/research/validating/active/paused/archived/all)."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "stage": {"type": "string", "description": "Optional stage filter (default all)."},
                "limit": {"type": "integer", "description": "Max items (default 20)."},
            },
            "required": [],
        },
        handler=_tool_list_business_projects,
    ),
    AgentToolSpec(
        name="list_software_catalog",
        label="查询常用软件",
        description=(
            "List commonly used software and subscriptions filtered by optional category "
            "(dev/ai/productivity/finance/ops) or keyword."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "category": {"type": "string", "description": "Optional category filter."},
                "keyword": {"type": "string", "description": "Optional keyword filter."},
                "limit": {"type": "integer", "description": "Max items (default 25)."},
            },
            "required": [],
        },
        handler=_tool_list_software_catalog,
    ),
    AgentToolSpec(
        name="add_invest_asset",
        label="添加投研持仓/观察池",
        description=(
            "Add or update a stock/ETF/fund/gold/crypto asset in Investing Assistant "
            "(holding = 持仓, watchlist = 观察池, sector_track = 赛道跟踪). (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "market": {
                    "type": "string",
                    "enum": [
                        "CN_A",
                        "ETF",
                        "FUND",
                        "INDEX",
                        "SECTOR",
                        "HK",
                        "US",
                        "GOLD",
                        "FUTURES",
                        "CRYPTO",
                    ],
                    "description": "Market type, default CN_A.",
                },
                "symbol": {
                    "type": "string",
                    "description": "Ticker symbol, e.g. 600519, NVDA, 00700, 510300.",
                },
                "name": {"type": "string", "description": "Asset name, e.g. 贵州茅台, 英伟达."},
                "group_type": {
                    "type": "string",
                    "enum": ["holding", "watchlist", "sector_track"],
                    "description": "holding(持仓), watchlist(观察池), or sector_track(赛道跟踪).",
                },
                "sector_tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional sector tags.",
                },
                "core_thesis": {
                    "type": "string",
                    "description": "Core investment thesis / rationale.",
                },
            },
            "required": ["symbol", "name"],
        },
        handler=_tool_add_invest_asset,
    ),
    AgentToolSpec(
        name="create_invest_plan",
        label="创建投研交易计划",
        description=(
            "Create a structured buy/add/reduce/sell/observe trading plan for an existing "
            "investing asset (by asset_id or symbol). (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "asset_id": {"type": "string", "description": "Asset ID (optional if symbol set)."},
                "symbol": {"type": "string", "description": "Asset symbol, e.g. 600519 or NVDA."},
                "direction": {
                    "type": "string",
                    "enum": ["buy", "add", "reduce", "sell", "observe"],
                    "description": "Plan direction, default observe.",
                },
                "entry_logic": {"type": "string", "description": "Core logic for this plan."},
                "catalyst": {"type": "string", "description": "Expected catalyst."},
                "stop_loss_rule": {"type": "string", "description": "Stop-loss discipline."},
                "target_rule": {"type": "string", "description": "Target price / take-profit."},
                "review_due_at": {"type": "string", "description": "Optional ISO review date."},
            },
            "required": ["entry_logic"],
        },
        handler=_tool_create_invest_plan,
    ),
    AgentToolSpec(
        name="create_invest_flash",
        label="记录投研快讯",
        description=(
            "Record an investing news flash / catalyst intel entry into Investing Assistant "
            "with sentiment and impact analysis. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Flash headline."},
                "content": {"type": "string", "description": "Flash content / summary."},
                "sentiment": {
                    "type": "string",
                    "enum": ["bullish", "bearish", "neutral"],
                    "description": "Sentiment tag, default neutral.",
                },
                "ai_impact_analysis": {
                    "type": "string",
                    "description": "Brief impact / transmission chain analysis.",
                },
                "symbols": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional related asset symbols.",
                },
            },
            "required": ["title", "content"],
        },
        handler=_tool_create_invest_flash,
    ),
    AgentToolSpec(
        name="generate_daily_brief",
        label="生成今日快报",
        description=(
            "Generate or refresh today's Hyperman Morning Brief / Daily Flash combining "
            "todos, reminders, inbox, investing catalysts and business updates. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "date": {
                    "type": "string",
                    "description": "Optional YYYY-MM-DD date (defaults to today).",
                },
            },
            "required": [],
        },
        handler=_tool_generate_daily_brief,
    ),
    AgentToolSpec(
        name="add_software_item",
        label="添加常用软件",
        description=(
            "Add a commonly used software or subscription to the Software Catalog "
            "(auto-creates a 7-day renewal reminder if next_renewal_at is given). (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Software name, e.g. Cursor, Raycast."},
                "category": {
                    "type": "string",
                    "enum": ["dev", "ai", "productivity", "finance", "ops"],
                    "description": "Category, default dev.",
                },
                "platforms": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Platforms list, e.g. ['mac', 'ios', 'web'].",
                },
                "status": {
                    "type": "string",
                    "enum": ["active", "backup", "deprecated"],
                    "description": "Status, default active.",
                },
                "official_url": {"type": "string", "description": "Official website URL."},
                "billing_cycle": {
                    "type": "string",
                    "enum": ["free", "monthly", "yearly", "one_time"],
                    "description": "Billing cycle, default free.",
                },
                "price_amount": {"type": "number", "description": "Price amount, default 0."},
                "price_currency": {"type": "string", "description": "CNY / USD, default CNY."},
                "next_renewal_at": {
                    "type": "string",
                    "description": "Optional renewal date YYYY-MM-DD.",
                },
            },
            "required": ["name"],
        },
        handler=_tool_add_software_item,
    ),
    AgentToolSpec(
        name="create_business_project",
        label="新建商业项目",
        description=(
            "Create a new business / side-project opportunity in the Business module. "
            "(Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Project title."},
                "stage": {
                    "type": "string",
                    "enum": ["idea", "research", "validating", "active", "paused", "archived"],
                    "description": "Current stage, default idea.",
                },
                "pain_point": {"type": "string", "description": "Target pain point."},
                "monetization_model": {"type": "string", "description": "Revenue / pricing model."},
                "estimated_cost": {"type": "number", "description": "Estimated cost."},
                "actual_revenue": {"type": "number", "description": "Actual revenue."},
                "next_action": {"type": "string", "description": "Immediate next action."},
                "local_repo_path": {"type": "string", "description": "Optional local repo path."},
            },
            "required": ["title"],
        },
        handler=_tool_create_business_project,
    ),
    AgentToolSpec(
        name="update_business_project",
        label="更新商业项目",
        description=(
            "Update an existing business project's stage, next_action, pain_point, "
            "monetization_model, cost or revenue by project_id. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "project_id": {
                    "type": "string",
                    "description": "Project ID from list_business_projects.",
                },
                "title": {"type": "string", "description": "Updated title."},
                "stage": {
                    "type": "string",
                    "enum": ["idea", "research", "validating", "active", "paused", "archived"],
                },
                "pain_point": {"type": "string"},
                "monetization_model": {"type": "string"},
                "next_action": {"type": "string"},
                "estimated_cost": {"type": "number"},
                "actual_revenue": {"type": "number"},
            },
            "required": ["project_id"],
        },
        handler=_tool_update_business_project,
    ),
    AgentToolSpec(
        name="list_dev_agent_sessions",
        label="查询本地编码 Agent",
        description=(
            "List local Dev Coding Agent providers (antigravity/codex/codebuddy/opencode) "
            "and existing workspace sessions."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "description": "Max sessions (default 15)."},
            },
            "required": [],
        },
        handler=_tool_list_dev_agent_sessions,
    ),
    AgentToolSpec(
        name="dispatch_dev_agent_task",
        label="派发本地编码 Agent 任务",
        description=(
            "Dispatch a coding task to a local Dev Agent (antigravity/codex/codebuddy/opencode) "
            "in a specified session_id or workspace_path. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "prompt": {"type": "string", "description": "Clear engineering task prompt."},
                "session_id": {"type": "string", "description": "Optional existing session ID."},
                "provider": {
                    "type": "string",
                    "enum": ["antigravity", "codex", "codebuddy", "opencode"],
                    "description": "Provider if creating a new session (default codex).",
                },
                "workspace_path": {
                    "type": "string",
                    "description": "Local repo path (required when session_id is omitted).",
                },
                "title": {"type": "string", "description": "Optional session title."},
                "dry_run": {"type": "boolean", "description": "Preview without executing CLI."},
            },
            "required": ["prompt"],
        },
        handler=_tool_dispatch_dev_agent_task,
    ),
    AgentToolSpec(
        name="query_costs",
        label="查询成本账本",
        description="Query recent personal/business cost & revenue ledger entries.",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "category": {
                    "type": "string",
                    "description": (
                        "software_sub/llm_api/infra/business_cost/business_revenue/other/all."
                    ),
                },
                "limit": {"type": "integer", "description": "Max items (default 20)."},
            },
            "required": [],
        },
        handler=_tool_query_costs,
    ),
    AgentToolSpec(
        name="add_cost_entry",
        label="记一笔收支账目",
        description="Record an expense or revenue entry in the Cost Ledger. (Write action.)",
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Item description."},
                "amount": {"type": "number", "description": "Positive numeric amount."},
                "category": {
                    "type": "string",
                    "enum": [
                        "software_sub",
                        "llm_api",
                        "infra",
                        "business_cost",
                        "business_revenue",
                        "other",
                    ],
                },
                "direction": {"type": "string", "enum": ["out", "in"]},
                "currency": {"type": "string", "description": "CNY / USD / HKD, default CNY."},
                "occurred_at": {"type": "string", "description": "YYYY-MM-DD, defaults to today."},
                "note": {"type": "string", "description": "Optional note."},
            },
            "required": ["title", "amount"],
        },
        handler=_tool_add_cost_entry,
    ),
    AgentToolSpec(
        name="list_business_contacts",
        label="查询商业联系人",
        description="List CRM business contacts filtered by optional keyword.",
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "description": "Optional name/company filter."},
                "limit": {"type": "integer", "description": "Max items (default 20)."},
            },
            "required": [],
        },
        handler=_tool_list_business_contacts,
    ),
    AgentToolSpec(
        name="add_business_contact",
        label="添加商业联系人",
        description="Add a new CRM business contact / partner. (Write action.)",
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Contact name."},
                "role_or_company": {"type": "string", "description": "Role or company."},
                "contact_channel": {"type": "string", "description": "WeChat/Email/Phone."},
                "next_followup_at": {
                    "type": "string",
                    "description": "Optional ISO followup date.",
                },
                "notes_summary": {"type": "string", "description": "Summary of context/notes."},
            },
            "required": ["name"],
        },
        handler=_tool_add_business_contact,
    ),
    AgentToolSpec(
        name="clip_url_to_obsidian",
        label="剪藏网页到 Obsidian",
        description=(
            "Fetch a public webpage URL, summarize it with AI, and save it as a Markdown "
            "clipping in Obsidian Vault. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "Public http/https URL."},
                "title": {"type": "string", "description": "Optional custom title."},
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional extra tags.",
                },
            },
            "required": ["url"],
        },
        handler=_tool_clip_url_to_obsidian,
    ),
    AgentToolSpec(
        name="add_study_mistake",
        label="录入 K12 错题",
        description=(
            "Add a K12 mistake to the active child study profile with spaced review schedule. "
            "(Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "subject": {"type": "string", "description": "Subject e.g. 数学, 语文, 英语."},
                "question_text": {"type": "string", "description": "Problem statement."},
                "knowledge_point": {"type": "string", "description": "Key concept / topic."},
                "error_reason": {
                    "type": "string",
                    "enum": ["concept", "careless", "calculation", "reading", "method"],
                },
                "student_answer": {"type": "string"},
                "correct_answer": {"type": "string"},
                "analysis": {"type": "string"},
            },
            "required": ["question_text"],
        },
        handler=_tool_add_study_mistake,
    ),
    AgentToolSpec(
        name="web_search",
        label="联网搜索",
        description=(
            "Search the live public internet for up-to-date news, facts, docs, prices, or events. "
            "Returns numbered sources [1], [2]... for citation. Read-only."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search query keywords."},
                "max_results": {
                    "type": "integer",
                    "description": "Number of results (1-10, default from settings).",
                },
                "freshness": {
                    "type": "string",
                    "enum": ["oneDay", "oneWeek", "oneMonth", "oneYear", "noLimit"],
                    "description": "Optional time range hint (supported by Bocha).",
                },
            },
            "required": ["query"],
        },
        handler=_tool_web_search,
    ),
    AgentToolSpec(
        name="read_web_pages",
        label="深度阅读网页",
        description=(
            "Fetch and extract clean readable Markdown content from 1 to 4 public http/https URLs "
            "with SSRF protection and citation numbers. Read-only."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "urls": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "List of 1-4 public http/https URLs to read in detail.",
                },
                "max_chars_per_page": {
                    "type": "integer",
                    "description": "Optional character cap per page (1200-15000).",
                },
            },
            "required": ["urls"],
        },
        handler=_tool_read_web_pages,
    ),
    AgentToolSpec(
        name="list_routines",
        label="查询定时自动化任务",
        description=(
            "List scheduled Personal Assistant AI routines, cron expressions, "
            "channels, and last run status."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "enabled_only": {
                    "type": "boolean",
                    "description": "Only list enabled routines (default false).",
                },
            },
            "required": [],
        },
        handler=_tool_list_routines,
    ),
    AgentToolSpec(
        name="create_routine",
        label="创建定时自动化任务",
        description=(
            "Create a recurring scheduled Personal Assistant AI routine with a 5-field cron "
            "in local timezone and delivery channels (desktop/wechat/bark/obsidian/brief). "
            "Read-only tools by default for safety. (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Short routine name."},
                "description": {"type": "string", "description": "Optional brief description."},
                "prompt": {
                    "type": "string",
                    "description": "Detailed instruction for the Personal Agent when scheduled.",
                },
                "cron_expr": {
                    "type": "string",
                    "description": (
                        "Standard 5-field cron expression in local time, e.g. '30 8 * * 1-5'."
                    ),
                },
                "timezone": {
                    "type": "string",
                    "description": "Optional IANA timezone (defaults to local machine timezone).",
                },
                "channels": {
                    "type": "array",
                    "items": {
                        "type": "string",
                        "enum": ["desktop", "wechat", "bark", "obsidian", "brief"],
                    },
                    "description": "Delivery channels, e.g. ['desktop', 'wechat'].",
                },
                "obsidian_subdir": {
                    "type": "string",
                    "description": (
                        "Obsidian subfolder when 'obsidian' channel is selected "
                        "(default 'Routines')."
                    ),
                },
                "enabled": {"type": "boolean", "description": "Enable immediately (default true)."},
            },
            "required": ["name", "prompt", "cron_expr"],
        },
        handler=_tool_create_routine,
    ),
    AgentToolSpec(
        name="toggle_routine",
        label="启停定时自动化任务",
        description=(
            "Enable or pause an existing scheduled Personal Assistant routine by routine_id. "
            "(Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "routine_id": {"type": "string", "description": "Routine ID from list_routines."},
                "enabled": {"type": "boolean", "description": "True to enable, false to pause."},
            },
            "required": ["routine_id", "enabled"],
        },
        handler=_tool_toggle_routine,
    ),
    AgentToolSpec(
        name="run_routine_now",
        label="立即试跑/执行自动化任务",
        description=(
            "Trigger an existing scheduled routine immediately (dry_run=true by default to "
            "preview safely without pushing notifications or mutating data). (Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "routine_id": {"type": "string", "description": "Routine ID from list_routines."},
                "dry_run": {
                    "type": "boolean",
                    "description": "True for safe preview (default), false to execute & deliver.",
                },
            },
            "required": ["routine_id"],
        },
        handler=_tool_run_routine_now,
    ),
    AgentToolSpec(
        name="list_skills",
        label="查询本地个人技能",
        description=(
            "Search or list the user's saved local Personal Skills (slash prompt templates). "
            "Use this to inspect existing skills before creating or reusing one."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Optional fuzzy keyword filter across skill name/slug/template.",
                },
                "category": {
                    "type": "string",
                    "description": "Optional category (work/investing/research/dev/study/general).",
                },
                "enabled_only": {
                    "type": "boolean",
                    "description": "Return only enabled skills (default false).",
                },
            },
            "required": [],
        },
        handler=_tool_list_skills,
    ),
    AgentToolSpec(
        name="upsert_skill",
        label="保存或更新本地技能",
        description=(
            "Create a new local Personal Skill (or update an existing skill by slug/skill_id). "
            "Great for summarizing a valuable workflow, prompt framework, or methodology from "
            "the current AI conversation into a reusable /slash skill with {{input}} placeholder. "
            "(Write action.)"
        ),
        mode="write",
        parameters={
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Clear, concise skill name."},
                "slug": {
                    "type": "string",
                    "description": "Optional short slash command slug (e.g. 'stock-review').",
                },
                "description": {
                    "type": "string",
                    "description": "One-sentence summary of what this skill accomplishes.",
                },
                "category": {
                    "type": "string",
                    "enum": ["work", "investing", "research", "dev", "study", "general"],
                    "description": "Skill category.",
                },
                "prompt_template": {
                    "type": "string",
                    "description": (
                        "Reusable prompt instructions distilled from the workflow. "
                        "Include {{input}} where future user input should go."
                    ),
                },
                "recommended_tools": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional list of helpful agent tool names.",
                },
                "enabled": {"type": "boolean", "description": "Whether enabled (default true)."},
                "skill_id": {
                    "type": "string",
                    "description": "Optional existing skill_id to update.",
                },
            },
            "required": ["name", "prompt_template"],
        },
        handler=_tool_upsert_skill,
    ),
    AgentToolSpec(
        name="list_mcp_servers",
        label="查询 MCP 扩展服务",
        description=(
            "Inspect configured external MCP servers, their status (enabled/idle/ok/error), "
            "and discovered MCP tools. Supports optional fuzzy keyword filtering."
        ),
        mode="read",
        parameters={
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Optional fuzzy search across server names and MCP tool names.",
                },
                "enabled_only": {
                    "type": "boolean",
                    "description": "Only include enabled MCP servers (default false).",
                },
            },
            "required": [],
        },
        handler=_tool_list_mcp_servers,
    ),
]

TOOL_BY_NAME: dict[str, AgentToolSpec] = {t.name: t for t in PERSONAL_AGENT_TOOLS}


def get_llm_tool_schemas(disabled_tools: set[str] | None = None) -> list[dict[str, Any]]:
    blocked = disabled_tools or set()
    return [t.to_llm_schema() for t in PERSONAL_AGENT_TOOLS if t.name not in blocked]


def get_public_tool_catalog() -> list[dict[str, Any]]:
    return [t.to_public_info() for t in PERSONAL_AGENT_TOOLS]


def execute_personal_tool(
    db: Session,
    tool_name: str,
    arguments: dict[str, Any],
) -> ToolResultTuple:
    spec = TOOL_BY_NAME.get(tool_name)
    if spec is None:
        return {"ok": False, "error": f"未知工具: {tool_name}"}, []
    try:
        res = spec.handler(db, arguments if isinstance(arguments, dict) else {})
        if inspect.isawaitable(res):
            raise RuntimeError(f"Tool {tool_name} requires async execution")
        return res
    except SensitiveContentError as exc:
        return {"ok": False, "error": f"安全策略拦截: {exc}"}, []
    except Exception as exc:
        logger.warning("Agent tool %s failed: %s", tool_name, exc)
        return {"ok": False, "error": str(exc)[:300]}, []


async def execute_personal_tool_async(
    db: Session,
    tool_name: str,
    arguments: dict[str, Any],
) -> ToolResultTuple:
    spec = TOOL_BY_NAME.get(tool_name)
    if spec is None:
        return {"ok": False, "error": f"未知工具: {tool_name}"}, []
    try:
        res = spec.handler(db, arguments if isinstance(arguments, dict) else {})
        if inspect.isawaitable(res):
            return await res
        return res
    except SensitiveContentError as exc:
        return {"ok": False, "error": f"安全策略拦截: {exc}"}, []
    except Exception as exc:
        logger.warning("Agent tool %s failed: %s", tool_name, exc)
        return {"ok": False, "error": str(exc)[:300]}, []
