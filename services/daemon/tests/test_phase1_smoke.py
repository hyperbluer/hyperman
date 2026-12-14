"""Phase 1 smoke tests: health, auth, sanitizer, inbox, todos, obsidian sync, search, backup."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_test_token_123456")
    vault_dir = tmp_path / "vault"
    vault_dir.mkdir()
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    # Reload settings & database against isolated temp path
    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import backup as backup_module
    from app.core import obsidian_sync as obs_module
    from app.db import database as db_module

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    backup_module.settings = fresh
    obs_module.settings = fresh
    db_module.settings = fresh

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, vault_dir


def test_health_and_auth_guard(client):
    tc, _ = client
    res = tc.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["sqlite_status"] == "wal_ok"

    unauth = tc.get("/api/v1/todos")
    assert unauth.status_code == 401


def test_sanitizer_blocks_secrets(client):
    tc, _ = client
    headers = {"Authorization": "Bearer hm_test_token_123456"}
    res = tc.post(
        "/api/v1/inbox",
        headers=headers,
        json={
            "source": "desktop_quick",
            "content_type": "text",
            "raw_content": "My OpenAI key is sk-test1234567890abcdef",
        },
    )
    assert res.status_code == 422
    assert "Keychain" in res.json()["detail"]


def test_inbox_to_todo_and_search_and_backup(client):
    tc, vault_dir = client
    headers = {"Authorization": "Bearer hm_test_token_123456"}

    # 1. Create & edit inbox item (verify async_triage returns instantly with heuristic triage)
    created = tc.post(
        "/api/v1/inbox",
        headers=headers,
        json={
            "source": "ios_shortcut",
            "content_type": "text",
            "raw_content": "紧急：今天整理 Hyperman Phase 1 验收清单",
            "auto_triage": True,
            "async_triage": True,
        },
    )
    assert created.status_code == 201
    inb = created.json()
    assert inb["ai_suggested_type"] == "todo"

    edited_inb = tc.patch(
        f"/api/v1/inbox/{inb['id']}",
        headers=headers,
        json={"raw_content": "紧急：今天整理 Hyperman Phase 1 完整验收清单"},
    )
    assert edited_inb.status_code == 200
    assert "完整验收清单" in edited_inb.json()["raw_content"]

    # 1b. Create Todo with due_at + enable_reminder -> auto-creates linked reminder
    due_todo = tc.post(
        "/api/v1/todos",
        headers=headers,
        json={
            "title": "验证待办到期提醒",
            "priority": 1,
            "due_at": "2026-12-10T09:00:00+08:00",
            "enable_reminder": True,
        },
    )
    assert due_todo.status_code == 201
    assert due_todo.json()["remind_at"] == "2026-12-10T09:00:00+08:00"
    rems = tc.get("/api/v1/reminders", headers=headers).json()
    assert any(r["linked_entity_id"] == due_todo.json()["id"] for r in rems)

    # 2. Convert inbox -> todo
    conv = tc.post(
        f"/api/v1/inbox/{inb['id']}/convert",
        headers=headers,
        json={"target_type": "todo", "priority": 0, "tags": ["phase1"]},
    )
    assert conv.status_code == 200
    assert conv.json()["status"] == "processed"
    todo_id = conv.json()["converted_entity_id"]
    assert todo_id

    # 3. Write an Obsidian markdown note and reindex
    note_path = vault_dir / "Hyperman" / "Daily" / "2026-12-06.md"
    note_path.parent.mkdir(parents=True, exist_ok=True)
    note_path.write_text(
        "---\nhyperman_id: daily_01\ntitle: 每日复盘测试\n"
        "tags:\n  - daily\n---\n\n完成了 Phase 1 骨架。\n",
        encoding="utf-8",
    )
    reidx = tc.post("/api/v1/obsidian/reindex", headers=headers)
    assert reidx.status_code == 200
    assert reidx.json()["indexed"] >= 1

    # 4. Unified search finds both todo & obsidian note
    sr = tc.get("/api/v1/search?q=Phase&scope=all", headers=headers)
    assert sr.status_code == 200
    data = sr.json()
    assert len(data["todos"]) >= 1
    assert len(data["obsidian_docs"]) >= 1

    # 5. Update Obsidian tags losslessly
    upd = tc.put(
        "/api/v1/obsidian/docs/daily_01",
        headers=headers,
        json={"tags": ["daily", "verified"]},
    )
    assert upd.status_code == 200
    assert "verified" in upd.json()["tags"]
    assert "完成了 Phase 1 骨架" in note_path.read_text(encoding="utf-8")

    # 6. Manual SQLite snapshot backup
    bkp = tc.post("/api/v1/backup/run", headers=headers)
    assert bkp.status_code == 200
    assert bkp.json()[0]["status"] == "success"


def test_health_reports_obsidian_install_status(client, monkeypatch) -> None:
    tc, _ = client
    monkeypatch.setenv("HYPERMAN_OBSIDIAN_INSTALLED", "0")
    res_missing = tc.get("/api/v1/health")
    assert res_missing.status_code == 200
    body_missing = res_missing.json()
    assert body_missing["obsidian_app_installed"] is False
    assert body_missing["obsidian_download_url"] == "https://obsidian.md/download"

    monkeypatch.setenv("HYPERMAN_OBSIDIAN_INSTALLED", "1")
    res_installed = tc.get("/api/v1/health")
    assert res_installed.status_code == 200
    assert res_installed.json()["obsidian_app_installed"] is True


def test_system_update_check_endpoint_and_url_allowlist(client, monkeypatch):
    from app.core import update_checker

    tc, _ = client
    headers = {"Authorization": "Bearer hm_test_token_123456"}
    update_checker.clear_update_cache()

    class _FakeResp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {
                "latest_version": "0.2.0",
                "released_at": "2026-12-20",
                "website_url": "https://hyperman.space",
                "repo_url": "https://github.com/hyperbluer/hyperman",
                "summary": {"zh-CN": "新增自动更新提醒", "en-US": "Auto update notifications"},
                "downloads": {
                    "macos_arm64": {
                        "available": True,
                        "label": "macOS Apple Silicon",
                        "filename": "Hyperman_0.2.0_aarch64.dmg",
                        "url": "https://hyperman.space/downloads/Hyperman_0.2.0_aarch64.dmg",
                    },
                    "macos_x64": {
                        "available": True,
                        "label": "macOS Intel",
                        "filename": "evil.dmg",
                        "url": "https://evil.example.com/evil.dmg",
                    },
                },
            }

    class _FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, **kwargs):
            return _FakeResp()

    monkeypatch.setattr(update_checker, "_build_async_client", lambda *a, **kw: _FakeClient())

    res = tc.get("/api/v1/system/update-check?force=true", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["online"] is True
    assert data["has_update"] is True
    assert data["latest_version"] == "0.2.0"
    assert data["downloads"]["macos_arm64"]["available"] is True
    # Rogue external URL must be rejected by allowlist
    assert data["downloads"]["macos_x64"]["available"] is False
    assert data["downloads"]["macos_x64"]["url"] == ""
    update_checker.clear_update_cache()


def test_local_markdown_vault_init_and_create_note(client, monkeypatch, tmp_path):
    from app import config as cfg_module
    from app.core import obsidian_sync as obs_module

    tc, _ = client
    headers = {"Authorization": "Bearer hm_test_token_123456"}
    monkeypatch.setenv("HYPERMAN_OBSIDIAN_INSTALLED", "0")

    # Start with no vault configured
    cfg_module.settings.obsidian_vault_path = ""
    obs_module.settings.obsidian_vault_path = ""
    tree0 = tc.get("/api/v1/obsidian/tree", headers=headers).json()
    assert tree0["vault_configured"] is False

    # 1. One-click init local Markdown folder
    custom_dir = tmp_path / "local_md_notes"
    init_res = tc.post(
        "/api/v1/obsidian/init-local",
        headers=headers,
        json={"path": str(custom_dir)},
    )
    assert init_res.status_code == 200
    init_data = init_res.json()
    assert init_data["created_welcome"] is True
    assert init_data["indexed"] >= 1
    assert (custom_dir / "Hyperman" / "Notes" / "Welcome-Local-Markdown.md").exists()

    tree1 = tc.get("/api/v1/obsidian/tree", headers=headers).json()
    assert tree1["vault_configured"] is True
    assert tree1["total_docs"] >= 1

    # 2. Create a new Markdown note directly via API
    create_res = tc.post(
        "/api/v1/obsidian/docs",
        headers=headers,
        json={
            "title": "项目周报 2026",
            "subdir": "Notes",
            "tags": ["weekly", "work"],
            "body": "# 项目周报\n\n- 完成本地 Markdown 替代模式",
        },
    )
    assert create_res.status_code == 201
    doc = create_res.json()
    assert doc["title"] == "项目周报 2026"
    assert doc["rel_path"].endswith(".md")
    assert "完成本地 Markdown 替代模式" in doc["body"]
    assert (custom_dir / doc["rel_path"]).exists()

    # 3. Path traversal & plaintext secret must be rejected
    bad_dir = tc.post(
        "/api/v1/obsidian/docs",
        headers=headers,
        json={"title": "escape", "subdir": "../outside", "body": "nope"},
    )
    assert bad_dir.status_code == 400

    bad_secret = tc.post(
        "/api/v1/obsidian/docs",
        headers=headers,
        json={"title": "leak", "subdir": "Notes", "body": "api key: sk-1234567890abcdef123456"},
    )
    assert bad_secret.status_code == 422
