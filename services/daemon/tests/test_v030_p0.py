"""v0.3.0 P0 tests: Web Search & Reader, Personal Routines, and Modular Workspace."""

from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_v030_p0_token_123456")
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


HEADERS = {"Authorization": "Bearer hm_v030_p0_token_123456"}


def _enable_mock_provider(tc: TestClient) -> str:
    provs = tc.get("/api/v1/llm/providers", headers=HEADERS).json()
    prov = provs[0]
    resp = tc.patch(
        f"/api/v1/llm/providers/{prov['id']}",
        headers=HEADERS,
        json={"is_enabled": True, "is_default": True, "api_key": "sk-test-v030-key-1234567890"},
    )
    assert resp.status_code == 200
    return prov["id"]


# --- P0-2: Web Search & Deep Reading ---


def test_web_search_config_and_secret_isolation(client):
    tc, _vault, settings_obj = client

    res = tc.get("/api/v1/web-search/config", headers=HEADERS)
    assert res.status_code == 200
    data = res.json()
    assert data["provider"] == "auto"
    assert any(p["id"] == "bing_rss" and p["configured"] for p in data["providers"])

    secret_val = "sk-bocha-super-secret-token-987654"
    upd = tc.put(
        "/api/v1/web-search/config",
        headers=HEADERS,
        json={
            "provider": "bocha",
            "max_results": 7,
            "api_keys": {"bocha": secret_val},
        },
    )
    assert upd.status_code == 200
    body = upd.json()
    assert body["provider"] == "bocha"
    assert body["max_results"] == 7
    bocha_meta = next(p for p in body["providers"] if p["id"] == "bocha")
    assert bocha_meta["configured"] is True
    assert bocha_meta["key_preview"] is not None
    assert secret_val not in str(body)

    # Verify isolated 0600 secret file and zero plaintext secret in SQLite
    secrets_file = settings_obj.hyperman_home / "search_secrets.json"
    assert secrets_file.exists()
    if os.name != "nt":
        assert stat.S_IMODE(secrets_file.stat().st_mode) == 0o600

    db_bytes = settings_obj.db_path.read_bytes()
    assert secret_val.encode() not in db_bytes


