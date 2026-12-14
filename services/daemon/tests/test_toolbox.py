"""Unit tests for Toolbox utility APIs (Weather, Offline QR Code, Quick Translate)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HYPERMAN_HOME", str(tmp_path / "hyperman_home"))
    monkeypatch.setenv("HYPERMAN_AUTH_TOKEN", "hm_toolbox_test_token_123")

    from app import config as cfg_module
    from app.api import auth as auth_module
    from app.api import toolbox as toolbox_module
    from app.api import ws as ws_module
    from app.db import database as db_module

    fresh = cfg_module.load_settings()
    cfg_module.settings = fresh
    auth_module.settings = fresh
    ws_module.settings = fresh
    db_module.settings = fresh
    toolbox_module._weather_cache.clear()

    from app.main import create_app

    app = create_app()
    with TestClient(app) as tc:
        yield tc, toolbox_module


def test_toolbox_qrcode_weather_and_translate(client, monkeypatch: pytest.MonkeyPatch):
    tc, toolbox_module = client
    headers = {"Authorization": "Bearer hm_toolbox_test_token_123"}

    # 1. Offline SVG QR code generation
    qr = tc.post(
        "/api/v1/toolbox/qrcode",
        headers=headers,
        json={"text": "https://hyperman.local", "scale": 5},
    )
    assert qr.status_code == 200
    assert qr.json()["svg_data_uri"].startswith("data:image/svg+xml;base64,")
    assert qr.json()["text_length"] == len("https://hyperman.local")

    # 2. Weather endpoint (mocked Open-Meteo response, preset city skips geocoding)
    class _FakeResp:
        def __init__(self, payload):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None, **kwargs):
            if "open-meteo.com/v1/forecast" in url:
                return _FakeResp(
                    {
                        "current": {
                            "temperature_2m": 18.4,
                            "apparent_temperature": 17.6,
                            "relative_humidity_2m": 58,
                            "weather_code": 1,
                            "wind_speed_10m": 11.2,
                        },
                        "daily": {
                            "time": ["2026-12-09", "2026-12-10", "2026-12-11"],
                            "temperature_2m_min": [11.0, 10.5, 12.0],
                            "temperature_2m_max": [19.5, 18.0, 20.1],
                            "weather_code": [1, 61, 0],
                        },
                    }
                )
            return _FakeResp({"responseData": {"translatedText": "Hello World"}})

    monkeypatch.setattr(toolbox_module, "_build_async_client", lambda *a, **kw: _FakeClient())

    w = tc.get("/api/v1/toolbox/weather?city=上海", headers=headers)
    assert w.status_code == 200
    wdata = w.json()
    assert wdata["city"] == "上海"
    assert wdata["temperature_c"] == 18.4
    assert wdata["icon"] == "partly-cloudy"
    assert len(wdata["daily"]) == 3

    # 3. Quick Translate (LLM mocked -> ok, then fallback MyMemory -> ok)
    async def fake_llm_json(**kwargs):
        return (
            {"translated_text": "你好，世界", "detected_source_lang": "en"},
            {"model": "deepseek-chat"},
        )

    monkeypatch.setattr(toolbox_module, "complete_default_llm_json", fake_llm_json)
    tr_llm = tc.post(
        "/api/v1/toolbox/translate",
        headers=headers,
        json={"text": "Hello World", "source_lang": "auto", "target_lang": "zh-CN"},
    )
    assert tr_llm.status_code == 200
    assert tr_llm.json()["translated_text"] == "你好，世界"
    assert tr_llm.json()["engine"] == "llm"

    async def no_llm(**kwargs):
        return None

    monkeypatch.setattr(toolbox_module, "complete_default_llm_json", no_llm)
    tr_fb = tc.post(
        "/api/v1/toolbox/translate",
        headers=headers,
        json={"text": "你好世界", "source_lang": "zh-CN", "target_lang": "en"},
    )
    assert tr_fb.status_code == 200
    assert tr_fb.json()["translated_text"] == "Hello World"
    assert tr_fb.json()["engine"] == "mymemory"
