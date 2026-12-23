"""v0.3.0 P1 tests: Chat Docs & RAG, Personal Skills, Speech STT & WeChat Voice Agent."""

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
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v030_p1_token_123456")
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


HEADERS = {"Authorization": "Bearer hm_v030_p1_token_123456"}


def _enable_mock_provider(tc: TestClient) -> str:
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    resp = tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-v030p1-key-1234567890"},
    )
    assert resp.status_code == 200
    return prov["id"]


def _parse_sse(raw_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    cur_event = "message"
    for line in raw_text.splitlines():
        if line.startswith("event:"):
            cur_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            payload = line.split(":", 1)[1].strip()
            try:
                events.append((cur_event, json.loads(payload)))
            except json.JSONDecodeError:
                pass
    return events


# --- P1-1: Chat Document Attachments (Strategy A) & Knowledge Notes Semantic RAG ---


def test_chat_document_extract_and_strategy_a_persistence(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _vault, _settings_obj = client
    _enable_mock_provider(tc)

    # 1. Unsupported extension rejected with 400
    bad = tc.post(
        "/api/v1/chat/extract-document",
        headers=HEADERS,
        files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad.status_code == 400

    # 2. Markdown extraction succeeds
    doc_body = "# Q3 采购协议\n总价 185,000 元，交付周期 15 个工作日，违约金 5%。"
    ok = tc.post(
        "/api/v1/chat/extract-document",
        headers=HEADERS,
        files={"file": ("contract_q3.md", doc_body.encode("utf-8"), "text/markdown")},
    )
    assert ok.status_code == 200
    extracted = ok.json()
    assert extracted["filename"] == "contract_q3.md"
    assert extracted["file_ext"] == ".md"
    assert "185,000" in extracted["extracted_text"]

    # 3. Chat stream injects raw text to LLM, persists ONLY lightweight summary in SQLite
    conv_id = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "文档审阅"},
    ).json()["id"]

    seen_messages: list[dict] = []

    from app.api import chat as chat_api

    async def fake_stream(**kwargs):
        seen_messages.extend(kwargs.get("messages") or [])
        yield ("delta", "该协议总价 185,000 元，违约金条款为 5%。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_stream)

    stream_resp = tc.post(
        f"/api/v1/chat/conversations/{conv_id}/stream",
        headers=HEADERS,
        json={
            "content": "请总结核心条款",
            "agent_enabled": False,
            "attachments": [
                {
                    "filename": extracted["filename"],
                    "content": extracted["extracted_text"],
                    "char_count": extracted["char_count"],
                }
            ],
        },
    )
    assert stream_resp.status_code == 200
    events = _parse_sse(stream_resp.text)
    assert any(ev == "done" for ev, _ in events)

    # LLM prompt received the full document block
    user_llm_msg = seen_messages[-1]["content"]
    assert "<attached_document" in user_llm_msg
    assert "185,000" in user_llm_msg

    # Persisted ChatMessage does NOT store raw document body (Strategy A)
    msgs = tc.get(f"/api/v1/chat/conversations/{conv_id}/messages", headers=HEADERS).json()
    saved_user = next(m for m in msgs if m["role"] == "user")
    assert "[附件文档: contract_q3.md" in saved_user["content"]
    assert "违约金 5%" not in saved_user["content"]


def test_obsidian_semantic_rag_and_chat_citations(client, monkeypatch: pytest.MonkeyPatch):
    tc, _vault, _settings_obj = client
    prov_id = _enable_mock_provider(tc)

    # Create a knowledge note via Obsidian API
    note_resp = tc.post(
        "/api/v1/obsidian/docs",
        headers=HEADERS,
        json={
            "subdir": "Clients",
            "title": "王总企业版年度报价单",
            "body": "客户王总华东区年度部署报价：标准版 12.8 万元，含一年驻场运维支持。",
        },
    )
    assert note_resp.status_code == 201
    doc_id = note_resp.json()["id"]

    # Enable embedding & mock vector generator
    tc.put(
        "/api/v1/memories/embedding-config",
        headers=HEADERS,
        json={"enabled": True, "provider_id": prov_id, "model": "text-embedding-3-small"},
    )

    from app.core import embeddings as emb_module

    async def fake_embed(**kwargs):
        txt = str(kwargs.get("input_text") or "")
        if "报价" in txt or "王总" in txt or "价格" in txt:
            return [0.95, 0.05, 0.0, 0.0]
        return [0.05, 0.95, 0.0, 0.0]

    monkeypatch.setattr(emb_module, "request_embedding_vector", fake_embed)

    reidx = tc.post("/api/v1/obsidian/reindex-vectors", headers=HEADERS)
    assert reidx.status_code == 200
    assert reidx.json()["indexed"] >= 1

    # Semantic search hits note even with synonym query
    sem = tc.get("/api/v1/obsidian/semantic-search?q=上次聊的报价单价格", headers=HEADERS)
    assert sem.status_code == 200
    sem_data = sem.json()
    assert sem_data["used_vector"] is True
    assert any(r["entity_id"] == doc_id for r in sem_data["results"])

    # Chat stream with rag_enabled=True injects note into system prompt and returns rag_sources
    conv_id = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "知识库问答"},
    ).json()["id"]

    captured_sys: dict[str, str] = {}
    from app.api import chat as chat_api

    async def fake_rag_stream(**kwargs):
        captured_sys["prompt"] = str(kwargs.get("system_prompt") or "")
        yield ("delta", "根据《王总企业版年度报价单》，报价为 12.8 万元。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_rag_stream)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv_id}/stream",
        headers=HEADERS,
        json={"content": "王总的报价单是多少钱？", "agent_enabled": False, "rag_enabled": True},
    )
    assert resp.status_code == 200
    assert "12.8 万元" in captured_sys["prompt"]
    events = _parse_sse(resp.text)
    meta_events = [data for ev, data in events if ev == "meta"]
    assert meta_events
    rag_sources = meta_events[0].get("rag_sources") or []
    assert any(src["doc_id"] == doc_id for src in rag_sources)


