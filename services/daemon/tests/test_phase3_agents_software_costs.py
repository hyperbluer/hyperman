"""Phase 3 tests: Dev Agent Hub (approval gateway + Git diff), Software Catalog, Cost Ledger."""

from __future__ import annotations

import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_phase3_token_123456")
    vault_dir = tmp_path / "vault"
    vault_dir.mkdir()
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault_dir))

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import ws as ws_module
    from app.core import backup as backup_module
    from app.core import invest_engine as inv_module
    from app.core import obsidian_sync as obs_module
    from app.db import database as db_module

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
        yield tc, vault_dir, tmp_path


def test_agent_hub_approval_gateway_and_git_diff(client):
    tc, vault_dir, tmp_path = client
    headers = {"Authorization": "Bearer hm_phase3_token_123456"}

    # Prepare a tiny local Git repo to verify Diff & Commit
    repo = tmp_path / "demo_repo"
    repo.mkdir()
    subprocess.run(["git", "-C", str(repo), "init"], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "config", "user.email", "test@hyperman.local"],
        check=True,
    )
    subprocess.run(["git", "-C", str(repo), "config", "user.name", "Hyperman"], check=True)
    readme = repo / "README.md"
    readme.write_text("# Demo\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "add", "-A"], check=True)
    subprocess.run(
        ["git", "-C", str(repo), "commit", "-m", "init"], check=True, capture_output=True
    )

    # 1. Providers list
    provs = tc.get("/api/v1/agents/providers", headers=headers).json()
    assert {p["provider"] for p in provs} == {"antigravity", "codex", "codebuddy", "opencode"}

    # 2. Create session
    sess = tc.post(
        "/api/v1/agents/sessions",
        headers=headers,
        json={
            "provider": "codex",
            "workspace_path": str(repo),
            "title": "重构模块并清理缓存",
        },
    ).json()
    assert sess["status"] == "idle"

    # 3. High-risk prompt (`rm -rf`) is automatically intercepted -> waiting_approval
    risky = tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/prompt",
        headers=headers,
        json={"prompt": "请执行 rm -rf ./build 然后重新构建", "dry_run": True},
    )
    assert risky.status_code == 200
    body = risky.json()
    assert body["status"] == "waiting_approval"
    assert "recursive_force_delete" in body["pending_approval"]["risk_flags"]

    # 4. Deny first, verify status returns to idle
    denied = tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/approve",
        headers=headers,
        json={"decision": "deny", "feedback": "禁止直接 rm -rf"},
    ).json()
    assert denied["status"] == "idle"

    # 5. Send manual-approval prompt and Allow (dry_run)
    tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/prompt",
        headers=headers,
        json={"prompt": "补充单元测试", "require_approval": True, "dry_run": True},
    )
    allowed = tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/approve",
        headers=headers,
        json={"decision": "allow"},
    ).json()
    assert allowed["status"] == "done"

    # 6. Modify file in repo, inspect diff, commit, and export report to Obsidian
    readme.write_text("# Demo\nUpdated by Agent\n", encoding="utf-8")
    diff = tc.get(f"/api/v1/agents/sessions/{sess['id']}/diff", headers=headers).json()
    assert diff["is_git_repo"] is True
    assert "Updated by Agent" in diff["unified_diff"]

    cmt = tc.post(
        f"/api/v1/agents/sessions/{sess['id']}/commit",
        headers=headers,
        json={"message": "feat: update readme"},
    )
    assert cmt.status_code == 200

    logs = tc.get(f"/api/v1/agents/sessions/{sess['id']}/logs", headers=headers).json()
    assert len(logs) >= 4

    exp = tc.post(f"/api/v1/agents/sessions/{sess['id']}/export-note", headers=headers)
    assert exp.status_code == 200
    assert (vault_dir / exp.json()["rel_path"]).exists()


