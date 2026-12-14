"""Dev Agent Console API: Antigravity / Codex / CodeBuddy sessions, approval gateway, Git diff."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.agent_hub import (
    agent_hub,
    commit_workspace_changes,
    detect_providers,
    inspect_workspace_diff,
)
from app.core.ids import new_ulid, utc_now_iso
from app.core.obsidian_sync import obsidian_sync
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import AgentAuditLog, AgentSession
from app.schemas import (
    AgentApprovalRequest,
    AgentAuditLogResponse,
    AgentCommitRequest,
    AgentGitDiffResponse,
    AgentPromptRequest,
    AgentProviderInfo,
    AgentSessionCreate,
    AgentSessionResponse,
    AgentSessionUpdate,
)

router = APIRouter(
    prefix="/api/v1/agents",
    tags=["agents"],
    dependencies=[Depends(require_auth)],
)


def _session_to_response(s: AgentSession) -> AgentSessionResponse:
    pending = None
    if s.pending_approval_json:
        try:
            pending = json.loads(s.pending_approval_json)
        except json.JSONDecodeError:
            pending = None
    return AgentSessionResponse(
        id=s.id,
        provider=s.provider,
        workspace_path=s.workspace_path,
        git_branch=s.git_branch,
        title=s.title,
        status=s.status,
        external_session_id=s.external_session_id,
        pending_approval=pending,
        estimated_cost_usd=s.estimated_cost_usd,
        linked_project_id=s.linked_project_id,
        created_at=s.created_at,
        updated_at=s.updated_at,
    )


def _log_to_response(log: AgentAuditLog) -> AgentAuditLogResponse:
    detail = None
    if log.detail_json:
        try:
            detail = json.loads(log.detail_json)
        except json.JSONDecodeError:
            detail = None
    return AgentAuditLogResponse(
        id=log.id,
        session_id=log.session_id,
        event_type=log.event_type,
        summary=log.summary,
        detail=detail,
        created_at=log.created_at,
    )


@router.get("/providers", response_model=list[AgentProviderInfo])
def list_providers() -> list[AgentProviderInfo]:
    return detect_providers()


@router.get("/sessions", response_model=list[AgentSessionResponse])
def list_sessions(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[AgentSessionResponse]:
    stmt = select(AgentSession).order_by(AgentSession.updated_at.desc())
    if status_filter and status_filter != "all":
        stmt = stmt.where(AgentSession.status == status_filter)
    rows = db.scalars(stmt).all()
    return [_session_to_response(r) for r in rows]


@router.post("/sessions", response_model=AgentSessionResponse, status_code=status.HTTP_201_CREATED)
async def create_session(
    payload: AgentSessionCreate,
    db: Session = Depends(get_db),
) -> AgentSessionResponse:
    try:
        assert_no_secrets(payload.title, payload.workspace_path)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    session = AgentSession(
        id=new_ulid("agt"),
        provider=payload.provider,
        workspace_path=payload.workspace_path.strip(),
        git_branch=payload.git_branch,
        title=payload.title.strip(),
        status="idle",
        linked_project_id=payload.linked_project_id,
        created_at=now,
        updated_at=now,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    await event_hub.broadcast("agent.updated", {"action": "created", "session_id": session.id})
    return _session_to_response(session)


@router.patch("/sessions/{session_id}", response_model=AgentSessionResponse)
async def update_session(
    session_id: str,
    payload: AgentSessionUpdate,
    db: Session = Depends(get_db),
) -> AgentSessionResponse:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    updates = payload.model_dump(exclude_unset=True)
    if "title" in updates:
        try:
            assert_no_secrets(updates.get("title"))
        except SensitiveContentError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc
    for k, v in updates.items():
        setattr(session, k, v)
    session.updated_at = utc_now_iso()
    db.commit()
    db.refresh(session)
    await event_hub.broadcast("agent.updated", {"action": "updated", "session_id": session.id})
    return _session_to_response(session)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session(session_id: str, db: Session = Depends(get_db)) -> None:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    await agent_hub.stop_session(db, session)
    db.delete(session)
    db.commit()
    await event_hub.broadcast("agent.updated", {"action": "deleted", "session_id": session_id})


@router.post("/sessions/{session_id}/prompt", response_model=AgentSessionResponse)
async def send_prompt(
    session_id: str,
    payload: AgentPromptRequest,
    db: Session = Depends(get_db),
) -> AgentSessionResponse:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    try:
        assert_no_secrets(payload.prompt)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    updated = await agent_hub.submit_prompt(
        db,
        session,
        prompt=payload.prompt.strip(),
        require_approval=payload.require_approval,
        dry_run=payload.dry_run,
    )
    return _session_to_response(updated)


@router.post("/sessions/{session_id}/approve", response_model=AgentSessionResponse)
async def approve_session(
    session_id: str,
    payload: AgentApprovalRequest,
    db: Session = Depends(get_db),
) -> AgentSessionResponse:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    try:
        updated = await agent_hub.resolve_approval(
            db,
            session,
            decision=payload.decision,
            feedback=payload.feedback,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return _session_to_response(updated)


@router.post("/sessions/{session_id}/stop", response_model=AgentSessionResponse)
async def stop_session(
    session_id: str,
    db: Session = Depends(get_db),
) -> AgentSessionResponse:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    updated = await agent_hub.stop_session(db, session)
    return _session_to_response(updated)


@router.get("/sessions/{session_id}/logs", response_model=list[AgentAuditLogResponse])
def get_session_logs(
    session_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[AgentAuditLogResponse]:
    rows = db.scalars(
        select(AgentAuditLog)
        .where(AgentAuditLog.session_id == session_id)
        .order_by(AgentAuditLog.id.desc())
        .limit(limit)
    ).all()
    return [_log_to_response(r) for r in rows]


@router.get("/sessions/{session_id}/diff", response_model=AgentGitDiffResponse)
def get_session_diff(session_id: str, db: Session = Depends(get_db)) -> AgentGitDiffResponse:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return inspect_workspace_diff(session)


@router.post("/sessions/{session_id}/commit")
def commit_session_diff(
    session_id: str,
    payload: AgentCommitRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    try:
        return commit_workspace_changes(db, session, payload.message.strip())
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/export-note")
async def export_session_to_obsidian(
    session_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = db.get(AgentSession, session_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    logs = list(
        db.scalars(
            select(AgentAuditLog)
            .where(AgentAuditLog.session_id == session_id)
            .order_by(AgentAuditLog.created_at.asc())
        ).all()
    )
    log_lines = "\n".join(
        f"- `{item.created_at[:19]}` **[{item.event_type}]** {item.summary}" for item in logs
    )
    body = (
        f"# Agent 任务报告：{session.title}\n\n"
        f"- **Provider**：`{session.provider}`\n"
        f"- **Workspace**：`{session.workspace_path}`\n"
        f"- **状态**：`{session.status}` | **估算费用**：\\${session.estimated_cost_usd:.2f}\n\n"
        f"## 操作审计流水\n\n{log_lines or '- 暂无日志'}\n"
    )
    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Daily",
            filename=f"{utc_now_iso()[:10]}-agent-{session.title}.md",
            doc_type="daily",
            title=f"Agent 任务总结：{session.title}",
            body=body,
            tags=["agent", session.provider],
            related_ids=[session.id],
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}