def test_web_search_zero_key_failover_and_ssrf_guard(client, monkeypatch: pytest.MonkeyPatch):
    tc, _vault, _settings_obj = client

    from app.core import web_research as wr

    async def fake_ddg(query: str, *, max_results: int, timeout_s: float):
        raise RuntimeError("ddg blocked")

    async def fake_bing(query: str, *, max_results: int, timeout_s: float):
        return [
            {
                "title": "Hyperman Local Workbench",
                "url": "https://example.com/hyperman",
                "domain": "example.com",
                "snippet": "Local-first AI personal workbench.",
                "published_at": None,
                "source": "bing_rss",
            }
        ]

    monkeypatch.setattr(wr, "_search_duckduckgo_html", fake_ddg)
    monkeypatch.setattr(wr, "_search_bing_rss", fake_bing)

    res = tc.post(
        "/api/v1/web-search/test",
        headers=HEADERS,
        json={"query": "Hyperman workbench", "max_results": 3},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["ok"] is True
    assert payload["provider"] == "bing_rss"
    assert payload["count"] == 1
    assert payload["sources"][0]["index"] == 1
    assert payload["sources"][0]["url"] == "https://example.com/hyperman"

    # SSRF guard blocks loopback, metadata, and file://
    import asyncio

    ssrf_res = asyncio.run(
        wr.read_web_pages(
            [
                "http://127.0.0.1:18790/api/v1/health",
                "http://169.254.169.254/latest/meta-data/",
                "file:///etc/passwd",
            ]
        )
    )
    assert ssrf_res["ok"] is False
    assert ssrf_res["fetched_count"] == 0
    assert all(not p["ok"] for p in ssrf_res["pages"])

    # Clean HTML -> Markdown + untrusted wrapper
    title, md = wr.html_to_clean_markdown(
        "<html><head><title>Doc Title</title></head><body>"
        "<nav>Nav Noise</nav><article><h1>Heading</h1><p>Body paragraph.</p></article>"
        "<footer>Footer Noise</footer></body></html>",
        "fallback",
    )
    assert title == "Doc Title"
    assert "Heading" in md
    assert "Body paragraph." in md
    assert "Nav Noise" not in md
    wrapped = wr.wrap_untrusted_web_content("https://example.com", title, md)
    assert wrapped.startswith('<untrusted_web_content source="https://example.com"')
    assert wrapped.endswith("</untrusted_web_content>")

    # Verify chat tools include web_search & read_web_pages as read-only
    tools = tc.get("/api/v1/chat/tools", headers=HEADERS).json()
    by_name = {t["name"]: t for t in tools}
    assert by_name["web_search"]["mode"] == "read"
    assert by_name["read_web_pages"]["mode"] == "read"


def test_domestic_web_search_providers_baidu_zhipu_and_bing_cn(
    client, monkeypatch: pytest.MonkeyPatch
):
    tc, _vault, settings_obj = client
    from app.core import web_research as wr

    # 1. Configure Baidu Qianfan & Zhipu keys -> stored only in 0600 secrets file
    baidu_secret = "bce-v3/ALTAK-baidu-secret-test-999"
    zhipu_secret = "zhipu-bigmodel-secret-test-888"
    upd = tc.put(
        "/api/v1/web-search/config",
        headers=HEADERS,
        json={
            "provider": "auto",
            "api_keys": {"baidu": baidu_secret, "zhipu": zhipu_secret},
        },
    )
    assert upd.status_code == 200
    body = upd.json()
    by_id = {p["id"]: p for p in body["providers"]}
    assert by_id["baidu"]["configured"] is True
    assert by_id["zhipu"]["configured"] is True
    assert by_id["bing_cn"]["configured"] is True
    assert baidu_secret not in str(body)
    assert zhipu_secret not in str(body)
    db_bytes = settings_obj.db_path.read_bytes()
    assert baidu_secret.encode() not in db_bytes
    assert zhipu_secret.encode() not in db_bytes

    # 2. Verify Baidu Qianfan JSON payload & references parser
    import asyncio
    import base64

    class FakeResp:
        def __init__(self, payload: dict):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    captured_calls: list[tuple[str, dict]] = []

    class FakeClient:
        def __init__(self, payload: dict):
            self._payload = payload

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url: str, json: dict):
            captured_calls.append((url, json))
            return FakeResp(self._payload)

    baidu_payload = {
        "references": [
            {
                "title": "中国船舶 2026 业绩快报",
                "url": "https://finance.example.cn/cssc",
                "content": "国产大型邮轮订单饱满，交付提速。",
                "date": "2026-04-10",
            }
        ]
    }
    monkeypatch.setattr(wr, "_build_web_client", lambda *a, **kw: FakeClient(baidu_payload))
    baidu_res = asyncio.run(wr._search_baidu("中国邮轮", max_results=3, timeout_s=10.0))
    assert len(baidu_res) == 1
    assert baidu_res[0]["source"] == "baidu"
    assert baidu_res[0]["url"] == "https://finance.example.cn/cssc"
    assert captured_calls[-1][0].endswith("/v2/ai_search/web_search")

    # 3. Verify Zhipu Web Search JSON payload & search_result parser
    zhipu_payload = {
        "search_result": [
            {
                "title": "爱达魔都号运营数据",
                "link": "https://news.example.cn/adora",
                "content": "首艘国产大型邮轮载客量创新高。",
                "publish_date": "2026-04-12",
            }
        ]
    }
    monkeypatch.setattr(wr, "_build_web_client", lambda *a, **kw: FakeClient(zhipu_payload))
    zhipu_res = asyncio.run(wr._search_zhipu("爱达魔都号", max_results=3, timeout_s=10.0))
    assert len(zhipu_res) == 1
    assert zhipu_res[0]["source"] == "zhipu"
    assert zhipu_res[0]["url"] == "https://news.example.cn/adora"
    assert captured_calls[-1][0].endswith("/api/paas/v4/web_search")

    # 4. Verify Bing CN ck/a URL unwrapping & CJK fallback ordering
    target = "https://www.chinacruise.cn/report/2026"
    b64 = base64.urlsafe_b64encode(target.encode()).decode().rstrip("=")
    wrapped_href = f"https://cn.bing.com/ck/a?u=a1{b64}&ntb=1"
    assert wr._unwrap_bing_href(wrapped_href) == target

    # Clear keys and verify CJK auto chain starts with bing_cn
    tc.put(
        "/api/v1/web-search/config",
        headers=HEADERS,
        json={"api_keys": {"baidu": "", "zhipu": ""}},
    )
    cjk_chain = wr._resolve_provider_chain({"provider": "auto"}, "国产大型邮轮上市公司")
    assert cjk_chain[0] == "bing_cn"
    assert cjk_chain[1] == "bing_rss"


# --- P0-1: Personal Routines / Scheduled AI Automations ---


