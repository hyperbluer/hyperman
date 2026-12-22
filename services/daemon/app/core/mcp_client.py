"""Lightweight Model Context Protocol (MCP) Client: stdio & Streamable HTTP JSON-RPC 2.0.

Secrets (env vars & HTTP auth headers) are stored exclusively in ~/.hyperman/mcp_secrets.json
(mode 0600) and never persisted in SQLite.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.agent_hub import _no_window_kwargs, _normalize_exec_cmd, _subprocess_env
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import _build_async_client
from app.core.url_guard import validate_outbound_url, write_secret_file
from app.db.models import McpServer

logger = logging.getLogger("hyperman.mcp")

_MCP_PROTOCOL_VERSION = "2024-11-05"
_MCP_TIMEOUT_S = 25.0


# --- Isolated 0600 Secret Store (~/.hyperman/mcp_secrets.json) ---


def _mcp_secrets_path() -> Path:
    return cfg_module.settings.hyperman_home / "mcp_secrets.json"


def _load_mcp_secrets() -> dict[str, dict[str, dict[str, str]]]:
    p = _mcp_secrets_path()
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_mcp_secrets(store: dict[str, dict[str, dict[str, str]]]) -> None:
    write_secret_file(_mcp_secrets_path(), json.dumps(store, ensure_ascii=False, indent=2))


def set_mcp_server_secrets(
    server_id: str,
    *,
    env: dict[str, str] | None = None,
    headers: dict[str, str] | None = None,
) -> None:
    store = _load_mcp_secrets()
    cur = dict(store.get(server_id) or {})
    if env is not None:
        cur["env"] = {str(k): str(v) for k, v in env.items() if str(k).strip()}
    if headers is not None:
        cur["headers"] = {str(k): str(v) for k, v in headers.items() if str(k).strip()}
    store[server_id] = cur
    _save_mcp_secrets(store)


def get_mcp_server_secrets(server_id: str) -> tuple[dict[str, str], dict[str, str]]:
    store = _load_mcp_secrets()
    cur = store.get(server_id) or {}
    env = cur.get("env") if isinstance(cur.get("env"), dict) else {}
    headers = cur.get("headers") if isinstance(cur.get("headers"), dict) else {}
    return dict(env), dict(headers)


def delete_mcp_server_secrets(server_id: str) -> None:
    store = _load_mcp_secrets()
    if server_id in store:
        store.pop(server_id, None)
        _save_mcp_secrets(store)


def slugify_mcp_name(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", name.strip().lower()).strip("_")
    return slug[:32] or f"srv_{new_ulid()[-5:].lower()}"


def namespaced_mcp_tool_name(server_slug: str, raw_tool_name: str) -> str:
    return f"mcp__{server_slug}__{raw_tool_name}"


def parse_namespaced_mcp_tool(tool_name: str) -> tuple[str, str] | None:
    if not tool_name.startswith("mcp__"):
        return None
    rest = tool_name[5:]
    if "__" not in rest:
        return None
    slug, raw = rest.split("__", 1)
    return (slug, raw) if slug and raw else None


# --- JSON-RPC 2.0 Transports ---


async def _stdio_rpc_session(
    command: str,
    args: list[str],
    env_extra: dict[str, str],
    action: str,
    tool_name: str | None = None,
    tool_args: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cmd = _normalize_exec_cmd([command, *args])
    env = _subprocess_env()
    env.update(env_extra)

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
        **_no_window_kwargs(),
    )
    assert proc.stdin is not None and proc.stdout is not None

    async def _send(msg: dict[str, Any]) -> None:
        line = (json.dumps(msg, ensure_ascii=False) + "\n").encode("utf-8")
        proc.stdin.write(line)
        await proc.stdin.drain()

    async def _read_response(expected_id: int) -> dict[str, Any]:
        while True:
            raw = await asyncio.wait_for(proc.stdout.readline(), timeout=_MCP_TIMEOUT_S)
            if not raw:
                err_tail = ""
                if proc.stderr:
                    try:
                        err_bytes = await asyncio.wait_for(proc.stderr.read(2048), timeout=1.0)
                        err_tail = err_bytes.decode("utf-8", errors="replace").strip()
                    except Exception:
                        pass
                raise RuntimeError(f"MCP stdio server closed unexpectedly: {err_tail[:240]}")
            text_line = raw.decode("utf-8", errors="replace").strip()
            if not text_line or not text_line.startswith("{"):
                continue
            try:
                parsed = json.loads(text_line)
            except json.JSONDecodeError:
                continue
            if parsed.get("id") == expected_id:
                if "error" in parsed:
                    err = parsed["error"]
                    msg = err.get("message") if isinstance(err, dict) else str(err)
                    raise RuntimeError(f"MCP error: {msg}")
                return parsed.get("result") or {}

    try:
        await _send(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": _MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": {"name": "hyperman", "version": cfg_module.settings.version},
                },
            }
        )
        await _read_response(1)
        await _send({"jsonrpc": "2.0", "method": "notifications/initialized"})

        if action == "list_tools":
            await _send({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
            return await _read_response(2)

        await _send(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": tool_name or "", "arguments": tool_args or {}},
            }
        )
        return await _read_response(2)
    finally:
        try:
            proc.stdin.close()
        except Exception:
            pass
        try:
            proc.terminate()
            await asyncio.wait_for(proc.wait(), timeout=2.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def _extract_http_jsonrpc(resp_text: str, content_type: str) -> dict[str, Any]:
    if "text/event-stream" in content_type.lower():
        last_obj: dict[str, Any] = {}
        for line in resp_text.splitlines():
            s = line.strip()
            if s.startswith("data:"):
                payload = s[5:].strip()
                if payload and payload.startswith("{"):
                    try:
                        last_obj = json.loads(payload)
                    except json.JSONDecodeError:
                        continue
        return last_obj
    return json.loads(resp_text) if resp_text.strip() else {}


async def _http_rpc_session(
    url: str,
    headers_extra: dict[str, str],
    action: str,
    tool_name: str | None = None,
    tool_args: dict[str, Any] | None = None,
) -> dict[str, Any]:
    validate_outbound_url(url, allow_private=True)
    base_headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        **headers_extra,
    }
    session_id: str | None = None

    async with _build_async_client(url, timeout=_MCP_TIMEOUT_S) as client:
        async def _post(body: dict[str, Any]) -> dict[str, Any]:
            nonlocal session_id
            hdrs = dict(base_headers)
            if session_id:
                hdrs["Mcp-Session-Id"] = session_id
            resp = await client.post(url, headers=hdrs, json=body)
            if resp.status_code >= 400:
                raise RuntimeError(f"MCP HTTP {resp.status_code}: {resp.text[:240]}")
            sid = resp.headers.get("mcp-session-id")
            if sid:
                session_id = sid
            parsed = _extract_http_jsonrpc(resp.text, resp.headers.get("content-type", ""))
            if "error" in parsed:
                err = parsed["error"]
                msg = err.get("message") if isinstance(err, dict) else str(err)
                raise RuntimeError(f"MCP error: {msg}")
            return parsed.get("result") or {}

        await _post(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": _MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": {"name": "hyperman", "version": cfg_module.settings.version},
                },
            }
        )
        # Best-effort initialized notification
        try:
            hdrs = dict(base_headers)
            if session_id:
                hdrs["Mcp-Session-Id"] = session_id
            await client.post(
                url,
                headers=hdrs,
                json={"jsonrpc": "2.0", "method": "notifications/initialized"},
            )
        except Exception:
            pass

        if action == "list_tools":
            return await _post({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        return await _post(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": tool_name or "", "arguments": tool_args or {}},
            }
        )


async def discover_mcp_server_tools(db: Session, server: McpServer) -> list[dict[str, Any]]:
    """Connect to an MCP server, discover its tools, cache them in SQLite, and return list."""
    env_sec, hdr_sec = get_mcp_server_secrets(server.id)
    try:
        if server.transport == "http":
            if not server.url:
                raise RuntimeError("HTTP MCP server requires url")
            res = await _http_rpc_session(server.url, hdr_sec, "list_tools")
        else:
            if not server.command:
                raise RuntimeError("stdio MCP server requires command")
            args = json.loads(server.args_json or "[]")
            res = await _stdio_rpc_session(server.command, args, env_sec, "list_tools")

        raw_tools = res.get("tools") if isinstance(res, dict) else []
        cleaned: list[dict[str, Any]] = []
        if isinstance(raw_tools, list):
            for t in raw_tools[:60]:
                if not isinstance(t, dict) or not t.get("name"):
                    continue
                schema = t.get("inputSchema")
                if not isinstance(schema, dict):
                    schema = {"type": "object", "properties": {}}
                cleaned.append(
                    {
                        "name": str(t["name"]).strip(),
                        "description": str(t.get("description") or "").strip()[:500],
                        "parameters": schema,
                    }
                )
        server.cached_tools_json = json.dumps(cleaned, ensure_ascii=False)
        server.last_status = "ok"
        server.last_error = None
        server.updated_at = utc_now_iso()
        db.commit()
        db.refresh(server)
        return cleaned
    except Exception as exc:
        server.last_status = "error"
        server.last_error = str(exc)[:400]
        server.updated_at = utc_now_iso()
        db.commit()
        raise


def list_enabled_mcp_tool_specs(db: Session) -> list[dict[str, Any]]:
    """Return cached tool specs from all enabled MCP servers."""
    rows = db.scalars(select(McpServer).where(McpServer.enabled == 1)).all()
    specs: list[dict[str, Any]] = []
    for srv in rows:
        try:
            tools = json.loads(srv.cached_tools_json or "[]")
        except json.JSONDecodeError:
            tools = []
        for t in tools:
            if not isinstance(t, dict) or not t.get("name"):
                continue
            ns_name = namespaced_mcp_tool_name(srv.slug, str(t["name"]))
            specs.append(
                {
                    "name": ns_name,
                    "label": f"MCP:{srv.name} · {t['name']}",
                    "description": f"[MCP:{srv.name}] {t.get('description') or t['name']}",
                    "mode": "read" if srv.tool_mode == "read" else "write",
                    "source": f"mcp:{srv.slug}",
                    "parameters": t.get("parameters") or {"type": "object", "properties": {}},
                }
            )
    return specs


async def execute_mcp_tool(
    db: Session,
    namespaced_name: str,
    arguments: dict[str, Any],
) -> dict[str, Any]:
    parsed = parse_namespaced_mcp_tool(namespaced_name)
    if parsed is None:
        return {"ok": False, "error": f"无效 MCP 工具名: {namespaced_name}"}
    slug, raw_name = parsed
    server = db.scalar(select(McpServer).where(McpServer.slug == slug, McpServer.enabled == 1))
    if server is None:
        return {"ok": False, "error": f"未找到已启用的 MCP 服务: {slug}"}

    env_sec, hdr_sec = get_mcp_server_secrets(server.id)
    try:
        if server.transport == "http":
            if not server.url:
                return {"ok": False, "error": "MCP HTTP URL 未配置"}
            res = await _http_rpc_session(
                server.url, hdr_sec, "call_tool", tool_name=raw_name, tool_args=arguments
            )
        else:
            if not server.command:
                return {"ok": False, "error": "MCP stdio 命令未配置"}
            args = json.loads(server.args_json or "[]")
            res = await _stdio_rpc_session(
                server.command, args, env_sec, "call_tool", tool_name=raw_name, tool_args=arguments
            )
        is_error = bool(res.get("isError", False)) if isinstance(res, dict) else False
        content_blocks = res.get("content") if isinstance(res, dict) else None
        text_parts: list[str] = []
        if isinstance(content_blocks, list):
            for blk in content_blocks:
                if isinstance(blk, dict) and blk.get("text"):
                    text_parts.append(str(blk["text"]))
        output_text = (
            "\n".join(text_parts).strip()
            if text_parts
            else json.dumps(res, ensure_ascii=False)
        )
        return {
            "ok": not is_error,
            "server": server.name,
            "tool": raw_name,
            "output": output_text[:6000],
        }
    except Exception as exc:
        logger.warning("MCP tool %s failed: %s", namespaced_name, exc)
        return {"ok": False, "error": str(exc)[:300]}
