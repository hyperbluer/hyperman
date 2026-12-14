"""Unit tests for privacy-preserving anonymous install telemetry (daemon client)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest


def test_anonymous_install_id_is_stable_and_irreversible(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "test_token")
    import app.config as cfg_module
    from app.core import telemetry

    monkeypatch.setattr(cfg_module.settings, "hyperman_home", tmp_path)
    monkeypatch.setattr(telemetry, "_read_raw_machine_id", lambda: "FAKE-HARDWARE-UUID-1234")

    id1 = telemetry.get_anonymous_install_id()
    id2 = telemetry.get_anonymous_install_id()
    assert id1 == id2
    assert re.match(r"^hm_[a-f0-9]{32}$", id1)
    assert "FAKE" not in id1


@pytest.mark.asyncio
async def test_telemetry_opt_out(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "test_token")
    import app.config as cfg_module
    from app.core import telemetry

    monkeypatch.setattr(cfg_module.settings, "hyperman_home", tmp_path)
    monkeypatch.setattr(cfg_module.settings, "telemetry_enabled", False)
    sent = await telemetry.send_anonymous_ping(force=True)
    assert sent is False


@pytest.mark.asyncio
async def test_telemetry_ping_payload_and_daily_dedup(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "test_token")
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    import app.config as cfg_module
    from app.core import telemetry

    monkeypatch.setattr(cfg_module.settings, "hyperman_home", tmp_path)
    monkeypatch.setattr(cfg_module.settings, "telemetry_enabled", True)
    monkeypatch.setattr(cfg_module.settings, "telemetry_url", "https://hyperman.space/api/ping")
    monkeypatch.setattr(telemetry, "_read_raw_machine_id", lambda: "FAKE-HARDWARE-UUID-5678")

    posted: list[tuple[str, dict[str, Any]]] = []

    class _FakeResponse:
        status_code = 200

    class _FakeClient:
        async def __aenter__(self) -> _FakeClient:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def post(self, url: str, json: dict[str, Any]) -> _FakeResponse:
            posted.append((url, json))
            return _FakeResponse()

    monkeypatch.setattr(telemetry, "_build_async_client", lambda url, timeout=8.0: _FakeClient())

    first = await telemetry.send_anonymous_ping()
    second = await telemetry.send_anonymous_ping()

    assert first is True
    assert second is False
    assert len(posted) == 1
    url, payload = posted[0]
    assert url == "https://hyperman.space/api/ping"
    assert re.match(r"^hm_[a-f0-9]{32}$", payload["install_id"])
    assert payload["version"] == cfg_module.settings.version
    assert (tmp_path / "telemetry_state.json").exists()
