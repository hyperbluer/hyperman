"""Unified millisecond search across todos, inbox, and Obsidian FTS5 (for Cmd+K)."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.db.database import get_db
from app.db.models import (
    AgentSession,
    BizContact,
    BizProject,
    InboxItem,
    InvestAsset,
    ObsidianDoc,
    SoftwareCatalog,
    Todo,
)
from app.schemas import SearchResponse, SearchResultItem

router = APIRouter(prefix="/api/v1/search", tags=["search"], dependencies=[Depends(require_auth)])


def _safe_fts_query(raw: str) -> str:
    tokens = [t.strip().replace('"', "") for t in raw.split() if t.strip()]
    if not tokens:
        return ""
    return " AND ".join(f'"{t}"*' for t in tokens)


@router.get("", response_model=SearchResponse)
def unified_search(
    q: str = Query(default="", min_length=0),
    scope: str = Query(default="all"),
    limit: int = Query(default=15, ge=1, le=50),
    db: Session = Depends(get_db),
) -> SearchResponse:
    keyword = q.strip()
    if not keyword:
        return SearchResponse(query="")

    like_pat = f"%{keyword}%"
    todos_out: list[SearchResultItem] = []
    inbox_out: list[SearchResultItem] = []
    docs_out: list[SearchResultItem] = []
    assets_out: list[SearchResultItem] = []
    projects_out: list[SearchResultItem] = []
    contacts_out: list[SearchResultItem] = []
    software_out: list[SearchResultItem] = []
    agents_out: list[SearchResultItem] = []

    if scope in {"all", "todos"}:
        todos = db.scalars(
            select(Todo)
            .where(or_(Todo.title.ilike(like_pat), Todo.description.ilike(like_pat)))
            .order_by(Todo.updated_at.desc())
            .limit(limit)
        ).all()
        todos_out = [
            SearchResultItem(
                kind="todo",
                id=t.id,
                title=t.title,
                snippet=t.description,
                meta={"status": t.status, "priority": t.priority, "due_at": t.due_at},
            )
            for t in todos
        ]

    if scope in {"all", "inbox"}:
        items = db.scalars(
            select(InboxItem)
            .where(
                or_(
                    InboxItem.raw_content.ilike(like_pat),
                    InboxItem.ai_summary.ilike(like_pat),
                )
            )
            .order_by(InboxItem.created_at.desc())
            .limit(limit)
        ).all()
        inbox_out = [
            SearchResultItem(
                kind="inbox",
                id=i.id,
                title=i.ai_summary or i.raw_content[:80],
                snippet=i.raw_content[:140],
                meta={"status": i.status, "source": i.source},
            )
            for i in items
        ]

    if scope in {"all", "obsidian"}:
        fts_q = _safe_fts_query(keyword)
        doc_ids: list[str] = []
        snippets: dict[str, str] = {}
        if fts_q:
            try:
                rows = db.execute(
                    text(
                        "SELECT doc_id, snippet(obsidian_fts, 3, '[', ']', '...', 12) "
                        "FROM obsidian_fts WHERE obsidian_fts MATCH :q LIMIT :lim"
                    ),
                    {"q": fts_q, "lim": limit},
                ).fetchall()
                for doc_id, snip in rows:
                    doc_ids.append(doc_id)
                    snippets[doc_id] = snip
            except Exception:
                doc_ids = []

        if doc_ids:
            docs = db.scalars(select(ObsidianDoc).where(ObsidianDoc.id.in_(doc_ids))).all()
        else:
            docs = db.scalars(
                select(ObsidianDoc)
                .where(
                    or_(
                        ObsidianDoc.title.ilike(like_pat),
                        ObsidianDoc.rel_path.ilike(like_pat),
                        ObsidianDoc.tags.ilike(like_pat),
                    )
                )
                .limit(limit)
            ).all()

        docs_out = [
            SearchResultItem(
                kind="obsidian",
                id=d.id,
                title=d.title,
                snippet=snippets.get(d.id, d.rel_path),
                meta={
                    "rel_path": d.rel_path,
                    "doc_type": d.doc_type,
                    "tags": json.loads(d.tags or "[]"),
                },
            )
            for d in docs
        ]

    if scope in {"all", "investing"}:
        assets = db.scalars(
            select(InvestAsset)
            .where(
                or_(
                    InvestAsset.symbol.ilike(like_pat),
                    InvestAsset.name.ilike(like_pat),
                    InvestAsset.sector_tags.ilike(like_pat),
                    InvestAsset.core_thesis.ilike(like_pat),
                )
            )
            .limit(limit)
        ).all()
        assets_out = [
            SearchResultItem(
                kind="invest_asset",
                id=a.id,
                title=f"{a.name} ({a.market}:{a.symbol})",
                snippet=a.core_thesis,
                meta={"market": a.market, "symbol": a.symbol, "group_type": a.group_type},
            )
            for a in assets
        ]

    if scope in {"all", "business"}:
        projects = db.scalars(
            select(BizProject)
            .where(
                or_(
                    BizProject.title.ilike(like_pat),
                    BizProject.pain_point.ilike(like_pat),
                    BizProject.next_action.ilike(like_pat),
                )
            )
            .limit(limit)
        ).all()
        projects_out = [
            SearchResultItem(
                kind="biz_project",
                id=p.id,
                title=p.title,
                snippet=p.next_action or p.pain_point,
                meta={"stage": p.stage},
            )
            for p in projects
        ]

        contacts = db.scalars(
            select(BizContact)
            .where(
                or_(
                    BizContact.name.ilike(like_pat),
                    BizContact.role_or_company.ilike(like_pat),
                    BizContact.notes_summary.ilike(like_pat),
                )
            )
            .limit(limit)
        ).all()
        contacts_out = [
            SearchResultItem(
                kind="biz_contact",
                id=c.id,
                title=c.name,
                snippet=c.role_or_company or c.notes_summary,
                meta={"next_followup_at": c.next_followup_at},
            )
            for c in contacts
        ]

    if scope in {"all", "software"}:
        sw_rows = db.scalars(
            select(SoftwareCatalog)
            .where(
                or_(
                    SoftwareCatalog.name.ilike(like_pat),
                    SoftwareCatalog.slug.ilike(like_pat),
                    SoftwareCatalog.category.ilike(like_pat),
                )
            )
            .limit(limit)
        ).all()
        software_out = [
            SearchResultItem(
                kind="software",
                id=s.id,
                title=s.name,
                snippet=f"{s.category} · {s.billing_cycle} · {s.account_identifier or '-'}",
                meta={"category": s.category, "status": s.status},
            )
            for s in sw_rows
        ]

    if scope in {"all", "agents"}:
        agt_rows = db.scalars(
            select(AgentSession)
            .where(
                or_(
                    AgentSession.title.ilike(like_pat),
                    AgentSession.workspace_path.ilike(like_pat),
                    AgentSession.provider.ilike(like_pat),
                )
            )
            .limit(limit)
        ).all()
        agents_out = [
            SearchResultItem(
                kind="agent_session",
                id=a.id,
                title=f"[{a.provider}] {a.title}",
                snippet=a.workspace_path,
                meta={"status": a.status, "provider": a.provider},
            )
            for a in agt_rows
        ]

    return SearchResponse(
        query=keyword,
        todos=todos_out,
        inbox=inbox_out,
        obsidian_docs=docs_out,
        invest_assets=assets_out,
        biz_projects=projects_out,
        biz_contacts=contacts_out,
        software_items=software_out,
        agent_sessions=agents_out,
    )
