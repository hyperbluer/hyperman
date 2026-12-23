"""Phase 4 tests: UI Preferences (i18n/themes), Multi-Vendor LLM Config, and AI Chat Streaming."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_phase4_token_123456")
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


def test_ui_preferences_locale_and_theme(client):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    cfg = tc.get("/api/v1/settings", headers=headers).json()
    assert cfg["ui_locale"] == "zh-CN"
    assert cfg["ui_theme"] == "default"

    patched = tc.patch(
        "/api/v1/settings/preferences",
        headers=headers,
        json={"ui_locale": "zh-TW", "ui_theme": "scifi"},
    )
    assert patched.status_code == 200
    assert patched.json()["ui_locale"] == "zh-TW"
    assert patched.json()["ui_theme"] == "scifi"

    patched2 = tc.patch(
        "/api/v1/settings/preferences",
        headers=headers,
        json={"ui_locale": "en-US", "ui_theme": "cozy"},
    )
    assert patched2.status_code == 200
    assert patched2.json()["ui_locale"] == "en-US"
    assert patched2.json()["ui_theme"] == "cozy"

    patched3 = tc.patch(
        "/api/v1/settings/preferences",
        headers=headers,
        json={"ui_theme": "light"},
    )
    assert patched3.status_code == 200
    assert patched3.json()["ui_theme"] == "light"


def test_llm_providers_presets_secrets_and_custom(client):
    tc, _, fresh = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    presets = tc.get("/api/v1/llm/presets", headers=headers).json()
    vendors = {p["vendor"] for p in presets}
    assert vendors == {"deepseek", "glm", "qianwen", "chatgpt", "gemini", "claude", "custom"}
    for p in presets:
        assert len(p["default_models"]) == 2
        if p["vendor"] != "custom":
            assert p["docs_url"].startswith("https://")

    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    assert len(providers) == 6
    deepseek = next(p for p in providers if p["vendor"] == "deepseek")
    assert deepseek["has_api_key"] is False
    assert deepseek["is_enabled"] is False

    # Configure DeepSeek API key and enable it -> key stored in 0600 secret file & masked in API
    upd = tc.patch(
        f"/api/v1/llm/providers/{deepseek['id']}",
        headers=headers,
        json={"api_key": "sk-deepseek-secret-998877", "is_enabled": True, "is_default": True},
    )
    assert upd.status_code == 200
    body = upd.json()
    assert body["has_api_key"] is True
    assert body["api_key_masked"] == "sk-d****8877"
    assert "998877" not in json.dumps(body)
    assert body["is_enabled"] is True
    assert body["is_default"] is True

    secrets_path = fresh.llm_secrets_path
    assert secrets_path.exists()
    if os.name != "nt":
        assert stat.S_IMODE(secrets_path.stat().st_mode) == 0o600

    # Add custom API provider (e.g. Ollama / OpenRouter)
    created = tc.post(
        "/api/v1/llm/providers",
        headers=headers,
        json={
            "name": "Local Ollama",
            "vendor": "custom",
            "protocol": "openai_compatible",
            "base_url": "http://127.0.0.1:11434/v1",
            "models": ["qwen2.5:14b", "llama3.2"],
            "default_model": "qwen2.5:14b",
            "is_enabled": True,
        },
    )
    assert created.status_code == 201
    custom_id = created.json()["id"]

    # Delete custom provider
    deleted = tc.delete(f"/api/v1/llm/providers/{custom_id}", headers=headers)
    assert deleted.status_code == 204


def test_chat_streaming_model_switch_and_obsidian_export(client, monkeypatch: pytest.MonkeyPatch):
    tc, vault_dir, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    # Enable two providers (DeepSeek & Claude) to test mid-chat model switching
    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    cl = next(p for p in providers if p["vendor"] == "claude")

    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-test-ds-123456", "is_enabled": True, "is_default": True},
    )
    tc.patch(
        f"/api/v1/llm/providers/{cl['id']}",
        headers=headers,
        json={"api_key": "sk-ant-test-654321", "is_enabled": True},
    )

    from app.api import chat as chat_api

    async def fake_stream_llm_chat(**kwargs):
        model = kwargs["model"]
        yield ("reasoning", f"Thinking with {model}...")
        yield ("delta", f"Hello from {model}!")
        yield ("usage", {"prompt_tokens": 25, "completion_tokens": 12})

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_llm_chat)

    # 1. Create conversation (inherits default DeepSeek)
    conv = tc.post("/api/v1/chat/conversations", headers=headers, json={}).json()
    assert conv["provider_id"] == ds["id"]
    assert conv["model"] == "deepseek-flash"

    # 2. Stream Turn 1 with DeepSeek
    r1 = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=headers,
        json={"content": "帮我分析今天的投资计划"},
    )
    assert r1.status_code == 200
    assert "event: reasoning" in r1.text
    assert "Hello from deepseek-flash!" in r1.text
    assert "event: done" in r1.text

    # 3. Switch model mid-conversation to Claude and stream Turn 2
    r2 = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=headers,
        json={
            "content": "换 Claude 给第二个视角",
            "provider_id": cl["id"],
            "model": "claude-sonnet-5-5",
        },
    )
    assert r2.status_code == 200
    assert "Hello from claude-sonnet-5-5!" in r2.text

    msgs = tc.get(f"/api/v1/chat/conversations/{conv['id']}/messages", headers=headers).json()
    assert len(msgs) == 4
    assert msgs[1]["model"] == "deepseek-flash"
    assert msgs[1]["reasoning_content"] == "Thinking with deepseek-flash..."
    assert msgs[1]["completion_tokens"] == 12
    assert msgs[3]["model"] == "claude-sonnet-5-5"

    # 4. Export conversation to Obsidian
    exp = tc.post(f"/api/v1/chat/conversations/{conv['id']}/export-note", headers=headers)
    assert exp.status_code == 200
    assert (vault_dir / exp.json()["rel_path"]).exists()


def test_default_llm_bridge_for_inbox_clipper_and_investing(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    # Initially no active default LLM -> heuristic_only
    active0 = tc.get("/api/v1/llm/active-default", headers=headers).json()
    assert active0["configured"] is False
    assert active0["source"] == "heuristic_only"

    # Configure and enable DeepSeek as default
    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-bridge-test-8899", "is_enabled": True, "is_default": True},
    )

    active1 = tc.get("/api/v1/llm/active-default", headers=headers).json()
    assert active1["configured"] is True
    assert active1["source"] == "llm_provider"
    assert active1["vendor"] == "deepseek"
    assert active1["model"] == "deepseek-flash"

    # Mock stream_llm_chat to verify all 3 consumers call the configured default provider
    from app.core import llm_client

    seen_calls: list[dict] = []

    async def fake_stream(**kwargs):
        seen_calls.append(kwargs)
        user_msg = kwargs["messages"][0]["content"]
        if "Classify the following personal inbox capture" in user_msg:
            yield (
                "delta",
                '```json\n{"summary":"LLM分诊：周五前对接客户","suggested_type":"business",'
                '"suggested_payload":{"title":"对接客户","priority":1,"tags":["crm"]}}\n```',
            )
        elif "Evaluate the news event against the user's watchlist" in user_msg:
            yield (
                "delta",
                '{"matched_asset_ids":[],"sentiment":"bullish","relevance_score":88,'
                '"ai_impact_analysis":"LLM分析：算力资本开支超预期，利好上游供应链。"}',
            )
        else:
            yield (
                "delta",
                '{"summary":"• 要点1\\n• 要点2\\n• 要点3","tags":["ai","architecture"]}',
            )

    monkeypatch.setattr(llm_client, "stream_llm_chat", fake_stream)

    # 1. Inbox triage uses default LLM
    inb = tc.post(
        "/api/v1/inbox",
        headers=headers,
        json={"raw_content": "周五前要约张总聊新版本合作报价", "auto_triage": True},
    )
    assert inb.status_code == 201
    assert inb.json()["ai_summary"] == "LLM分诊：周五前对接客户"
    assert inb.json()["ai_suggested_type"] == "business"

    # 2. Investing event analysis uses default LLM
    tc.post(
        "/api/v1/investing/assets",
        headers=headers,
        json={"market": "US", "symbol": "NVDA", "name": "英伟达", "group_type": "holding"},
    )
    evt = tc.post(
        "/api/v1/investing/events",
        headers=headers,
        json={
            "title": "北美云厂商上调 AI 资本开支指引",
            "content": "主要云厂商宣布下一财年 GPU 采购大幅增长。",
            "source": "manual",
        },
    )
    assert evt.status_code == 201
    assert evt.json()["relevance_score"] == 88
    assert "LLM分析" in evt.json()["ai_impact_analysis"]

    # 3. Clipper summarize uses default LLM
    import asyncio

    from app.core.ai_router import summarize_clipped_article

    summary, tags = asyncio.run(summarize_clipped_article("AI Agent Design", "Long article body"))
    assert "要点1" in summary
    assert tags == ["ai", "architecture"]
    assert len(seen_calls) == 3
    assert all(c["model"] == "deepseek-flash" for c in seen_calls)


def test_llm_fetch_models_quota_and_usage_history(client, monkeypatch: pytest.MonkeyPatch):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    from app.api import chat as chat_api
    from app.api import llm as llm_api
    from app.core import llm_client

    # 1. Mock remote model discovery (both stateless & provider with unsaved draft overrides)
    seen_fetch: list[dict] = []

    async def fake_fetch_models(**kwargs):
        seen_fetch.append(kwargs)
        return {
            "ok": True,
            "models": ["deepseek-chat", "deepseek-reasoner", "deepseek-v3-0324"],
            "error": None,
        }

    monkeypatch.setattr(llm_api, "fetch_provider_models", fake_fetch_models)

    stateless = tc.post(
        "/api/v1/llm/fetch-models",
        headers=headers,
        json={
            "protocol": "openai_compatible",
            "base_url": "https://api.example.com/v1",
            "api_key": "sk-unsaved-draft-key",
        },
    )
    assert stateless.status_code == 200
    assert stateless.json()["ok"] is True
    assert "deepseek-v3-0324" in stateless.json()["models"]
    assert seen_fetch[-1]["api_key"] == "sk-unsaved-draft-key"

    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")

    draft_fetch = tc.post(
        f"/api/v1/llm/providers/{ds['id']}/fetch-models",
        headers=headers,
        json={"api_key": "sk-override-before-save"},
    )
    assert draft_fetch.status_code == 200
    assert len(draft_fetch.json()["models"]) == 3
    assert seen_fetch[-1]["api_key"] == "sk-override-before-save"

    # Save chosen models + per-provider quota
    upd = tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={
            "api_key": "sk-deepseek-usage-key-1234",
            "models": ["deepseek-v3-0324", "deepseek-reasoner"],
            "default_model": "deepseek-v3-0324",
            "is_enabled": True,
            "is_default": True,
            "extra": {"quota_monthly_tokens": 1000, "quota_monthly_usd": 1.0},
        },
    )
    assert upd.status_code == 200
    assert upd.json()["default_model"] == "deepseek-v3-0324"

    # 2. Configure global quota (tight limit to trigger alert_triggered)
    q_put = tc.put(
        "/api/v1/llm/quota",
        headers=headers,
        json={
            "monthly_token_limit": 200,
            "monthly_budget_usd": 5.0,
            "daily_call_limit": 10,
            "alert_threshold_pct": 50,
            "usd_to_cny_rate": 7.2,
        },
    )
    assert q_put.status_code == 200
    assert q_put.json()["monthly_token_limit"] == 200

    # 3. Trigger AI Chat turn + Internal AI calls (Inbox triage & Investing analysis)
    async def fake_stream(**kwargs):
        user_msg = kwargs["messages"][-1]["content"]
        if "Classify the following personal inbox capture" in user_msg:
            # Omit usage to verify local token estimation fallback
            yield (
                "delta",
                '{"summary":"整理周报","suggested_type":"todo",'
                '"suggested_payload":{"title":"整理周报","priority":2,"tags":["work"]}}',
            )
        else:
            yield ("delta", "这是来自 AI 对话的回复内容。")
            yield ("usage", {"prompt_tokens": 120, "completion_tokens": 60})

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream)
    monkeypatch.setattr(llm_client, "stream_llm_chat", fake_stream)

    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=headers,
        json={"title": "用量测试会话"},
    ).json()
    r_chat = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=headers,
        json={"content": "请总结本周重点"},
    )
    assert r_chat.status_code == 200

    r_inbox = tc.post(
        "/api/v1/inbox",
        headers=headers,
        json={"raw_content": "周五下班前提交研发周报", "auto_triage": True},
    )
    assert r_inbox.status_code == 201

    # 4. Verify Usage Summary (quota progress, alert, feature breakdown, provider quota)
    summary = tc.get("/api/v1/llm/usage/summary?days=30", headers=headers).json()
    assert summary["today"]["calls"] == 2
    assert summary["month"]["total_tokens"] >= 180
    assert summary["quota_status"]["token_used_pct"] >= 90.0
    assert summary["quota_status"]["alert_triggered"] is True
    feat_map = {f["feature"]: f for f in summary["by_feature"]}
    assert "chat" in feat_map
    assert "inbox_triage" in feat_map
    assert feat_map["chat"]["total_tokens"] == 180
    # Inbox triage omitted upstream usage -> automatically estimated > 0
    assert feat_map["inbox_triage"]["total_tokens"] > 0
    ds_prov = next(p for p in summary["by_provider"] if p["provider_id"] == ds["id"])
    assert ds_prov["quota_monthly_tokens"] == 1000

    # 5. Verify Call Logs filtering (all / chat / internal_all / search)
    all_logs = tc.get("/api/v1/llm/usage/logs", headers=headers).json()
    assert all_logs["total"] == 2
    chat_logs = tc.get("/api/v1/llm/usage/logs?feature=chat", headers=headers).json()
    assert chat_logs["total"] == 1
    assert chat_logs["items"][0]["conversation_id"] == conv["id"]
    assert chat_logs["items"][0]["tokens_estimated"] is False
    internal_logs = tc.get("/api/v1/llm/usage/logs?feature=internal_all", headers=headers).json()
    assert internal_logs["total"] == 1
    assert internal_logs["items"][0]["feature"] == "inbox_triage"
    assert internal_logs["items"][0]["tokens_estimated"] is True
    assert "sk-deepseek" not in json.dumps(all_logs)

    # 6. Clear logs works cleanly
    cleared = tc.delete("/api/v1/llm/usage/logs", headers=headers).json()
    assert cleared["deleted"] == 2


def test_llm_auto_failover_and_cooldown(client, monkeypatch: pytest.MonkeyPatch):
    import asyncio

    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    cl = next(p for p in providers if p["vendor"] == "claude")

    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-ds-failover-111", "is_enabled": True, "is_default": True},
    )
    tc.patch(
        f"/api/v1/llm/providers/{cl['id']}",
        headers=headers,
        json={"api_key": "sk-ant-failover-222", "is_enabled": True},
    )

    # 1. Verify GET/PUT failover policy endpoint
    fo_get = tc.get("/api/v1/llm/failover", headers=headers)
    assert fo_get.status_code == 200
    assert fo_get.json()["config"]["auto_failover"] is True
    assert len(fo_get.json()["candidates"]) >= 2

    fo_put = tc.put(
        "/api/v1/llm/failover",
        headers=headers,
        json={
            "auto_failover": True,
            "failover_in_chat": True,
            "attempt_timeout_sec": 20,
            "cooldown_sec": 120,
        },
    )
    assert fo_put.status_code == 200
    assert fo_put.json()["config"]["attempt_timeout_sec"] == 20
    assert fo_put.json()["config"]["cooldown_sec"] == 120

    # 2. Primary fails (TimeoutError) -> automatically switches to Claude
    from app.core import llm_client

    called_models: list[str] = []

    async def flaky_stream(**kwargs):
        called_models.append(kwargs["model"])
        if kwargs["model"] == "deepseek-flash":
            raise TimeoutError("simulated timeout")
        yield ("delta", '{"ok": true, "note": "from-fallback"}')

    monkeypatch.setattr(llm_client, "stream_llm_chat", flaky_stream)

    res1 = asyncio.run(
        llm_client.complete_default_llm_json(
            system_prompt="Return JSON",
            user_prompt="ping 1",
            feature="study_tutor",
        )
    )
    assert res1 is not None
    parsed1, cfg1 = res1
    assert parsed1["note"] == "from-fallback"
    assert cfg1["model"] == "claude-sonnet-5-5"
    assert "deepseek-flash" in str(cfg1.get("failover_from") or "")
    assert called_models == ["deepseek-flash", "claude-sonnet-5-5"]

    # 3. Second failure puts deepseek-flash into cooldown so third call skips it first
    res2 = asyncio.run(
        llm_client.complete_default_llm_json(
            system_prompt="Return JSON",
            user_prompt="ping 2",
            feature="study_tutor",
        )
    )
    assert res2 is not None
    fo_after = tc.get("/api/v1/llm/failover", headers=headers).json()
    ds_cand = next(c for c in fo_after["candidates"] if c["model"] == "deepseek-flash")
    assert ds_cand["cooled_down"] is True
    assert ds_cand["cooldown_remaining_sec"] > 0

    called_models.clear()
    res3 = asyncio.run(
        llm_client.complete_default_llm_json(
            system_prompt="Return JSON",
            user_prompt="ping 3",
            feature="study_tutor",
        )
    )
    assert res3 is not None
    assert called_models == ["claude-sonnet-5-5"]

    # 4. Reset cooldown restores primary to healthy
    reset = tc.post("/api/v1/llm/failover/reset-cooldown", headers=headers).json()
    assert all(not c["cooled_down"] for c in reset["candidates"])


def test_chat_pre_stream_failover_and_context_compaction(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    cl = next(p for p in providers if p["vendor"] == "claude")

    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-ds-chat-111", "is_enabled": True, "is_default": True},
    )
    tc.patch(
        f"/api/v1/llm/providers/{cl['id']}",
        headers=headers,
        json={"api_key": "sk-ant-chat-222", "is_enabled": True},
    )

    from app.api import chat as chat_api
    from app.core import llm_client

    # 1. Pre-stream failover in AI Chat
    seen_chat_calls: list[dict] = []

    async def chat_failover_stream(**kwargs):
        seen_chat_calls.append(kwargs)
        if kwargs["model"] == "deepseek-flash":
            raise RuntimeError("upstream 504 gateway timeout")
        yield ("delta", f"Recovered via {kwargs['model']}")
        yield ("usage", {"prompt_tokens": 30, "completion_tokens": 10})

    monkeypatch.setattr(chat_api, "stream_llm_chat", chat_failover_stream)

    conv = tc.post("/api/v1/chat/conversations", headers=headers, json={}).json()
    r1 = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=headers,
        json={"content": "第一轮测试预流式切换"},
    )
    assert r1.status_code == 200
    assert "failover_from" in r1.text
    assert "Recovered via claude-sonnet-5-5" in r1.text

    msgs = tc.get(f"/api/v1/chat/conversations/{conv['id']}/messages", headers=headers).json()
    assert len(msgs) == 2
    assert msgs[1]["model"] == "claude-sonnet-5-5"

    # 2. Add 3 more turns (total 8 messages) and manually compact context
    async def normal_stream(**kwargs):
        seen_chat_calls.append(kwargs)
        first_msg = str(kwargs.get("messages", [{}])[0].get("content", ""))
        if "压缩摘要" in first_msg or "新增待压缩" in first_msg:
            yield ("delta", '{"summary": "核心摘要：用户测试了故障切换并讨论了前两轮方案。"}')
            return
        yield ("delta", "收到，继续推进。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", normal_stream)
    monkeypatch.setattr(llm_client, "stream_llm_chat", normal_stream)

    for idx in range(2, 5):
        r = tc.post(
            f"/api/v1/chat/conversations/{conv['id']}/stream",
            headers=headers,
            json={"content": f"第 {idx} 轮讨论细节", "provider_id": cl["id"]},
        )
        assert r.status_code == 200

    compact = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/compact",
        headers=headers,
    )
    assert compact.status_code == 200
    cdata = compact.json()
    assert cdata["compacted"] is True
    assert cdata["compacted_messages"] == 2
    assert cdata["kept_recent_messages"] == 6
    assert "核心摘要" in (cdata["context_summary"] or "")

    # 3. Subsequent chat turn injects context_summary in system_prompt and skips compacted msgs
    seen_chat_calls.clear()
    r_after = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=headers,
        json={"content": "基于前面总结给出下一步", "provider_id": cl["id"]},
    )
    assert r_after.status_code == 200
    assert len(seen_chat_calls) == 1
    sent = seen_chat_calls[0]
    assert "核心摘要" in (sent.get("system_prompt") or "")
    # 6 kept recent + 1 new user message = 7 messages (older 2 compacted messages excluded)
    assert len(sent["messages"]) == 7
    assert all("第一轮测试预流式切换" not in m["content"] for m in sent["messages"])

    # 4. K12 smart relevant-snippet selection picks matching paragraph & strips header noise
    from app.core.study_engine import _extract_query_keywords, _select_relevant_material_excerpt

    sample_doc = (
        "姓名：____  班级：____\n"
        "[第1页]\n"
        "第一段：基础口算题 1+1=2，2+3=5，反复练习加法口诀。\n\n"
        + ("无关填充段落 " * 60)
        + "\n\n"
        "重点段：绝对值的几何意义与数轴动点综合应用题，求 |a-2|+|b+3| 的最小值。"
    )
    kws = _extract_query_keywords("绝对值最小值", "数轴动点")
    excerpt = _select_relevant_material_excerpt(sample_doc, kws, budget=240)
    assert "绝对值的几何意义" in excerpt
    assert "姓名：" not in excerpt


def test_local_proxy_cloud_model_cost_and_backfill(client):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    from app.core.ids import new_ulid, utc_now_iso
    from app.core.llm_client import estimate_cost_usd
    from app.db.database import get_session_factory
    from app.db.models import LlmUsageLog

    # 1. Local Ollama model stays $0, while local proxy forwarding to cloud GPT model is priced
    ollama_cost = estimate_cost_usd(
        model="qwen3:14b",
        vendor="custom",
        base_url="http://127.0.0.1:11434/v1",
        prompt_tokens=2000,
        completion_tokens=500,
    )
    assert ollama_cost == 0.0

    proxy_cloud_cost = estimate_cost_usd(
        model="chatgpt/gpt-6.1-terra",
        vendor="custom",
        base_url="http://127.0.0.1:3425/v1",
        prompt_tokens=2000,
        completion_tokens=500,
    )
    assert proxy_cloud_cost > 0.0

    # 2. Existing historical 0-cost log for local-proxy cloud model is auto-backfilled on summary
    prov = tc.post(
        "/api/v1/llm/providers",
        headers=headers,
        json={
            "name": "Local Gateway",
            "vendor": "custom",
            "protocol": "openai_compatible",
            "base_url": "http://127.0.0.1:3425/v1",
            "models": ["chatgpt/gpt-6.1-terra"],
            "default_model": "chatgpt/gpt-6.1-terra",
            "is_enabled": True,
        },
    ).json()

    factory = get_session_factory()
    with factory() as sess:
        sess.add(
            LlmUsageLog(
                id=new_ulid("lmu"),
                feature="study_tutor",
                provider_id=prov["id"],
                provider_name="Local Gateway",
                vendor="custom",
                model="chatgpt/gpt-6.1-terra",
                status="ok",
                prompt_tokens=5000,
                completion_tokens=1500,
                total_tokens=6500,
                tokens_estimated=0,
                estimated_cost_usd=0.0,
                created_at=utc_now_iso(),
            )
        )
        sess.commit()

    summary = tc.get("/api/v1/llm/usage/summary?days=30", headers=headers).json()
    assert summary["month"]["estimated_cost_usd"] > 0.0
    assert summary["period"]["estimated_cost_usd"] > 0.0


def test_costs_multicurrency_chat_bots_and_feature_routing(
    client, monkeypatch: pytest.MonkeyPatch
):
    import asyncio

    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    # 1. Cost ledger multi-currency summary (CNY / USD / HKD)
    tc.post(
        "/api/v1/costs",
        headers=headers,
        json={"category": "ai_api", "title": "API Topup", "amount": 100.0, "currency": "USD"},
    )
    sum_cny = tc.get("/api/v1/costs/summary?currency=CNY", headers=headers).json()
    sum_usd = tc.get("/api/v1/costs/summary?currency=USD", headers=headers).json()
    sum_hkd = tc.get("/api/v1/costs/summary?currency=HKD", headers=headers).json()
    assert sum_cny["currency"] == "CNY"
    assert sum_usd["currency"] == "USD"
    assert sum_hkd["currency"] == "HKD"
    assert sum_usd["total_out"] == 100.0
    assert sum_cny["total_out"] > 700.0
    assert sum_hkd["total_out"] > 750.0

    # 2. Built-in Chat Role Bots (list, edit initial context, reset)
    bots = tc.get("/api/v1/chat/bots", headers=headers).json()
    assert {b["id"] for b in bots} == {"k12_teacher", "invest_advisor", "mind_mentor"}
    orig_k12_prompt = next(b["system_prompt"] for b in bots if b["id"] == "k12_teacher")

    upd_bot = tc.put(
        "/api/v1/chat/bots/k12_teacher",
        headers=headers,
        json={
            "name": "初一数学老师",
            "system_prompt": "只用初一数学课内方法分步引导，严禁超纲。",
            "temperature": 0.3,
        },
    )
    assert upd_bot.status_code == 200
    assert upd_bot.json()["name"] == "初一数学老师"
    assert "严禁超纲" in upd_bot.json()["system_prompt"]

    reset_bot = tc.post("/api/v1/chat/bots/k12_teacher/reset", headers=headers)
    assert reset_bot.status_code == 200
    assert reset_bot.json()["system_prompt"] == orig_k12_prompt

    # 3. Per-module AI routing (toggle off & bind specific enabled model)
    providers = tc.get("/api/v1/llm/providers", headers=headers).json()
    ds = next(p for p in providers if p["vendor"] == "deepseek")
    cl = next(p for p in providers if p["vendor"] == "claude")
    tc.patch(
        f"/api/v1/llm/providers/{ds['id']}",
        headers=headers,
        json={"api_key": "sk-ds-route-111", "is_enabled": True, "is_default": True},
    )
    tc.patch(
        f"/api/v1/llm/providers/{cl['id']}",
        headers=headers,
        json={"api_key": "sk-ant-route-222", "is_enabled": True},
    )

    routes = tc.put(
        "/api/v1/llm/feature-routing",
        headers=headers,
        json={
            "routes": [
                {"feature": "inbox_triage", "enabled": False, "provider_id": None, "model": None},
                {
                    "feature": "invest_analysis",
                    "enabled": True,
                    "provider_id": cl["id"],
                    "model": "claude-opus-5-5",
                },
            ]
        },
    )
    assert routes.status_code == 200
    rmap = {r["feature"]: r for r in routes.json()}
    assert rmap["inbox_triage"]["effective_mode"] == "disabled"
    assert rmap["invest_analysis"]["effective_mode"] == "pinned"
    assert rmap["invest_analysis"]["effective_model"] == "claude-opus-5-5"

    from app.core import llm_client

    seen_models: list[str] = []

    async def fake_stream(**kwargs):
        seen_models.append(kwargs["model"])
        yield ("delta", '{"ok": true}')

    monkeypatch.setattr(llm_client, "stream_llm_chat", fake_stream)

    # Disabled feature skips LLM completely
    res_disabled = asyncio.run(
        llm_client.complete_default_llm_json(
            system_prompt="Return JSON",
            user_prompt="hello",
            feature="inbox_triage",
        )
    )
    assert res_disabled is None
    assert seen_models == []

    # Pinned feature invokes pinned model instead of global default
    res_pinned = asyncio.run(
        llm_client.complete_default_llm_json(
            system_prompt="Return JSON",
            user_prompt="hello",
            feature="invest_analysis",
        )
    )
    assert res_pinned is not None
    assert res_pinned[1]["model"] == "claude-opus-5-5"
    assert seen_models == ["claude-opus-5-5"]


def test_llm_stateless_connection_test_endpoint(client, monkeypatch: pytest.MonkeyPatch):
    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase4_token_123456"}

    from app.core import llm_client

    async def fake_stream(**kwargs):
        assert kwargs["base_url"] == "https://api.custom-gateway.test/v1"
        assert kwargs["model"] == "my-custom-model"
        assert kwargs["api_key"] == "sk-custom-test-123"
        yield ("delta", "OK")

    monkeypatch.setattr(llm_client, "stream_llm_chat", fake_stream)

    resp = tc.post(
        "/api/v1/llm/test-connection",
        headers=headers,
        json={
            "protocol": "openai_compatible",
            "base_url": "https://api.custom-gateway.test/v1/",
            "api_key": "sk-custom-test-123",
            "model": "my-custom-model",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["ok"] is True
    assert body["provider_id"] == "draft"
    assert body["model"] == "my-custom-model"
    assert body["reply_preview"] == "OK"
