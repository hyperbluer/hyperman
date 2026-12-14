"""Privacy-preserving anonymous install counter (one-way salted hardware hash)."""

from __future__ import annotations

import functools
import hashlib
import json
import logging
import os
import platform
import re
import subprocess
import uuid
from datetime import UTC, datetime
from pathlib import Path

import app.config as cfg_module
from app.core.llm_client import _build_async_client

logger = logging.getLogger("hyperman.telemetry")

_SALT = "hyperman-anonymous-install-v1"
_PLATFORM_UUID_RE = re.compile(r'"IOPlatformUUID"\s*=\s*"([^"]+)"')


@functools.lru_cache(maxsize=1)
def _read_raw_machine_id() -> str:
    """Read OS-level machine UUID locally (never transmitted in plaintext)."""
    sysname = platform.system().lower()
    try:
        if sysname == "darwin":
            out = subprocess.check_output(
                ["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"],
                text=True,
                timeout=3.0,
                stderr=subprocess.DEVNULL,
            )
            m = _PLATFORM_UUID_RE.search(out)
            if m and m.group(1).strip():
                return m.group(1).strip()
        elif sysname == "windows":
            import winreg  # type: ignore[import-not-found]

            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography"
            ) as key:
                val, _ = winreg.QueryValueEx(key, "MachineGuid")
                if val:
                    return str(val).strip()
        else:
            for candidate in (Path("/etc/machine-id"), Path("/var/lib/dbus/machine-id")):
                if candidate.exists():
                    text = candidate.read_text(encoding="utf-8").strip()
                    if text:
                        return text
    except Exception:
        pass
    return ""


def get_anonymous_install_id() -> str:
    """Return a stable, irreversible `hm_<32 hex>` anonymous installation ID."""
    raw = _read_raw_machine_id()
    if not raw:
        fallback_path = cfg_module.settings.hyperman_home / "install_id"
        if fallback_path.exists():
            raw = fallback_path.read_text(encoding="utf-8").strip()
        if not raw:
            raw = str(uuid.uuid4())
            try:
                fallback_path.write_text(raw + "\n", encoding="utf-8")
            except OSError:
                pass
    digest = hashlib.sha256(f"{_SALT}:{raw}".encode()).hexdigest()[:32]
    return f"hm_{digest}"


def _normalized_os_arch() -> tuple[str, str]:
    sysname = platform.system().lower()
    if sysname == "darwin":
        os_name = "macos"
    elif sysname == "windows":
        os_name = "windows"
    else:
        os_name = sysname or "unknown"

    machine = platform.machine().lower()
    if machine in {"arm64", "aarch64"}:
        arch = "arm64"
    elif machine in {"x86_64", "amd64"}:
        arch = "x64"
    else:
        arch = machine or "unknown"
    return os_name, arch


def _state_path() -> Path:
    return cfg_module.settings.hyperman_home / "telemetry_state.json"


def _already_pinged_today() -> bool:
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    path = _state_path()
    if not path.exists():
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return (
            data.get("last_ping_day") == today
            and data.get("version") == cfg_module.settings.version
        )
    except Exception:
        return False


def _mark_pinged_today() -> None:
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    try:
        _state_path().write_text(
            json.dumps(
                {"last_ping_day": today, "version": cfg_module.settings.version},
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    except OSError:
        pass


def build_ping_payload() -> dict[str, str]:
    os_name, arch = _normalized_os_arch()
    return {
        "install_id": get_anonymous_install_id(),
        "version": cfg_module.settings.version,
        "os": os_name,
        "arch": arch,
        "locale": cfg_module.settings.ui_locale or "zh-CN",
    }


async def send_anonymous_ping(force: bool = False) -> bool:
    """Send at most one anonymous install/active ping per UTC day. Never raises."""
    if os.environ.get("HYPERMAN_TELEMETRY_DISABLED", "").strip() in {"1", "true", "yes"}:
        return False
    if os.environ.get("PYTEST_CURRENT_TEST") and not force:
        return False
    if not cfg_module.settings.telemetry_enabled:
        return False
    if not force and _already_pinged_today():
        return False

    url = (
        os.environ.get("HYPERMAN_TELEMETRY_URL", "").strip()
        or cfg_module.settings.telemetry_url
    )
    if not url:
        return False

    payload = build_ping_payload()
    try:
        async with _build_async_client(url, timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            if 200 <= resp.status_code < 300:
                _mark_pinged_today()
                logger.info("Anonymous telemetry ping ok (%s)", payload["install_id"][:12])
                return True
            logger.warning("Anonymous telemetry ping HTTP %s", resp.status_code)
    except Exception as exc:
        logger.warning("Anonymous telemetry ping skipped: %s", exc)
    return False