# --- P1-2: Personal Skills & Obsidian Sync ---


def test_personal_skills_crud_sanitizer_and_obsidian_sync(client):
    tc, vault_dir, _settings_obj = client

    # 1. Built-in skills seeded automatically
    listed = tc.get("/api/v1/skills", headers=HEADERS)
    assert listed.status_code == 200
    skills = listed.json()
    assert len(skills) >= 7
    assert any(s["slug"] == "weekly-report" and s["is_builtin"] for s in skills)

    # 2. Sanitizer blocks plaintext secret inside skill prompt
    blocked = tc.post(
        "/api/v1/skills",
        headers=HEADERS,
        json={
            "name": "危险技能",
            "slug": "bad-skill",
            "prompt_template": "请使用 sk-1234567890abcdefghijklmnop 调用接口",
        },
    )
    assert blocked.status_code == 422

    # 3. Create, update, sync to Obsidian, and delete custom skill
    created = tc.post(
        "/api/v1/skills",
        headers=HEADERS,
        json={
            "name": "客户拜访纪要",
            "slug": "client-visit",
            "description": "结构化整理客户拜访要点与后续跟进",
            "category": "work",
            "prompt_template": "请按【核心诉求】【报价意向】【下一步行动】输出客户纪要。",
            "recommended_tools": ["search_obsidian", "create_todo"],
        },
    )
    assert created.status_code == 201
    sk = created.json()
    assert sk["slug"] == "client-visit"
    assert sk["is_builtin"] is False

    patched = tc.patch(
        f"/api/v1/skills/{sk['id']}",
        headers=HEADERS,
        json={"description": "结构化整理拜访纪要并生成跟进待办"},
    )
    assert patched.status_code == 200
    assert "跟进待办" in patched.json()["description"]

    synced = tc.post("/api/v1/skills/sync-obsidian", headers=HEADERS)
    assert synced.status_code == 200
    assert synced.json()["synced"] >= 8
    synced_md = vault_dir / "Hyperman" / "Skills" / "client-visit.md"
    assert synced_md.exists()
    assert "客户拜访纪要" in synced_md.read_text(encoding="utf-8")

    deleted = tc.delete(f"/api/v1/skills/{sk['id']}", headers=HEADERS)
    assert deleted.status_code == 204