def test_software_catalog_security_renewals_and_cost_ledger(client):
    tc, vault_dir, _ = client
    headers = {"Authorization": "Bearer hm_phase3_token_123456"}

    # 1. Secret sanitizer blocks plaintext password/API key in software_catalog
    blocked = tc.post(
        "/api/v1/software",
        headers=headers,
        json={
            "name": "BadTool",
            "category": "dev",
            "account_identifier": "password: MyPlainPassword123",
        },
    )
    assert blocked.status_code == 422

    # 2. Add valid software with renewal in 15 days -> auto 7-day advance reminder
    renewal_date = (datetime.now() + timedelta(days=15)).strftime("%Y-%m-%d")
    sw = tc.post(
        "/api/v1/software",
        headers=headers,
        json={
            "name": "Cursor Pro",
            "category": "ai",
            "platforms": ["mac"],
            "official_url": "https://cursor.com",
            "account_identifier": "h***@gmail.com",
            "auth_method": "oauth_github",
            "vault_uri": "bitwarden://item/cursor-pro",
            "billing_cycle": "monthly",
            "price_amount": 20.0,
            "price_currency": "USD",
            "next_renewal_at": renewal_date,
        },
    ).json()

    rems = tc.get("/api/v1/reminders", headers=headers).json()
    sw_rem = [r for r in rems if r["linked_entity_id"] == sw["id"]]
    assert len(sw_rem) == 1
    assert sw_rem[0]["severity"] == "critical"

    # 3. Create Obsidian installation guide & dispatch install to Agent Hub
    note = tc.post(f"/api/v1/software/{sw['id']}/note", headers=headers)
    assert note.status_code == 200
    assert (vault_dir / note.json()["rel_path"]).exists()

    disp = tc.post(f"/api/v1/software/{sw['id']}/dispatch-install", headers=headers)
    assert disp.status_code == 200
    assert disp.json()["status"] == "waiting_approval"

    # 4. Record costs & revenues -> verify Cost Summary
    tc.post(
        "/api/v1/costs",
        headers=headers,
        json={
            "category": "ai_api",
            "title": "Gemini API 月度调用",
            "amount": 100.0,
            "currency": "CNY",
        },
    )
    tc.post(
        "/api/v1/costs",
        headers=headers,
        json={
            "category": "business_revenue",
            "title": "SaaS 种子客户年费",
            "amount": 598.0,
            "currency": "CNY",
        },
    )
    summary = tc.get("/api/v1/costs/summary", headers=headers).json()
    assert summary["monthly_recurring_software"] == pytest.approx(144.0, rel=0.01)
    assert summary["total_out"] == 100.0
    assert summary["total_in"] == 598.0
    assert summary["net_balance"] == 498.0
    assert len(summary["upcoming_renewals"]) == 1

    # 5. Unified Cmd+K search finds software & agent session
    sr = tc.get("/api/v1/search?q=Cursor&scope=all", headers=headers).json()
    assert len(sr["software_items"]) >= 1
    assert len(sr["agent_sessions"]) >= 1


def test_antigravity_cli_json_parser_and_resume_cmd(monkeypatch: pytest.MonkeyPatch):
    from app.core import agent_hub as ah

    raw_lines = [
        "W1209 warning noise line",
        '{"conversation_id":"conv-abc-123","status":"SUCCESS","response":"AGY已联通\\n",'
        '"usage":{"input_tokens":10000,"output_tokens":200,"thinking_tokens":100}}',
    ]
    reply, conv_id, cost = ah._parse_agy_json(raw_lines)
    assert reply == "AGY已联通"
    assert conv_id == "conv-abc-123"
    assert cost == pytest.approx(0.0155, rel=0.01)

    monkeypatch.setattr(ah, "_which_expanded", lambda b, explicit_env=None: "/opt/homebrew/bin/agy")
    hub = ah.AgentExecutionHub()
    cmd_first = hub._build_command("antigravity", "hello", workspace_path="/tmp")
    assert cmd_first == ["/opt/homebrew/bin/agy", "--output-format", "json", "-p", "hello"]

    cmd_resume = hub._build_command(
        "antigravity", "follow up", workspace_path="/tmp", external_session_id="conv-abc-123"
    )
    assert cmd_resume == [
        "/opt/homebrew/bin/agy",
        "--output-format",
        "json",
        "--conversation",
        "conv-abc-123",
        "-p",
        "follow up",
    ]