def test_routines_parse_crud_and_execution(client, monkeypatch: pytest.MonkeyPatch):
    tc, vault_dir, _settings_obj = client
    _enable_mock_provider(tc)

    # 1. Templates
    tpls = tc.get("/api/v1/routines/templates", headers=HEADERS)
    assert tpls.status_code == 200
    assert len(tpls.json()) >= 4

    # 2. Deterministic offline NL parse (mock LLM returning None so heuristic fallback runs)
    from app.core import routine_engine as re_mod

    async def fake_llm_json(*args, **kwargs):
        return None

    monkeypatch.setattr(re_mod, "complete_default_llm_json", fake_llm_json)

    parsed = tc.post(
        "/api/v1/routines/parse",
        headers=HEADERS,
        json={"instruction": "每个工作日早上 8:30 帮我总结高优待办并发送到微信和 Obsidian"},
    )
    assert parsed.status_code == 200
    draft = parsed.json()
    assert draft["cron_expr"] == "30 8 * * 1-5"
    assert "wechat" in draft["channels"]
    assert "obsidian" in draft["channels"]

    # 3. Invalid cron rejected
    bad = tc.post(
        "/api/v1/routines",
        headers=HEADERS,
        json={"name": "Bad Cron", "prompt": "hi", "cron_expr": "not a cron"},
    )
    assert bad.status_code == 400

    # 4. Create valid routine with whitelisted write tool
    created = tc.post(
        "/api/v1/routines",
        headers=HEADERS,
        json={
            "name": "早间自动化测试",
            "prompt": "帮我检查待办并新建一条跟进待办",
            "cron_expr": "30 8 * * 1-5",
            "timezone": "Asia/Shanghai",
            "channels": ["obsidian", "brief"],
            "obsidian_subdir": "Routines/Test",
            "allow_write_tools": True,
            "allowed_write_tools": ["create_todo"],
        },
    )
    assert created.status_code == 201
    routine = created.json()
    rid = routine["id"]
    assert routine["allow_write_tools"] is True
    assert routine["allowed_write_tools"] == ["create_todo"]
    assert routine["next_run_at"] is not None

    # 5. Mock stream_llm_chat: first turn calls create_todo, second turn returns summary
    from app.core import agent_runner as ar_mod

    call_counter = {"n": 0}

    async def fake_stream_llm_chat(**kwargs):
        call_counter["n"] += 1
        msgs = kwargs.get("messages") or []
        has_tool_reply = any(m.get("role") == "tool" for m in msgs)
        if not has_tool_reply:
            yield (
                "tool_call",
                {
                    "id": "tc_1",
                    "name": "create_todo",
                    "arguments": {"title": "自动化生成的测试待办", "priority": 1},
                },
            )
            yield ("usage", {"prompt_tokens": 50, "completion_tokens": 20})
        else:
            yield ("delta", "## 早间测试报告\n\n- 已完成待办检查与汇总。")
            yield ("usage", {"prompt_tokens": 80, "completion_tokens": 30})

    monkeypatch.setattr(ar_mod, "stream_llm_chat", fake_stream_llm_chat)

    # Dry-run: must NOT create actual todo or Obsidian file
    dry = tc.post(f"/api/v1/routines/{rid}/run", headers=HEADERS, json={"dry_run": True})
    assert dry.status_code == 200
    dry_body = dry.json()
    assert dry_body["ok"] is True
    assert dry_body["run"]["trigger_source"] == "dry_run"
    assert "早间测试报告" in dry_body["run"]["output_text"]
    todos_after_dry = tc.get("/api/v1/todos", headers=HEADERS).json()
    assert len(todos_after_dry) == 0

    # Real run: executes whitelisted create_todo, archives to Obsidian & syncs Today Brief
    real = tc.post(f"/api/v1/routines/{rid}/run", headers=HEADERS, json={"dry_run": False})
    assert real.status_code == 200
    real_body = real.json()
    assert real_body["ok"] is True
    assert real_body["run"]["delivery_results"]["obsidian"]["ok"] is True, real_body["run"][
        "delivery_results"
    ]
    assert real_body["run"]["delivery_results"]["brief"]["ok"] is True

    todos_after_real = tc.get("/api/v1/todos", headers=HEADERS).json()
    assert any(t["title"] == "自动化生成的测试待办" for t in todos_after_real)

    # Verify Obsidian file exists under vault/Hyperman/Routines/Test
    routine_files = list((vault_dir / "Hyperman" / "Routines" / "Test").glob("*.md"))
    assert len(routine_files) == 1

    # Verify Today Brief received routine_digests
    brief_res = tc.get("/api/v1/brief/today?refresh=false", headers=HEADERS).json()
    digests = (brief_res.get("morning_brief") or {}).get("routine_digests") or []
    assert any(d.get("routine_id") == rid for d in digests)

    # Verify run history ordered newest-first by ULID
    runs_res = tc.get(f"/api/v1/routines/{rid}/runs", headers=HEADERS).json()
    assert len(runs_res) == 2
    assert runs_res[0]["trigger_source"] == "manual"
    assert runs_res[1]["trigger_source"] == "dry_run"

    # Pause & delete
    paused = tc.patch(f"/api/v1/routines/{rid}", headers=HEADERS, json={"enabled": False})
    assert paused.status_code == 200
    assert paused.json()["enabled"] is False
    assert paused.json()["next_run_at"] is None

    deleted = tc.delete(f"/api/v1/routines/{rid}", headers=HEADERS)
    assert deleted.status_code == 204