# --- P1-4: Unified Speech STT & WeChat ClawBot Voice Notes ---


def test_speech_config_secret_isolation_and_transcribe(client, monkeypatch: pytest.MonkeyPatch):
    tc, _vault, settings_obj = client

    secret_val = "sk-whisper-isolated-secret-99887766"
    upd = tc.put(
        "/api/v1/speech/config",
        headers=HEADERS,
        json={
            "mode": "openai_whisper",
            "api_base": "https://api.openai.com/v1",
            "model": "whisper-1",
            "language": "zh",
            "api_key": secret_val,
        },
    )
    assert upd.status_code == 200
    body = upd.json()
    assert body["has_api_key"] is True
    assert body["whisper_api_ready"] is True
    assert secret_val not in str(body)

    # Verify isolated 0600 secret file and zero plaintext in SQLite
    secrets_file = settings_obj.hyperman_home / "speech_secrets.json"
    assert secrets_file.exists()
    if os.name != "nt":
        assert stat.S_IMODE(secrets_file.stat().st_mode) == 0o600
    assert secret_val.encode() not in settings_obj.db_path.read_bytes()

    from app.core import speech as speech_module

    async def fake_whisper_api(**kwargs):
        assert kwargs["api_key"] == secret_val
        assert len(kwargs["audio_bytes"]) > 0
        return "帮我记一下明天下午三点见王总"

    monkeypatch.setattr(speech_module, "_transcribe_via_whisper_api", fake_whisper_api)

    resp = tc.post(
        "/api/v1/speech/transcribe",
        headers=HEADERS,
        files={"file": ("voice.webm", b"OggS-fake-audio-bytes", "audio/webm")},
    )
    assert resp.status_code == 200
    res = resp.json()
    assert res["ok"] is True
    assert res["engine"] == "openai_whisper"
    assert "明天下午三点见王总" in res["text"]