def test_codebuddy_and_opencode_cli_adapters(
    client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    from app.core import agent_hub as ah

    tc, _, _ = client
    headers = {"Authorization": "Bearer hm_phase3_token_123456"}
    workspace = str(tmp_path)

    # 1. Verify providers endpoint lists all 4 coding agents including opencode
    provs = tc.get("/api/v1/agents/providers", headers=headers).json()
    assert {p["provider"] for p in provs} == {"antigravity", "codex", "codebuddy", "opencode"}

    # 2. Create an OpenCode session
    created = tc.post(
        "/api/v1/agents/sessions",
        headers=headers,
        json={"provider": "opencode", "title": "OpenCode Test", "workspace_path": workspace},
    )
    assert created.status_code == 201
    assert created.json()["provider"] == "opencode"

    # 3. Verify CodeBuddy & OpenCode command builders (first turn & resume)
    monkeypatch.setattr(
        ah,
        "_which_expanded",
        lambda b, explicit_env=None: f"/opt/homebrew/bin/{b}",
    )
    hub = ah.AgentExecutionHub()

    cb_cmd = hub._build_command("codebuddy", "fix bug", workspace_path="/tmp")
    assert cb_cmd == [
        "/opt/homebrew/bin/codebuddy",
        "-p",
        "--output-format",
        "json",
        "--",
        "fix bug",
    ]
    cb_resume = hub._build_command(
        "codebuddy", "next", workspace_path="/tmp", external_session_id="cb-sess-99"
    )
    assert cb_resume == [
        "/opt/homebrew/bin/codebuddy",
        "-p",
        "--output-format",
        "json",
        "--resume",
        "cb-sess-99",
        "--",
        "next",
    ]

    oc_cmd = hub._build_command("opencode", "check repo", workspace_path=workspace)
    assert oc_cmd == [
        "/opt/homebrew/bin/opencode",
        "run",
        "--format",
        "json",
        "--dir",
        workspace,
        "--",
        "check repo",
    ]
    oc_resume = hub._build_command(
        "opencode", "apply fix", workspace_path=workspace, external_session_id="ses_xyz123"
    )
    assert oc_resume == [
        "/opt/homebrew/bin/opencode",
        "run",
        "--format",
        "json",
        "--dir",
        workspace,
        "--session",
        "ses_xyz123",
        "--",
        "apply fix",
    ]

    # 4. Verify JSON/JSONL parsers
    cb_reply, cb_sid, cb_cost = ah._parse_codebuddy_json(
        [
            '{"type":"result","result":"CodeBuddy已完成修复","session_id":"cb-sess-99","total_cost_usd":0.0123}'
        ]
    )
    assert cb_reply == "CodeBuddy已完成修复"
    assert cb_sid == "cb-sess-99"
    assert cb_cost == pytest.approx(0.0123, rel=0.01)

    oc_reply, oc_sid, oc_cost = ah._parse_opencode_jsonl(
        [
            '{"type":"text","sessionID":"ses_xyz123","part":{"text":"OpenCode 已检查完成"}}',
            '{"type":"step_finish","sessionID":"ses_xyz123","part":{"cost":0.0045}}',
        ]
    )
    assert oc_reply == "OpenCode 已检查完成"
    assert oc_sid == "ses_xyz123"
    assert oc_cost == pytest.approx(0.0045, rel=0.01)

    # 5. Verify missing CLI & missing Node.js prerequisite diagnostics + setup guides
    monkeypatch.setattr(ah, "_which_expanded", lambda b, explicit_env=None: None)
    monkeypatch.setattr(ah, "_gemini_api_key", lambda: "")
    missing_provs = tc.get("/api/v1/agents/providers", headers=headers).json()
    by_id = {p["provider"]: p for p in missing_provs}
    for name in ("antigravity", "codex", "codebuddy", "opencode"):
        info = by_id[name]
        assert info["available"] is False
        assert len(info["missing_items"]) >= 1
        assert len(info["prerequisites"]) >= 2
        assert info["install_command"]
        assert info["auth_command"]
        assert info["docs_url"].startswith("https://")
        assert len(info["setup_steps"]) >= 3
    assert any("Node.js" in m for m in by_id["codex"]["missing_items"])
    assert any("Node.js" in m for m in by_id["codebuddy"]["missing_items"])


def test_cross_platform_windows_helpers(monkeypatch: pytest.MonkeyPatch):
    import importlib.util
    import platform as plat
    import sys
    import urllib.request
    from pathlib import Path

    from app.core import agent_hub as ah

    # 1. Windows system proxy detection via urllib.request.getproxies()
    monkeypatch.delenv("HTTP_PROXY", raising=False)
    monkeypatch.delenv("HTTPS_PROXY", raising=False)
    monkeypatch.delenv("http_proxy", raising=False)
    monkeypatch.delenv("https_proxy", raising=False)
    monkeypatch.setattr(plat, "system", lambda: "Windows")
    monkeypatch.setattr(
        urllib.request,
        "getproxies",
        lambda: {"http": "127.0.0.1:7890", "https": "http://127.0.0.1:7890"},
    )
    proxies = ah._detect_system_proxy()
    assert proxies["HTTP_PROXY"] == "http://127.0.0.1:7890"
    assert proxies["HTTPS_PROXY"] == "http://127.0.0.1:7890"

    # 2. Windows .cmd command wrapper & %APPDATA%\npm PATH expansion
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setenv("APPDATA", r"C:\Users\demo\AppData\Roaming")
    assert ah._normalize_exec_cmd([r"C:\npm\codex.cmd", "--version"]) == [
        "cmd",
        "/C",
        r"C:\npm\codex.cmd",
        "--version",
    ]
    win_dirs = ah._extra_bin_dirs()
    assert any("npm" in d for d in win_dirs)

    # 3. build_sidecar.py Windows target triple fallback
    script_path = Path(__file__).resolve().parents[1] / "scripts" / "build_sidecar.py"
    spec = importlib.util.spec_from_file_location("build_sidecar_mod", script_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    def _fail_rustc(*args, **kwargs):
        raise OSError("rustc unavailable")

    monkeypatch.setattr(mod.subprocess, "check_output", _fail_rustc)
    monkeypatch.setattr(mod.platform, "system", lambda: "Windows")
    monkeypatch.setattr(mod.platform, "machine", lambda: "AMD64")
    assert mod.detect_target_triple() == "x86_64-pc-windows-msvc"


def test_software_ai_install_guide_note(client, monkeypatch: pytest.MonkeyPatch):
    tc, vault_dir, _ = client
    headers = {"Authorization": "Bearer hm_phase3_token_123456"}
    from app.api import software as sw_api

    sw = tc.post(
        "/api/v1/software",
        headers=headers,
        json={
            "name": "OrbStack",
            "category": "ops",
            "official_url": "https://orbstack.dev",
            "billing_cycle": "free",
        },
    ).json()

    async def fake_llm_guide(**kwargs):
        return (
            {
                "markdown": (
                    "## 1. 软件简介与核心用途\n\n轻量高速容器与 Linux 虚拟机工具。\n\n"
                    "## 2. 安装与升级方式\n\n```bash\nbrew install --cask orbstack\n```\n"
                )
            },
            {"provider_name": "DeepSeek", "model": "deepseek-flash"},
        )

    monkeypatch.setattr(sw_api, "complete_default_llm_json", fake_llm_guide)
    res = tc.post(f"/api/v1/software/{sw['id']}/note", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["generated_by_llm"] is True
    assert "DeepSeek" in (body["model_used"] or "")
    content = (vault_dir / body["rel_path"]).read_text(encoding="utf-8")
    assert "brew install --cask orbstack" in content