# --- P0-3: Modular Workspace & Presets ---


def test_workspace_presets_and_locked_core_modules(client):
    tc, _vault, _settings_obj = client

    # Create a todo first to prove hiding modules never deletes underlying data
    created_todo = tc.post(
        "/api/v1/todos",
        headers=HEADERS,
        json={"title": "Hide-module lossless test", "priority": 1},
    )
    assert created_todo.status_code == 201

    # Attempt to hide locked core modules + toggleable modules + unknown IDs
    patch_res = tc.patch(
        "/api/v1/settings/preferences",
        headers=HEADERS,
        json={
            "workspace_preset": "invest",
            "hidden_modules": [
                "today",
                "chat",
                "llm",
                "settings",
                "about",
                "study",
                "agents",
                "business",
                "todos",
                "nonexistent_module",
            ],
        },
    )
    assert patch_res.status_code == 200
    cfg = patch_res.json()
    assert cfg["workspace_preset"] == "invest"
    # Core locked modules & unknown IDs must be stripped out
    assert set(cfg["hidden_modules"]) == {"study", "agents", "business", "todos"}

    # Verify persistence via GET /settings
    get_res = tc.get("/api/v1/settings", headers=HEADERS).json()
    assert get_res["workspace_preset"] == "invest"
    assert set(get_res["hidden_modules"]) == {"study", "agents", "business", "todos"}

    # Underlying data remains 100% intact
    todos = tc.get("/api/v1/todos", headers=HEADERS).json()
    assert any(t["title"] == "Hide-module lossless test" for t in todos)

    # Restore all
    restore_res = tc.patch(
        "/api/v1/settings/preferences",
        headers=HEADERS,
        json={"workspace_preset": "all", "hidden_modules": []},
    )
    assert restore_res.status_code == 200
    assert restore_res.json()["hidden_modules"] == []


def test_builtin_zero_token_morning_brief_routine(client):
    tc, _vault, _settings_obj = client

    # Built-in morning brief routine is seeded automatically without needing any LLM key
    routines = tc.get("/api/v1/routines", headers=HEADERS).json()
    builtin = next((r for r in routines if r["id"] == "rtn_builtin_morning_brief"), None)
    assert builtin is not None
    assert builtin["kind"] == "system_morning_brief"
    assert builtin["cron_expr"] == "30 8 * * *"
    assert builtin["enabled"] is True

    # Push rules no longer duplicate morning_brief; market_alerts & routines remain
    push_cfg = tc.get("/api/v1/reminders/push-config", headers=HEADERS).json()
    rule_ids = {r["id"] for r in push_cfg["rules"]}
    assert "morning_brief" not in rule_ids
    assert "market_alerts" in rule_ids
    assert "routines" in rule_ids

    # Runs cleanly with zero LLM configured and zero token usage
    res = tc.post(
        "/api/v1/routines/rtn_builtin_morning_brief/run",
        headers=HEADERS,
        json={"dry_run": True},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["run"]["prompt_tokens"] == 0
    assert body["run"]["completion_tokens"] == 0
    assert "Hyperman 每日晨报" in body["run"]["output_text"]

    # User can reschedule and toggle it freely
    upd = tc.patch(
        "/api/v1/routines/rtn_builtin_morning_brief",
        headers=HEADERS,
        json={"cron_expr": "0 9 * * 1-5", "enabled": False},
    )
    assert upd.status_code == 200
    assert upd.json()["cron_expr"] == "0 9 * * 1-5"
    assert upd.json()["enabled"] is False

