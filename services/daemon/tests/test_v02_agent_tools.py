"""v0.2.0 Milestone 1 tests: Personal Agent Tool Calling & Write Confirmation Flow."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v02_agent_token_123456")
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


HEADERS = {"Authorization": "Bearer hm_v02_agent_token_123456"}


def _enable_mock_provider(tc: TestClient) -> str:
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    resp = tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-v02-key-1234567890"},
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


def test_chat_tools_catalog_and_conversation_flags(client):
    tc, _, _ = client
    tools_resp = tc.get("/api/v1/chat/tools", headers=HEADERS)
    assert tools_resp.status_code == 200
    tools = tools_resp.json()
    names = {t["name"]: t["mode"] for t in tools}
    assert names["list_todos"] == "read"
    assert names["create_todo"] == "write"
    assert names["create_reminder"] == "write"

    conv = tc.post(
        "/api/v1/chat/conversations", headers=HEADERS, json={"title": "Agent Test"}
    ).json()
    assert conv["agent_enabled"] is True
    assert conv["auto_approve_writes"] is False

    updated = tc.patch(
        f"/api/v1/chat/conversations/{conv['id']}",
        headers=HEADERS,
        json={"auto_approve_writes": True},
    ).json()
    assert updated["auto_approve_writes"] is True


def test_agent_read_tool_loop_persists_tool_calls(client, monkeypatch: pytest.MonkeyPatch):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)

    # Seed one todo
    todo_resp = tc.post(
        "/api/v1/todos",
        headers=HEADERS,
        json={"title": "准备周报 PPT", "priority": 1},
    )
    assert todo_resp.status_code == 201

    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "查待办", "provider_id": prov_id, "agent_enabled": True},
    ).json()

    call_count = {"n": 0}

    async def fake_stream_llm_chat(**kwargs):
        call_count["n"] += 1
        assert kwargs.get("tools") is not None
        if call_count["n"] == 1:
            yield (
                "tool_call",
                {"id": "tc_read_1", "name": "list_todos", "arguments": {"status": "active"}},
            )
            yield ("usage", {"prompt_tokens": 50, "completion_tokens": 15})
        else:
            msgs = kwargs["messages"]
            assert any(
                m.get("role") == "tool" and "准备周报 PPT" in m.get("content", "")
                for m in msgs
            )
            yield ("delta", "你目前有 1 条高优待办：准备周报 PPT。")
            yield ("usage", {"prompt_tokens": 80, "completion_tokens": 20})

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_llm_chat)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "帮我看看今天有什么待办"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    evt_names = [e[0] for e in events]
    assert "tool_call" in evt_names
    assert "tool_result" in evt_names
    assert "tool_approval_required" not in evt_names
    assert "done" in evt_names

    msgs = tc.get(f"/api/v1/chat/conversations/{conv['id']}/messages", headers=HEADERS).json()
    assistant = [m for m in msgs if m["role"] == "assistant"][-1]
    assert "准备周报 PPT" in assistant["content"]
    assert len(assistant["tool_calls"]) == 1
    assert assistant["tool_calls"][0]["name"] == "list_todos"
    assert assistant["tool_calls"][0]["status"] == "ok"


def test_agent_write_tool_auto_approve_and_sanitizer(client, monkeypatch: pytest.MonkeyPatch):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)
    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={
            "title": "自动确认写入",
            "provider_id": prov_id,
            "agent_enabled": True,
            "auto_approve_writes": True,
        },
    ).json()

    call_count = {"n": 0}

    async def fake_stream_llm_chat(**_kwargs):
        call_count["n"] += 1
        if call_count["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_write_1",
                    "name": "create_todo",
                    "arguments": {"title": "预约牙医复诊", "priority": 1},
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_write_secret",
                    "name": "create_todo",
                    "arguments": {"title": "记录密钥 sk-1234567890abcdefghij123456"},
                },
            )
        else:
            yield ("delta", "已帮你创建「预约牙医复诊」待办，含敏感密钥的条目已被安全拦截。")

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_llm_chat)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "帮我加个预约牙医复诊的待办"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    assert all(e[0] != "tool_approval_required" for e in events)
    tool_results = [e[1] for e in events if e[0] == "tool_result"]
    assert len(tool_results) == 2
    assert tool_results[0]["status"] == "ok"
    assert tool_results[1]["status"] == "error"
    assert "安全策略拦截" in str(tool_results[1]["result"].get("error", ""))

    todos = tc.get("/api/v1/todos", headers=HEADERS).json()
    assert any(t["title"] == "预约牙医复诊" for t in todos)


def test_agent_write_tool_interactive_approval_and_rejection(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)
    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={
            "title": "二次确认测试",
            "provider_id": prov_id,
            "agent_enabled": True,
            "auto_approve_writes": False,
        },
    ).json()

    from app.api import chat as chat_api
    from app.core.agent_tools import tool_approval_broker

    # --- Case 1: Reject write tool ---
    step = {"n": 0}

    async def fake_stream_reject(**_kwargs):
        step["n"] += 1
        if step["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_rej_1",
                    "name": "create_todo",
                    "arguments": {"title": "不应该被创建的待办"},
                },
            )
        else:
            yield ("delta", "好的，已按你的要求取消创建该待办。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_reject)

    def _reject_worker():
        for _ in range(50):
            pending = tool_approval_broker.list_for_conversation(conv["id"])
            if pending:
                apr_id = pending[0]["approval_id"]
                r = tc.post(
                    f"/api/v1/chat/conversations/{conv['id']}/tool-approvals/{apr_id}",
                    headers=HEADERS,
                    json={"decision": "reject", "auto_approve_writes": False},
                )
                assert r.status_code == 200
                return
            time.sleep(0.02)

    t1 = threading.Thread(target=_reject_worker, daemon=True)
    t1.start()
    resp1 = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "帮我加个待办"},
    )
    t1.join(timeout=5)
    assert resp1.status_code == 200
    evts1 = _parse_sse(resp1.text)
    assert any(e[0] == "tool_approval_required" for e in evts1)
    tr1 = [e[1] for e in evts1 if e[0] == "tool_result"][0]
    assert tr1["status"] == "rejected"
    assert tc.get("/api/v1/todos", headers=HEADERS).json() == []

    # --- Case 2: Approve write tool AND turn on auto_approve_writes for thread ---
    step2 = {"n": 0}

    async def fake_stream_approve(**_kwargs):
        step2["n"] += 1
        if step2["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_apr_1",
                    "name": "create_todo",
                    "arguments": {"title": "用户确认后的待办"},
                },
            )
        else:
            yield ("delta", "已确认并成功创建待办。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_approve)

    def _approve_worker():
        for _ in range(50):
            pending = tool_approval_broker.list_for_conversation(conv["id"])
            if pending:
                apr_id = pending[0]["approval_id"]
                r = tc.post(
                    f"/api/v1/chat/conversations/{conv['id']}/tool-approvals/{apr_id}",
                    headers=HEADERS,
                    json={"decision": "approve", "auto_approve_writes": True},
                )
                assert r.status_code == 200
                assert r.json()["auto_approve_writes"] is True
                return
            time.sleep(0.02)

    t2 = threading.Thread(target=_approve_worker, daemon=True)
    t2.start()
    resp2 = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "再帮我加个待办"},
    )
    t2.join(timeout=5)
    assert resp2.status_code == 200
    evts2 = _parse_sse(resp2.text)
    assert any(e[0] == "tool_approval_required" for e in evts2)
    tr2 = [e[1] for e in evts2 if e[0] == "tool_result"][0]
    assert tr2["status"] == "ok"

    todos = tc.get("/api/v1/todos", headers=HEADERS).json()
    assert any(t["title"] == "用户确认后的待办" for t in todos)

    convs = tc.get("/api/v1/chat/conversations", headers=HEADERS).json()
    refreshed = next(c for c in convs if c["id"] == conv["id"])
    assert refreshed["auto_approve_writes"] is True


def test_rich_domain_write_tools_investing_brief_software_business(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)

    # Verify all new write tools are registered with mode='write'
    catalog = {t["name"]: t["mode"] for t in tc.get("/api/v1/chat/tools", headers=HEADERS).json()}
    for wname in (
        "add_invest_asset",
        "create_invest_plan",
        "create_invest_flash",
        "generate_daily_brief",
        "add_software_item",
        "create_business_project",
        "update_business_project",
    ):
        assert catalog[wname] == "write"
    assert catalog["list_business_projects"] == "read"
    assert catalog["list_software_catalog"] == "read"

    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={
            "title": "丰富写入工具测试",
            "provider_id": prov_id,
            "agent_enabled": True,
            "auto_approve_writes": True,
        },
    ).json()

    step = {"n": 0}

    async def fake_stream_rich_tools(**kwargs):
        step["n"] += 1
        if step["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_inv_1",
                    "name": "add_invest_asset",
                    "arguments": {
                        "market": "US",
                        "symbol": "NVDA",
                        "name": "英伟达",
                        "group_type": "holding",
                        "sector_tags": ["AI", "算力"],
                        "core_thesis": "AI 算力龙头，CUDA 生态护城河稳固",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_inv_2",
                    "name": "add_invest_asset",
                    "arguments": {
                        "market": "CN_A",
                        "symbol": "600519",
                        "name": "贵州茅台",
                        "group_type": "watchlist",
                        "core_thesis": "高股息消费白马观察池",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_sw_1",
                    "name": "add_software_item",
                    "arguments": {
                        "name": "Raycast Pro",
                        "category": "productivity",
                        "platforms": ["mac"],
                        "billing_cycle": "yearly",
                        "price_amount": 96,
                        "price_currency": "USD",
                        "next_renewal_at": "2027-06-01",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_biz_1",
                    "name": "create_business_project",
                    "arguments": {
                        "title": "个人 AI 效率工作台 SaaS",
                        "stage": "validating",
                        "pain_point": "多工具割裂、缺乏长期记忆",
                        "monetization_model": "订阅制 + 本地私有化",
                        "next_action": "完成 10 位种子用户访谈",
                    },
                },
            )
        elif step["n"] == 2:
            # Second step: create plan, flash, generate daily brief
            yield (
                "tool_call",
                {
                    "id": "tc_pln_1",
                    "name": "create_invest_plan",
                    "arguments": {
                        "symbol": "NVDA",
                        "direction": "add",
                        "entry_logic": "回踩均线分批加仓",
                        "stop_loss_rule": "跌破前低 10% 止损",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_fl_1",
                    "name": "create_invest_flash",
                    "arguments": {
                        "title": "NVDA 数据中心订单超预期",
                        "content": "云厂商上调全年资本开支，英伟达 Blackwell 排产饱满。",
                        "sentiment": "bullish",
                        "ai_impact_analysis": "直接利好核心持仓 NVDA 业绩确定性。",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_br_1",
                    "name": "generate_daily_brief",
                    "arguments": {},
                },
            )
        else:
            yield (
                "delta",
                "已帮你完成持仓/观察池录入、交易计划、投研快讯、今日快报、常用软件与商业项目创建。",
            )

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_rich_tools)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "帮我录入持仓 NVDA、观察池茅台，加个软件和商业项目，并生成今日快报"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    results = [e[1] for e in events if e[0] == "tool_result"]
    assert len(results) == 7
    assert all(r["status"] == "ok" for r in results)

    # Verify DB records across all modules
    assets = tc.get("/api/v1/investing/assets", headers=HEADERS).json()
    assert any(a["symbol"] == "NVDA" and a["group_type"] == "holding" for a in assets)
    assert any(a["symbol"] == "600519" and a["group_type"] == "watchlist" for a in assets)

    plans = tc.get("/api/v1/investing/plans", headers=HEADERS).json()
    assert any(p["asset_symbol"] == "NVDA" and p["direction"] == "add" for p in plans)

    inv_events = tc.get("/api/v1/investing/events", headers=HEADERS).json()
    assert any("NVDA" in e["title"] and e["sentiment"] == "bullish" for e in inv_events)

    software_list = tc.get("/api/v1/software", headers=HEADERS).json()
    assert any(s["name"] == "Raycast Pro" and s["billing_cycle"] == "yearly" for s in software_list)
    reminders = tc.get("/api/v1/reminders", headers=HEADERS).json()
    assert any("Raycast Pro" in r["title"] for r in reminders)

    projects = tc.get("/api/v1/business/projects", headers=HEADERS).json()
    assert any(
        p["title"] == "个人 AI 效率工作台 SaaS" and p["stage"] == "validating"
        for p in projects
    )

    brief = tc.get("/api/v1/brief/today?refresh=false", headers=HEADERS).json()
    assert brief["morning_brief"] is not None


def test_agent_local_time_injection_and_tools_unsupported_fallback(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    prov_id = _enable_mock_provider(tc)
    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "降级与时间测试", "provider_id": prov_id, "agent_enabled": True},
    ).json()

    seen_calls: list[dict[str, Any]] = []

    async def fake_stream_no_tools(**kwargs):
        seen_calls.append(
            {
                "has_tools": kwargs.get("tools") is not None,
                "system_prompt": str(kwargs.get("system_prompt") or ""),
            }
        )
        if kwargs.get("tools") is not None:
            raise RuntimeError("HTTP 400: model does not support tools")
        yield ("delta", "已通过纯对话降级成功回答。")

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_no_tools)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "明天上午九点提醒我开会"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)

    # First attempt had tools & injected local time, second retried cleanly without tools
    assert len(seen_calls) == 2
    assert seen_calls[0]["has_tools"] is True
    assert "[当前本地时间]" in seen_calls[0]["system_prompt"]
    assert seen_calls[1]["has_tools"] is False

    meta_events = [e[1] for e in events if e[0] == "meta"]
    assert any(m.get("tools_fallback") is True for m in meta_events)
    done_events = [e[1] for e in events if e[0] == "done"]
    assert len(done_events) == 1
    assert "纯对话降级" in done_events[0]["message"]["content"]


