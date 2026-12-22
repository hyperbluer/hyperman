"""v0.2.0 Milestone 3 tests: Episodic Memory, RRF Hybrid Semantic Search & WeChat Agent."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v02_m3_token_123456")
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


HEADERS = {"Authorization": "Bearer hm_v02_m3_token_123456"}


def test_episodes_crud_and_hybrid_search_with_and_without_vectors(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-emb-key-1234567890"},
    )

    # Seed long-term memory + episodic memory
    m_resp = tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={
            "category": "preference",
            "content": "偏好使用本地 SQLite 与轻量工具链，避免重型依赖",
            "importance": 4,
        },
    )
    assert m_resp.status_code == 201

    ep_resp = tc.post(
        "/api/v1/memories/episodes",
        headers=HEADERS,
        json={
            "title": "Hyperman v0.2.0 架构评审结论",
            "summary": "确定采用三层记忆方案，所有写入工具默认二次确认。",
            "decisions": ["所有写入工具默认二次确认"],
            "tags": ["v0.2.0", "architecture"],
        },
    )
    assert ep_resp.status_code == 201
    ep_id = ep_resp.json()["id"]

    # 1. Pure FTS5 hybrid search (embedding disabled by default)
    s1 = tc.get("/api/v1/memories/hybrid-search?q=二次确认", headers=HEADERS)
    assert s1.status_code == 200
    d1 = s1.json()
    assert d1["used_vector"] is False
    assert any(r["entity_type"] == "episode" and r["entity_id"] == ep_id for r in d1["results"])

    # 2. Enable embedding & mock vector generator -> RRF hybrid search!
    cfg_resp = tc.put(
        "/api/v1/memories/embedding-config",
        headers=HEADERS,
        json={"enabled": True, "provider_id": prov["id"], "model": "text-embedding-3-small"},
    )
    assert cfg_resp.status_code == 200
    assert cfg_resp.json()["enabled"] is True

    from app.core import embeddings as emb_module

    async def fake_request_embedding(**kwargs):
        txt = str(kwargs.get("input_text") or "")
        if "SQLite" in txt or "轻量" in txt or "架构" in txt:
            return [0.9, 0.1, 0.0, 0.0]
        return [0.1, 0.9, 0.0, 0.0]

    monkeypatch.setattr(emb_module, "request_embedding_vector", fake_request_embedding)

    reidx = tc.post("/api/v1/memories/reindex-vectors", headers=HEADERS)
    assert reidx.status_code == 200
    assert reidx.json()["indexed"] == 2

    # Query with semantic match (even without exact FTS keyword!)
    s2 = tc.get("/api/v1/memories/hybrid-search?q=轻量存储架构", headers=HEADERS)
    assert s2.status_code == 200
    d2 = s2.json()
    assert d2["used_vector"] is True
    assert len(d2["results"]) >= 1
    assert any(r["retrieval_mode"] in {"vector", "hybrid"} for r in d2["results"])

    # Delete episode
    del_ep = tc.delete(f"/api/v1/memories/episodes/{ep_id}", headers=HEADERS)
    assert del_ep.status_code == 204


@pytest.mark.asyncio
async def test_wechat_memory_and_personal_agent_ask(client, monkeypatch: pytest.MonkeyPatch):
    tc, _, _ = client
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-wx-key-1234567890"},
    )

    from app.core import wechat_clawbot as wx_module

    # 1. /记住 & /记忆
    r_save = await wx_module.wechat_clawbot.process_user_command("/记住 每天早上 8 点半喝美式咖啡")
    assert "已记住" in r_save
    r_list = await wx_module.wechat_clawbot.process_user_command("/记忆 美式咖啡")
    assert "美式咖啡" in r_list

    # 2. /ask calls Personal Agent with read tool + long-term memory
    step = {"n": 0}

    async def fake_wx_stream(**kwargs):
        step["n"] += 1
        assert "美式咖啡" in str(kwargs.get("system_prompt") or "")
        if step["n"] == 1:
            yield ("tool_call", {"id": "tc_wx_1", "name": "get_today_brief", "arguments": {}})
        else:
            yield ("delta", "今天暂无高优待办，记得 8 点半喝杯美式咖啡开启一天！")

    monkeypatch.setattr(wx_module, "stream_llm_chat", fake_wx_stream)

    r_ask = await wx_module.wechat_clawbot.process_user_command("/ask 今天有什么安排？")
    assert "美式咖啡" in r_ask
    assert r_ask.startswith("🤖 ")
