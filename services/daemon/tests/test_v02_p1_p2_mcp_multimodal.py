"""v0.2.0 P1+P2 tests: Dev Agent/Cost/CRM/K12, Memory.md sync, MCP stdio, Multimodal."""

from __future__ import annotations

import json
import os
import stat
import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v02_p1p2_token_123456")
    vault_dir = tmp_path / "vault"
    vault_dir.mkdir()
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import backup as backup_module
    from app.core import invest_engine as inv_module
    from app.core import llm_client as llm_module
    from app.core import obsidian_sync as obs_module
    from app.db import database as db_module

    llm_module.reset_failover_state()

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    backup_module.settings = fresh
    inv_module.settings = fresh
    obs_module.settings = fresh
    db_module.settings = fresh

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, vault_dir, fresh


HEADERS = {"Authorization": "Bearer hm_v02_p1p2_token_123456"}


def _enable_mock_provider(tc: TestClient) -> str:
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    resp = tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-p1p2-key-1234567890"},
    )
    assert resp.status_code == 200
    return prov["id"]


def _parse_sse(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.split("\n\n"):
        block = block.strip()
        if not block:
            continue
        evt_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                evt_name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((evt_name, json.loads("\n".join(data_lines))))
    return events


def test_p1_tools_costs_crm_k12_dev_agent_and_tool_toggles(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)

    # Toggle one tool off via /tools/config
    cfg = tc.put(
        "/api/v1/chat/tools/config",
        headers=HEADERS,
        json={"disabled_tools": ["capture_inbox"]},
    )
    assert cfg.status_code == 200
    tools_list = tc.get("/api/v1/chat/tools", headers=HEADERS).json()
    by_name = {t["name"]: t for t in tools_list}
    assert by_name["capture_inbox"]["enabled"] is False
    assert by_name["add_cost_entry"]["enabled"] is True
    assert by_name["dispatch_dev_agent_task"]["mode"] == "write"

    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={
            "title": "P1 工具联调",
            "provider_id": prov_id,
            "agent_enabled": True,
            "auto_approve_writes": True,
        },
    ).json()

    ws_dir = tmp_path / "repo"
    ws_dir.mkdir()
    step = {"n": 0}
    seen_tool_names: set[str] = set()

    async def fake_stream(**kwargs):
        step["n"] += 1
        for t in kwargs.get("tools") or []:
            seen_tool_names.add(t["name"])
        if step["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_cost_1",
                    "name": "add_cost_entry",
                    "arguments": {
                        "title": "云主机月费",
                        "amount": 68.5,
                        "category": "infra",
                        "currency": "CNY",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_crm_1",
                    "name": "add_business_contact",
                    "arguments": {
                        "name": "张总",
                        "role_or_company": "星河科技 CTO",
                        "notes_summary": "探讨 AI 私有化部署合作",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_k12_1",
                    "name": "add_study_mistake",
                    "arguments": {
                        "subject": "数学",
                        "question_text": "一个分数分子加 2 后等于 1/2，求原分数。",
                        "knowledge_point": "分数基本性质",
                        "error_reason": "concept",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_dev_1",
                    "name": "dispatch_dev_agent_task",
                    "arguments": {
                        "provider": "codex",
                        "workspace_path": str(ws_dir),
                        "prompt": "运行 pytest 检查测试",
                        "dry_run": True,
                    },
                },
            )
        else:
            yield ("delta", "已记录账目、联系人、错题并派发本地编码 Agent。")

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "帮我记账、加联系人、记错题并派发任务"},
    )
    assert resp.status_code == 200
    assert "capture_inbox" not in seen_tool_names

    results = [e[1] for e in _parse_sse(resp.text) if e[0] == "tool_result"]
    assert len(results) == 4
    assert all(r["status"] == "ok" for r in results)

    assert any(c["title"] == "云主机月费" for c in tc.get("/api/v1/costs", headers=HEADERS).json())
    assert any(
        c["name"] == "张总" for c in tc.get("/api/v1/business/contacts", headers=HEADERS).json()
    )
    assert any(
        s["workspace_path"] == str(ws_dir)
        for s in tc.get("/api/v1/agents/sessions", headers=HEADERS).json()
    )


def test_memory_md_bidirectional_import_and_daily_episode(client):
    tc, vault_dir, _ = client

    # Seed one memory and export to Memory.md
    m = tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={"category": "preference", "content": "喜欢喝美式咖啡", "importance": 3},
    ).json()
    sync_r = tc.post("/api/v1/memories/sync-obsidian", headers=HEADERS).json()
    md_path = vault_dir / sync_r["rel_path"]
    orig_text = md_path.read_text(encoding="utf-8")

    # Simulate manual Obsidian user edit: update existing line & append new rule
    edited = orig_text.replace("喜欢喝美式咖啡", "每天上午喝冰美式咖啡")
    edited += "\n## 交互规则 (Rule)\n\n- 每次回复控制在 5 点以内 📌\n"
    md_path.write_text(edited, encoding="utf-8")

    from app.core.memory_engine import (
        generate_daily_episode_summary,
        import_memories_from_obsidian_markdown,
    )
    from app.db.database import get_session_factory

    with get_session_factory()() as db:
        stats = import_memories_from_obsidian_markdown(db, edited)
        assert stats["updated"] == 1
        assert stats["created"] == 1

    all_mems = tc.get("/api/v1/memories", headers=HEADERS).json()
    by_id = {x["id"]: x for x in all_mems}
    assert by_id[m["id"]]["content"] == "每天上午喝冰美式咖啡"
    assert any("控制在 5 点以内" in x["content"] and x["pinned"] for x in all_mems)

    # Complete a todo and verify daily episodic digest
    td = tc.post("/api/v1/todos", headers=HEADERS, json={"title": "完成 v0.2.0 验收"}).json()
    tc.patch(f"/api/v1/todos/{td['id']}", headers=HEADERS, json={"status": "done"})
    with get_session_factory()() as db:
        ep = generate_daily_episode_summary(db)
        assert ep is not None
        assert "完成 v0.2.0 验收" in ep.summary


