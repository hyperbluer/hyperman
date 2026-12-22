"""External MCP Server Management REST API (P2)."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.mcp_client import (
    delete_mcp_server_secrets,
    discover_mcp_server_tools,
    get_mcp_server_secrets,
    namespaced_mcp_tool_name,
    set_mcp_server_secrets,
    slugify_mcp_name,
)
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.db.database import get_db
from app.db.models import McpServer
from app.schemas import McpServerCreate, McpServerResponse, McpServerUpdate, McpToolSummary

router = APIRouter(
    prefix="/api/v1/mcp/servers",
    tags=["mcp"],
    dependencies=[Depends(require_auth)],
)


def _to_response(srv: McpServer) -> McpServerResponse:
    env_sec, hdr_sec = get_mcp_server_secrets(srv.id)
    secret_keys = sorted(set(list(env_sec.keys()) + list(hdr_sec.keys())))
    try:
        raw_tools = json.loads(srv.cached_tools_json or "[]")
    except json.JSONDecodeError:
        raw_tools = []
    tools = [
        McpToolSummary(
            name=str(t["name"]),
            namespaced_name=namespaced_mcp_tool_name(srv.slug, str(t["name"])),
            description=str(t.get("description") or ""),
            mode="read" if srv.tool_mode == "read" else "write",
        )
        for t in raw_tools
        if isinstance(t, dict) and t.get("name")
    ]
    return McpServerResponse(
        id=srv.id,
        name=srv.name,
        slug=srv.slug,
        transport="http" if srv.transport == "http" else "stdio",
        command=srv.command,
        args=json.loads(srv.args_json or "[]"),
        url=srv.url,
        has_secrets=bool(secret_keys),
        secret_keys=secret_keys,
        enabled=bool(srv.enabled),
        tool_mode="read" if srv.tool_mode == "read" else "write",
        tools=tools,
        last_status=srv.last_status,
        last_error=srv.last_error,
        created_at=srv.created_at,
        updated_at=srv.updated_at,
    )


@router.get("", response_model=list[McpServerResponse])
def list_mcp_servers(db: Session = Depends(get_db)) -> list[McpServerResponse]:
    rows = db.scalars(select(McpServer).order_by(McpServer.created_at.desc())).all()
    return [_to_response(r) for r in rows]


@router.post("", response_model=McpServerResponse, status_code=status.HTTP_201_CREATED)
async def create_mcp_server(
    payload: McpServerCreate,
    db: Session = Depends(get_db),
) -> McpServerResponse:
    try:
        assert_no_secrets(payload.name, payload.command, " ".join(payload.args), payload.url)
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    base_slug = slugify_mcp_name(payload.slug or payload.name)
    slug = base_slug
    if db.scalar(select(McpServer).where(McpServer.slug == slug)) is not None:
        slug = f"{base_slug}_{new_ulid()[-4:].lower()}"

    now = utc_now_iso()
    srv = McpServer(
        id=new_ulid("mcp"),
        name=payload.name.strip(),
        slug=slug,
        transport=payload.transport,
        command=payload.command.strip() if payload.command else None,
        args_json=json.dumps(payload.args, ensure_ascii=False),
        url=payload.url.strip() if payload.url else None,
        enabled=1 if payload.enabled else 0,
        tool_mode=payload.tool_mode,
        cached_tools_json="[]",
        last_status="idle",
        last_error=None,
        created_at=now,
        updated_at=now,
    )
    db.add(srv)
    db.commit()
    db.refresh(srv)

    if payload.env or payload.headers:
        set_mcp_server_secrets(srv.id, env=payload.env, headers=payload.headers)

    await event_hub.broadcast("chat.updated", {"action": "mcp_created", "id": srv.id})
    return _to_response(srv)


@router.patch("/{server_id}", response_model=McpServerResponse)
async def update_mcp_server(
    server_id: str,
    payload: McpServerUpdate,
    db: Session = Depends(get_db),
) -> McpServerResponse:
    srv = db.get(McpServer, server_id)
    if srv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found")

    try:
        assert_no_secrets(
            payload.name,
            payload.command,
            " ".join(payload.args or []),
            payload.url,
        )
    except SensitiveContentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    if payload.name is not None:
        srv.name = payload.name.strip() or srv.name
    if payload.transport is not None:
        srv.transport = payload.transport
    if payload.command is not None:
        srv.command = payload.command.strip() or None
    if payload.args is not None:
        srv.args_json = json.dumps(payload.args, ensure_ascii=False)
    if payload.url is not None:
        srv.url = payload.url.strip() or None
    if payload.enabled is not None:
        srv.enabled = 1 if payload.enabled else 0
    if payload.tool_mode is not None:
        srv.tool_mode = payload.tool_mode

    if payload.env is not None or payload.headers is not None:
        set_mcp_server_secrets(srv.id, env=payload.env, headers=payload.headers)

    srv.updated_at = utc_now_iso()
    db.commit()
    db.refresh(srv)
    await event_hub.broadcast("chat.updated", {"action": "mcp_updated", "id": srv.id})
    return _to_response(srv)


@router.delete("/{server_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_mcp_server(server_id: str, db: Session = Depends(get_db)) -> None:
    srv = db.get(McpServer, server_id)
    if srv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found")
    delete_mcp_server_secrets(server_id)
    db.delete(srv)
    db.commit()
    await event_hub.broadcast("chat.updated", {"action": "mcp_deleted", "id": server_id})


@router.post("/{server_id}/discover", response_model=McpServerResponse)
async def discover_mcp_server(
    server_id: str,
    db: Session = Depends(get_db),
) -> McpServerResponse:
    srv = db.get(McpServer, server_id)
    if srv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP server not found")
    try:
        await discover_mcp_server_tools(db, srv)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"连接 MCP 服务失败：{exc}",
        ) from exc
    await event_hub.broadcast("chat.updated", {"action": "mcp_discovered", "id": srv.id})
    return _to_response(srv)