@pytest.mark.asyncio
async def test_wechat_voice_note_creates_reminder_and_finds_quote(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _vault, _settings_obj = client
    _enable_mock_provider(tc)

    # Seed a knowledge note that the voice command asks to retrieve
    note_resp = tc.post(
        "/api/v1/obsidian/docs",
        headers=HEADERS,
        json={
            "subdir": "Sales",
            "title": "王总项目报价单",
            "body": "上次沟通给王总的报价单为 16.5 万元，有效期至本月底。",
        },
    )
    assert note_resp.status_code == 201

    from app.core import speech as speech_module
    from app.core import wechat_clawbot as wx_module

    # Mock encrypted audio download + STT transcription
    async def fake_download(media_item):
        return b"FAKE-SILK-VOICE-BYTES"

    async def fake_transcribe(db, audio_bytes, *, filename="voice.silk", language=None):
        assert audio_bytes == b"FAKE-SILK-VOICE-BYTES"
        return {
            "ok": True,
            "text": "帮我记一下明天下午三点见王总，顺便把上次聊的报价单找出来",
            "engine": "openai_whisper",
        }

    monkeypatch.setattr(wx_module.wechat_clawbot, "_download_and_decrypt_media", fake_download)
    monkeypatch.setattr(speech_module, "transcribe_audio_bytes", fake_transcribe)

    # Mock multi-step LLM agent executing both create_reminder and search_obsidian in one turn
    step = {"n": 0}

    async def fake_voice_llm(**kwargs):
        step["n"] += 1
        if step["n"] == 1:
            yield (
                "tool_call",
                {
                    "id": "tc_v1",
                    "name": "create_reminder",
                    "arguments": {
                        "title": "见王总",
                        "remind_at": "2026-12-23T15:00:00",
                    },
                },
            )
            yield (
                "tool_call",
                {
                    "id": "tc_v2",
                    "name": "search_obsidian",
                    "arguments": {"query": "报价单"},
                },
            )
        else:
            # Ensure tool results were fed back to the LLM
            tool_msgs = [m for m in kwargs.get("messages") or [] if m.get("role") == "tool"]
            assert len(tool_msgs) == 2
            assert any("16.5 万元" in str(m.get("content")) for m in tool_msgs)
            yield (
                "delta",
                "已为您创建明天 15:00「见王总」提醒，并找到《王总项目报价单》："
                "上次报价 16.5 万元。",
            )

    monkeypatch.setattr(wx_module, "stream_llm_chat", fake_voice_llm)

    # 1. Test encrypted iLink type=3 voice item path
    ilink_msg = {
        "item_list": [
            {
                "type": 3,
                "voice_item": {
                    "format": "silk",
                    "media": {"encrypt_query_param": "enc_voice_param_123"},
                },
            }
        ]
    }
    voice_items = wx_module.wechat_clawbot._extract_voice_items(ilink_msg)
    assert len(voice_items) == 1
    reply = await wx_module.wechat_clawbot._handle_inbound_voice(
        voice_items, user_id="wx_user_01"
    )
    assert "明天下午三点见王总" in reply
    assert "16.5 万元" in reply

    # Verify the reminder was actually persisted in SQLite!
    reminders = tc.get("/api/v1/reminders", headers=HEADERS).json()
    assert any("见王总" in r["title"] for r in reminders)

    # 2. Test native WeChat ASR transcript path (skips audio download)
    native_msg = {
        "item_list": [
            {
                "type": 3,
                "voice_item": {"text": "/记住 王总偏好周三下午开会"},
            }
        ]
    }
    native_items = wx_module.wechat_clawbot._extract_voice_items(native_msg)
    native_reply = await wx_module.wechat_clawbot._handle_inbound_voice(
        native_items, user_id="wx_user_01"
    )
    assert "已记住" in native_reply


def test_obsidian_custom_folders_import_and_delete(client):
    tc, vault_dir, _settings_obj = client

    # 1. Create nested custom folder & reject path traversal / hidden folder
    bad_trav = tc.post("/api/v1/obsidian/folders", headers=HEADERS, json={"path": "../outside"})
    assert bad_trav.status_code == 400
    bad_dot = tc.post("/api/v1/obsidian/folders", headers=HEADERS, json={"path": ".secret_dir"})
    assert bad_dot.status_code == 400

    mk = tc.post(
        "/api/v1/obsidian/folders",
        headers=HEADERS,
        json={"path": "客户资料/2026项目"},
    )
    assert mk.status_code == 201
    assert mk.json()["path"] == "客户资料/2026项目"
    assert (vault_dir / "Hyperman" / "客户资料" / "2026项目").is_dir()

    # Empty custom folder appears in tree & folders list
    tree_res = tc.get("/api/v1/obsidian/tree", headers=HEADERS).json()
    assert "客户资料/2026项目" in tree_res["folders"]

    # 2. Import local document into that custom folder
    imp_bad = tc.post(
        "/api/v1/obsidian/docs/import",
        headers=HEADERS,
        data={"subdir": "客户资料/2026项目"},
        files={"file": ("bad.exe", b"MZ", "application/octet-stream")},
    )
    assert imp_bad.status_code == 400

    imp_ok = tc.post(
        "/api/v1/obsidian/docs/import",
        headers=HEADERS,
        data={"subdir": "客户资料/2026项目", "tags": "client, quote"},
        files={"file": ("王总需求说明书.txt", "核心诉求：支持私有化部署。".encode(), "text/plain")},
    )
    assert imp_ok.status_code == 201
    doc = imp_ok.json()
    assert "客户资料/2026项目" in doc["rel_path"]
    assert "私有化部署" in doc["body"]
    doc_path = vault_dir / doc["rel_path"]
    assert doc_path.exists()

    # 3. Non-empty folder delete without recursive -> 409 Conflict
    del_conflict = tc.delete(
        "/api/v1/obsidian/folders",
        headers=HEADERS,
        params={"path": "客户资料/2026项目", "recursive": False},
    )
    assert del_conflict.status_code == 409

    # 4. Delete single doc removes file & DB record
    del_doc = tc.delete(f"/api/v1/obsidian/docs/{doc['id']}", headers=HEADERS)
    assert del_doc.status_code == 204
    assert not doc_path.exists()
    assert tc.get(f"/api/v1/obsidian/docs/{doc['id']}", headers=HEADERS).status_code == 404

    # 5. Create another doc in folder, then delete folder recursively
    created = tc.post(
        "/api/v1/obsidian/docs",
        headers=HEADERS,
        json={"title": "会议纪要", "subdir": "客户资料/2026项目", "body": "讨论交付节奏。"},
    )
    assert created.status_code == 201
    created_id = created.json()["id"]

    del_rec = tc.delete(
        "/api/v1/obsidian/folders",
        headers=HEADERS,
        params={"path": "客户资料", "recursive": True},
    )
    assert del_rec.status_code == 200
    assert del_rec.json()["deleted_docs"] == 1
    assert not (vault_dir / "Hyperman" / "客户资料").exists()
    assert tc.get(f"/api/v1/obsidian/docs/{created_id}", headers=HEADERS).status_code == 404


def test_chat_web_search_loop_breaker_and_message_reedit_truncate(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _vault, _settings_obj = client
    _enable_mock_provider(tc)

    conv_id = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "投资调研防死循环测试"},
    ).json()["id"]

    from app.api import chat as chat_api
    from app.core import web_research as wr_module

    # Mock web_search always returning empty so we verify circuit breaker stops loop cleanly
    async def fake_empty_search(*args, **kwargs):
        return {
            "ok": False,
            "query": kwargs.get("query") or (args[1] if len(args) > 1 else ""),
            "provider": "bing_rss",
            "latency_ms": 5,
            "count": 0,
            "results": [],
            "sources": [],
            "error": "bing_rss: 未返回匹配结果",
        }

    monkeypatch.setattr(wr_module, "run_web_search", fake_empty_search)

    calls = {"step": 0, "saw_no_web_search": False}

    async def fake_looping_llm(**kwargs):
        calls["step"] += 1
        tools = kwargs.get("tools") or []
        tool_names = [t.get("name") for t in tools]
        if calls["step"] == 1:
            # Emit 2 parallel empty web_search calls in step 1 -> should trip empty streak >= 2
            yield (
                "tool_call",
                {"id": "tc_ws_1", "name": "web_search", "arguments": {"query": "邮轮建造 维修 1"}},
            )
            yield (
                "tool_call",
                {"id": "tc_ws_2", "name": "web_search", "arguments": {"query": "邮轮建造 维修 2"}},
            )
        else:
            if "web_search" not in tool_names:
                calls["saw_no_web_search"] = True
            yield ("delta", "基于行业资料：外高桥造船、招商工业等参与邮轮建造与维修。")

    monkeypatch.setattr(chat_api, "stream_llm_chat", fake_looping_llm)

    resp = tc.post(
        f"/api/v1/chat/conversations/{conv_id}/stream",
        headers=HEADERS,
        json={"content": "有哪些公司做邮轮建造与维修？", "agent_enabled": True},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    assert any(ev == "done" for ev, _ in events)
    assert calls["saw_no_web_search"] is True
    assert calls["step"] == 2

    # Send a second turn, then test DELETE /messages/from/{msg_id} (user message re-edit)
    resp2 = tc.post(
        f"/api/v1/chat/conversations/{conv_id}/stream",
        headers=HEADERS,
        json={"content": "补充分析红海航运影响", "agent_enabled": False},
    )
    assert resp2.status_code == 200

    msgs = tc.get(f"/api/v1/chat/conversations/{conv_id}/messages", headers=HEADERS).json()
    assert len(msgs) == 4
    second_user_id = msgs[2]["id"]

    trunc = tc.delete(
        f"/api/v1/chat/conversations/{conv_id}/messages/from/{second_user_id}",
        headers=HEADERS,
    )
    assert trunc.status_code == 200
    assert trunc.json()["deleted"] == 2

    remaining = tc.get(f"/api/v1/chat/conversations/{conv_id}/messages", headers=HEADERS).json()
    assert len(remaining) == 2


def test_skill_and_mcp_agent_tools_and_chat_to_skill(client, monkeypatch: pytest.MonkeyPatch):
    tc, _vault, _settings_obj = client

    # 1. Verify catalog exposes list_skills (read), upsert_skill (write), list_mcp_servers (read)
    tools = tc.get("/api/v1/chat/tools", headers=HEADERS).json()
    by_name = {t["name"]: t for t in tools}
    assert by_name["list_skills"]["mode"] == "read"
    assert by_name["upsert_skill"]["mode"] == "write"
    assert by_name["list_mcp_servers"]["mode"] == "read"

    # 2. Seed an MCP server with secret headers and verify list_mcp_servers never leaks secrets
    secret_tok = "Bearer mcp-top-secret-token-xyz"
    srv = tc.post(
        "/api/v1/mcp/servers",
        headers=HEADERS,
        json={
            "name": "Local Docs MCP",
            "transport": "http",
            "url": "http://127.0.0.1:9090/mcp",
            "headers": {"Authorization": secret_tok},
            "tool_mode": "read",
            "enabled": True,
        },
    )
    assert srv.status_code == 201

    from app.core.agent_tools import execute_personal_tool
    from app.db.database import get_session_factory

    with get_session_factory()() as db:
        mcp_res, _ = execute_personal_tool(db, "list_mcp_servers", {"query": "Docs"})
        assert mcp_res["ok"] is True
        assert mcp_res["count"] == 1
        assert mcp_res["servers"][0]["name"] == "Local Docs MCP"
        assert secret_tok not in str(mcp_res)

        # Upsert new skill via agent tool, then query it via list_skills
        up_res, evts = execute_personal_tool(
            db,
            "upsert_skill",
            {
                "name": "邮轮产业链速查",
                "slug": "cruise-chain",
                "description": "快速梳理国产邮轮上下游标的",
                "category": "investing",
                "prompt_template": "按总装厂、配套、运营三层梳理：{{input}}",
            },
        )
        assert up_res["ok"] is True
        assert up_res["action"] == "created"
        assert any(e[0] == "skills.updated" for e in evts)

        ls_res, _ = execute_personal_tool(db, "list_skills", {"query": "邮轮"})
        assert ls_res["ok"] is True
        assert any(s["slug"] == "cruise-chain" for s in ls_res["skills"])

    # 3. Summarize a chat conversation into a local skill (offline heuristic + LLM path)
    conv = tc.post(
        "/api/v1/chat/conversations",
        headers=HEADERS,
        json={"title": "周报结构优化讨论"},
    ).json()
    from app.core import llm_client
    from app.core.ids import new_ulid, utc_now_iso
    from app.db.models import ChatMessage

    with get_session_factory()() as db:
        now = utc_now_iso()
        db.add(
            ChatMessage(
                id=new_ulid("msg"),
                conversation_id=conv["id"],
                role="user",
                content="帮我把零散工作进展整理成结果导向的周报，分核心产出、风险和下周计划。",
                created_at=now,
            )
        )
        db.add(
            ChatMessage(
                id=new_ulid("msg"),
                conversation_id=conv["id"],
                role="assistant",
                content="建议按三段式输出：1. 量化成果；2. 阻塞卡点与应对；3. 下周 Top3 优先级。",
                created_at=now,
            )
        )
        db.commit()

    async def fake_llm_none(**kwargs):
        return None

    monkeypatch.setattr(llm_client, "complete_default_llm_json", fake_llm_none)
    draft_res = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/to-skill",
        headers=HEADERS,
        json={"save": False},
    )
    assert draft_res.status_code == 200, draft_res.text
    d_body = draft_res.json()
    assert d_body["saved"] is False
    assert "{{input}}" in d_body["draft"]["prompt_template"]

    saved_res = tc.post(
        f"/api/v1/chat/conversations/{conv['id']}/to-skill",
        headers=HEADERS,
        json={"save": True},
    )
    assert saved_res.status_code == 200
    s_body = saved_res.json()
    assert s_body["saved"] is True
    assert s_body["skill"] is not None
    all_skills = tc.get("/api/v1/skills", headers=HEADERS).json()
    assert any(sk["id"] == s_body["skill"]["id"] for sk in all_skills)