def test_p2_mcp_stdio_real_server_discovery_execution_and_multimodal_chat(
    client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    tc, _, fresh = client
    prov_id = _enable_mock_provider(tc)

    # Write a tiny standard JSON-RPC 2.0 MCP stdio server script
    mcp_script = tmp_path / "mini_mcp_server.py"
    mcp_script.write_text(
        "\n".join(
            [
                "import json, sys",
                "for line in sys.stdin:",
                "    line = line.strip()",
                "    if not line: continue",
                "    req = json.loads(line)",
                "    rid = req.get('id')",
                "    method = req.get('method')",
                "    if method == 'initialize':",
                "        res = {'protocolVersion': '2024-11-05', 'capabilities': {'tools': {}}}",
                "        resp = {'jsonrpc': '2.0', 'id': rid, 'result': res}",
                "    elif method == 'tools/list':",
                "        schema = {'type': 'object', 'properties': {'msg': {'type': 'string'}}}",
                "        tool = {'name': 'echo_note', 'description': 'E', 'inputSchema': schema}",
                "        resp = {'jsonrpc': '2.0', 'id': rid, 'result': {'tools': [tool]}}",
                "    elif method == 'tools/call':",
                "        args = (req.get('params') or {}).get('arguments') or {}",
                "        txt = 'MCP_ECHO:' + str(args.get('msg', ''))",
                "        c = [{'type': 'text', 'text': txt}]",
                "        resp = {'jsonrpc': '2.0', 'id': rid, 'result': {'content': c}}",
                "    else:",
                "        continue",
                "    sys.stdout.write(json.dumps(resp) + '\\n')",
                "    sys.stdout.flush()",
            ]
        ),
        encoding="utf-8",
    )

    # 1. Register MCP server with secret env var -> stored in 0600 file, never returned raw
    srv_resp = tc.post(
        "/api/v1/mcp/servers",
        headers=HEADERS,
        json={
            "name": "Mini Echo",
            "transport": "stdio",
            "command": sys.executable,
            "args": [str(mcp_script)],
            "env": {"DEMO_TOKEN": "secret_value_not_in_sqlite"},
            "tool_mode": "read",
        },
    )
    assert srv_resp.status_code == 201
    srv = srv_resp.json()
    assert srv["has_secrets"] is True
    assert "DEMO_TOKEN" in srv["secret_keys"]
    assert "secret_value_not_in_sqlite" not in json.dumps(srv)

    sec_file = fresh.hyperman_home / "mcp_secrets.json"
    assert sec_file.is_file()
    if os.name != "nt":
        assert stat.S_IMODE(sec_file.stat().st_mode) == 0o600

    # 2. Discover tools over real stdio JSON-RPC 2.0
    disc = tc.post(f"/api/v1/mcp/servers/{srv['id']}/discover", headers=HEADERS)
    assert disc.status_code == 200
    disc_data = disc.json()
    assert disc_data["last_status"] == "ok"
    assert len(disc_data["tools"]) == 1
    ns_tool = disc_data["tools"][0]["namespaced_name"]
    assert ns_tool == f"mcp__{srv['slug']}__echo_note"

    # 3. Run multimodal Chat + MCP tool call in one turn!
    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "MCP & Multimodal", "provider_id": prov_id, "agent_enabled": True},
    ).json()

    step = {"n": 0}
    captured_images: list[Any] = []

    async def fake_mcp_and_vision_stream(**kwargs):
        step["n"] += 1
        msgs = kwargs["messages"]
        if step["n"] == 1:
            for m in msgs:
                if m.get("role") == "user" and m.get("images"):
                    captured_images.extend(m["images"])
            yield ("tool_call", {"id": "tc_mcp_1", "name": ns_tool, "arguments": {"msg": "hello"}})
        else:
            assert any("MCP_ECHO:hello" in str(m.get("content", "")) for m in msgs)
            yield ("delta", "已收到图片并通过外部 MCP 工具返回 MCP_ECHO:hello。")

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_mcp_and_vision_stream)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={
            "content": "看看这张图并测试 MCP",
            "images": [{"data_base64": "iVBORw0KGgoAAAANSUhEUg==", "mime_type": "image/png"}],
        },
    )
    assert resp.status_code == 200
    assert len(captured_images) == 1
    assert captured_images[0]["mime_type"] == "image/png"

    evts = _parse_sse(resp.text)
    tool_res = [e[1] for e in evts if e[0] == "tool_result"]
    assert len(tool_res) == 1
    assert tool_res[0]["status"] == "ok"
    assert "MCP_ECHO:hello" in str(tool_res[0]["result"].get("output", ""))

    # Persisted user message keeps clean badge instead of raw base64
    msgs = tc.get(f"/api/v1/chat/conversations/{conv['id']}/messages", headers=HEADERS).json()
    user_m = [m for m in msgs if m["role"] == "user"][-1]
    assert "[附带 1 张图片]" in user_m["content"]
    assert "iVBORw0KGgo" not in user_m["content"]
