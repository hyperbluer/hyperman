"""Regression tests for P0/P1/P2 security and reliability hardening."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def sec_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    hm_home = tmp_path / "hm_home"
    vault_dir = tmp_path / "vault"
    web_dist = tmp_path / "web_dist"
    sibling_secret = tmp_path / "web_dist_secret"
    vault_dir.mkdir(parents=True)
    web_dist.mkdir(parents=True)
    sibling_secret.mkdir(parents=True)
    (web_dist / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
    (sibling_secret / "leak.txt").write_text("TOP_SECRET", encoding="utf-8")

    monkeypatch.setenv("HYPERMAN_HOME", str(hm_home))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_sec_test_token_9876543210")
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    from app import config as cfg_module
    from app.db import database as db_module

    monkeypatch.setattr(cfg_module.settings, "hyperman_home", hm_home)
    monkeypatch.setattr(cfg_module.settings, "db_path", hm_home / "hyperman.db")
    monkeypatch.setattr(cfg_module.settings, "auth_token_path", hm_home / "auth.token")
    monkeypatch.setattr(cfg_module.settings, "backups_dir", hm_home / "backups")
    monkeypatch.setattr(cfg_module.settings, "logs_dir", hm_home / "logs")
    monkeypatch.setattr(cfg_module.settings, "llm_secrets_path", hm_home / "llm_secrets.json")
    monkeypatch.setattr(cfg_module.settings, "web_dist_dir", web_dist)
    monkeypatch.setattr(cfg_module.settings, "auth_token", "hm_sec_test_token_9876543210")
    monkeypatch.setattr(cfg_module.settings, "obsidian_vault_path", str(vault_dir))
    monkeypatch.setattr(cfg_module.settings, "obsidian_managed_prefix", "Hyperman")

    db_module.init_database(hm_home / "hyperman.db")

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, hm_home, vault_dir


def test_cookie_cannot_authenticate_api_and_cors_blocks_rogue_lan_origin(sec_client) -> None:
    tc, _, _ = sec_client
    # Cookie-only request must be rejected on API endpoints (Bearer header required)
    resp = tc.get("/api/v1/settings", cookies={"hyperman_token": "hm_sec_test_token_9876543210"})
    assert resp.status_code == 401

    # Arbitrary LAN origin must not receive Access-Control-Allow-Origin
    cors_resp = tc.options(
        "/api/v1/settings",
        headers={
            "Origin": "http://192.168.1.99:9999",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in {k.lower() for k in cors_resp.headers}


def test_spa_static_serving_blocks_sibling_prefix_traversal(sec_client) -> None:
    tc, _, _ = sec_client
    resp = tc.get("/../web_dist_secret/leak.txt")
    assert "TOP_SECRET" not in resp.text
    assert resp.headers.get("referrer-policy") == "no-referrer"


def test_ssrf_and_scoped_tokens_and_atomic_secret_write(tmp_path: Path) -> None:
    from app.core.url_guard import (
        make_scoped_token,
        validate_outbound_url,
        verify_scoped_token,
        write_secret_file,
    )

    with pytest.raises(ValueError):
        validate_outbound_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        validate_outbound_url("http://127.0.0.1:18790/api/v1/settings")
    with pytest.raises(ValueError):
        validate_outbound_url("file:///etc/passwd")
    with pytest.raises(ValueError):
        validate_outbound_url(
            "https://evil.example.com/a.jpg",
            allowed_host_suffixes=("weixin.qq.com", "qpic.cn"),
        )
    # Local LLM explicitly opts into allow_private=True while metadata stays blocked
    assert validate_outbound_url("http://127.0.0.1:11434/v1", allow_private=True)
    with pytest.raises(ValueError):
        validate_outbound_url("http://169.254.169.254/latest/meta-data/", allow_private=True)

    tok = make_scoped_token("master_secret", "quiz_pdf:q1", ttl_seconds=300)
    assert verify_scoped_token("master_secret", "quiz_pdf:q1", tok) is True
    assert verify_scoped_token("master_secret", "quiz_pdf:q2", tok) is False

    sec_file = tmp_path / "sec_dir" / "secret.json"
    write_secret_file(sec_file, '{"k":"v"}')
    assert sec_file.read_text(encoding="utf-8") == '{"k":"v"}'
    if os.name != "nt":
        assert (sec_file.stat().st_mode & 0o777) == 0o600


def test_sanitizer_blocks_new_secret_patterns() -> None:
    from app.core.sanitizer import SensitiveContentError, assert_no_secrets

    for sample in (
        "AIzaSyD-1234567890abcdef1234567890abcd",
        "hm_0123456789abcdef0123456789abcdef",
        "https://admin:supersecret@proxy.internal:8080",
    ):
        with pytest.raises(SensitiveContentError):
            assert_no_secrets(sample)


@pytest.mark.asyncio
async def test_wechat_clawbot_rejects_unauthorized_sender(
    sec_client, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.core import wechat_clawbot as wx_mod

    bot = wx_mod.wechat_clawbot
    bot._state.ilink_bot_id = "bot_1"
    bot._state.ilink_user_id = "owner_wx_1"

    called: list[str] = []

    async def _fake_send(text: str, **kwargs):
        called.append(text)
        return True, "ok"

    monkeypatch.setattr(bot, "send_text", _fake_send)

    # Unauthorized sender trying to approve high-risk agent or run /today
    await bot._handle_inbound_message(
        {
            "from_user_id": "attacker_wx_999",
            "message_type": 1,
            "context_token": "ctx_evil",
            "item_list": [{"type": 1, "text_item": {"text": "允许"}}],
        }
    )
    assert bot._state.ilink_user_id == "owner_wx_1"
    assert called == []


def test_study_upload_rejects_dotdot_subject(sec_client) -> None:
    tc, _, _ = sec_client
    headers = {"Authorization": "Bearer hm_sec_test_token_9876543210"}
    resp = tc.post(
        "/api/v1/study/materials/upload",
        headers=headers,
        data={"subject": ".."},
        files={"file": ("evil.txt", b"hello", "text/plain")},
    )
    assert resp.status_code == 400


def test_backup_snapshot_download_restore_and_import_roundtrip(sec_client) -> None:
    tc, hm_home, _ = sec_client
    headers = {"Authorization": "Bearer hm_sec_test_token_9876543210"}

    # 1. Create a todo and take a backup snapshot
    t1 = tc.post("/api/v1/todos", headers=headers, json={"title": "Before Backup Todo"})
    assert t1.status_code == 201

    bkp = tc.post("/api/v1/backup/run", headers=headers)
    assert bkp.status_code == 200

    snaps = tc.get("/api/v1/backup/snapshots", headers=headers).json()
    assert len(snaps) >= 1
    snap_name = snaps[0]["filename"]

    # 2. Download the snapshot and verify SQLite header
    dl = tc.get(f"/api/v1/backup/snapshots/{snap_name}", headers=headers)
    assert dl.status_code == 200
    assert dl.content[:16] == b"SQLite format 3\x00"
    downloaded_bytes = dl.content

    # 3. Path traversal on download/restore must be rejected
    bad_dl = tc.get("/api/v1/backup/snapshots/..%2Fhyperman.db", headers=headers)
    assert bad_dl.status_code in {400, 404}

    # 4. Mutate DB by adding a second todo, then restore from snapshot
    t2 = tc.post("/api/v1/todos", headers=headers, json={"title": "After Backup Todo"})
    assert t2.status_code == 201
    assert len(tc.get("/api/v1/todos", headers=headers).json()) == 2

    restored = tc.post(f"/api/v1/backup/restore/{snap_name}", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["ok"] is True
    pre_name = restored.json()["pre_restore_backup"]
    assert (hm_home / "backups" / pre_name).exists()

    # Only the original todo should remain after restore
    todos_after = tc.get("/api/v1/todos", headers=headers).json()
    assert [t["title"] for t in todos_after] == ["Before Backup Todo"]

    # 5. Import rejects non-SQLite garbage and accepts valid downloaded .db
    bad_imp = tc.post(
        "/api/v1/backup/import",
        headers=headers,
        files={"file": ("fake.db", b"not a real sqlite database" * 10, "application/octet-stream")},
    )
    assert bad_imp.status_code == 400

    good_imp = tc.post(
        "/api/v1/backup/import",
        headers=headers,
        files={"file": ("migrated.db", downloaded_bytes, "application/x-sqlite3")},
    )
    assert good_imp.status_code == 200
    assert good_imp.json()["restored_from"] == "migrated.db"

