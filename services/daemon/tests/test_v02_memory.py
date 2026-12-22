"""v0.2.0 Milestone 2 tests: Long-Term Memory CRUD, FTS5, Obsidian Sync & Chat Injection."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v02_mem_token_123456")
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


HEADERS = {"Authorization": "Bearer hm_v02_mem_token_123456"}


def test_memory_crud_dedup_sanitizer_and_obsidian_sync(client):
    tc, vault_dir, _ = client

    # Create memory
    r1 = tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={
            "category": "profile",
            "content": "孩子目前小学五年级，数学应用题需要重点巩固",
            "tags": ["k12", "math"],
            "importance": 5,
            "pinned": True,
        },
    )
    assert r1.status_code == 201
    m1 = r1.json()
    assert m1["pinned"] is True
    assert m1["importance"] == 5

    # Exact duplicate should update instead of creating a second row
    r_dup = tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={
            "category": "profile",
            "content": "孩子目前小学五年级，数学应用题需要重点巩固",
            "tags": ["study"],
            "importance": 4,
        },
    )
    assert r_dup.status_code == 201
    assert r_dup.json()["id"] == m1["id"]
    assert set(r_dup.json()["tags"]) == {"k12", "math", "study"}

    # Secret rejection
    r_sec = tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={
            "category": "fact",
            "content": "我的 API key 是 sk-1234567890abcdefghijklmnop",
        },
    )
    assert r_sec.status_code == 422

    # Search via FTS / LIKE
    found = tc.get("/api/v1/memories?q=五年级", headers=HEADERS).json()
    assert len(found) == 1
    assert found[0]["id"] == m1["id"]

    # Update & Pin toggle
    patched = tc.patch(
        f"/api/v1/memories/{m1['id']}",
        headers=HEADERS,
        json={"importance": 4, "pinned": True},
    )
    assert patched.status_code == 200
    assert patched.json()["importance"] == 4

    # Sync to Obsidian Hyperman/Memory.md
    sync_resp = tc.post("/api/v1/memories/sync-obsidian", headers=HEADERS)
    assert sync_resp.status_code == 200
    sync_data = sync_resp.json()
    assert sync_data["ok"] is True
    assert sync_data["memory_count"] == 1
    md_file = vault_dir / sync_data["rel_path"]
    assert md_file.is_file()
    md_text = md_file.read_text(encoding="utf-8")
    assert "小学五年级" in md_text
    assert m1["id"] in md_text

    # Delete memory
    del_resp = tc.delete(f"/api/v1/memories/{m1['id']}", headers=HEADERS)
    assert del_resp.status_code == 204
    assert tc.get("/api/v1/memories", headers=HEADERS).json() == []


def test_core_memory_injected_into_agent_chat_and_memory_tools(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _, _ = client
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-mem-key-1234567890"},
    )

    # Seed a pinned rule memory
    tc.post(
        "/api/v1/memories",
        headers=HEADERS,
        json={
            "category": "rule",
            "content": "回答始终先给结论，再用要点展开",
            "importance": 5,
            "pinned": True,
        },
    )

    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={
            "title": "记忆测试",
            "provider_id": prov["id"],
            "agent_enabled": True,
            "auto_approve_writes": True,
        },
    ).json()

    captured_system_prompts: list[str] = []
    step = {"n": 0}

    async def fake_stream_llm_chat(**kwargs):
        step["n"] += 1
        captured_system_prompts.append(str(kwargs.get("system_prompt") or ""))
        if step["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_mem_save_1",
                    "name": "save_memory",
                    "arguments": {
                        "category": "preference",
                        "content": "偏好价值投资，注重低回撤与安全边际",
                        "importance": 4,
                    },
                },
            )
        else:
            yield ("delta", "好的，已记住你的价值投资偏好。")

    from app.api import chat as chat_api

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream_llm_chat)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/stream",
        headers=HEADERS,
        json={"content": "记住我偏好价值投资，注重低回撤和安全边际"},
    )
    assert resp.status_code == 200
    assert any("回答始终先给结论" in sp for sp in captured_system_prompts)

    all_mems = tc.get("/api/v1/memories", headers=HEADERS).json()
    assert any("价值投资" in m["content"] for m in all_mems)
