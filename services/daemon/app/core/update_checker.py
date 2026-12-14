"""Version update checker fetching official release metadata with proxy & allowlist protection."""

from __future__ import annotations

import logging
import platform
import time
from typing import Any
from urllib.parse import urlparse

from app import config as cfg_module
from app.core.ids import utc_now_iso
from app.core.llm_client import _build_async_client

logger = logging.getLogger("hyperman.update_checker")

LATEST_META_URL = "https://hyperman.space/meta/latest.json"
CHANGELOG_META_URL = "https://hyperman.space/meta/changelog.json"
DEFAULT_WEBSITE_URL = "https://hyperman.space"
DEFAULT_REPO_URL = "https://github.com/hyperbluer/hyperman"
_CACHE_TTL_SECONDS = 1800.0  # 30 minutes

_ALLOWED_DOWNLOAD_HOSTS = ("hyperman.space", "github.com")

_cache: tuple[float, dict[str, Any]] | None = None


def parse_semver(version: str) -> tuple[int, int, int]:
    cleaned = (version or "").strip().lstrip("vV")
    base = cleaned.split("-", 1)[0].split("+", 1)[0]
    parts = base.split(".")
    nums: list[int] = []
    for i in range(3):
        try:
            nums.append(int(parts[i]) if i < len(parts) else 0)
        except ValueError:
            nums.append(0)
    return nums[0], nums[1], nums[2]


def is_newer_version(latest: str, current: str) -> bool:
    return parse_semver(latest) > parse_semver(current)


def _is_allowed_release_url(url: str | None) -> str | None:
    raw = (url or "").strip()
    if not raw:
        return None
    try:
        parsed = urlparse(raw)
        if parsed.scheme not in {"https", "http"}:
            return None
        host = (parsed.hostname or "").lower()
        if any(host == h or host.endswith(f".{h}") for h in _ALLOWED_DOWNLOAD_HOSTS):
            return raw
    except Exception:
        return None
    return None


def detect_platform_download_key() -> str:
    sysname = platform.system().lower()
    machine = platform.machine().lower()
    if sysname == "darwin":
        if machine in {"arm64", "aarch64"}:
            return "macos_arm64"
        return "macos_x64"
    if sysname == "windows":
        return "windows_x64"
    return "macos_arm64"


def _sanitize_downloads(raw_downloads: Any) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    if not isinstance(raw_downloads, dict):
        return result
    for key in ("macos_arm64", "macos_x64", "windows_x64"):
        entry = raw_downloads.get(key)
        if not isinstance(entry, dict):
            continue
        safe_url = _is_allowed_release_url(entry.get("url"))
        safe_mirror = _is_allowed_release_url(entry.get("mirror_url"))
        result[key] = {
            "available": bool(entry.get("available")) and bool(safe_url),
            "label": str(entry.get("label") or key),
            "filename": str(entry.get("filename") or ""),
            "size": str(entry.get("size") or "") or None,
            "url": safe_url or "",
            "mirror_url": safe_mirror,
        }
    return result


def clear_update_cache() -> None:
    global _cache
    _cache = None


async def check_for_updates(*, force: bool = False) -> dict[str, Any]:
    """Fetch remote release metadata (with 30-min cache) and compare against current version."""
    global _cache
    now_mono = time.monotonic()
    current_version = cfg_module.settings.version
    platform_key = detect_platform_download_key()

    if not force and _cache is not None and (now_mono - _cache[0]) < _CACHE_TTL_SECONDS:
        cached = dict(_cache[1])
        cached["current_version"] = current_version
        cached["has_update"] = is_newer_version(
            str(cached.get("latest_version") or ""), current_version
        )
        return cached

    checked_at = utc_now_iso()
    try:
        async with _build_async_client(LATEST_META_URL, timeout=8.0) as client:
            resp = await client.get(
                LATEST_META_URL,
                headers={"User-Agent": f"Hyperman/{current_version}"},
            )
            resp.raise_for_status()
            raw = resp.json()

        if not isinstance(raw, dict) or not raw.get("latest_version"):
            raise ValueError("Invalid latest.json payload")

        latest_version = str(raw["latest_version"]).strip()
        downloads = _sanitize_downloads(raw.get("downloads"))
        matched = downloads.get(platform_key)
        preferred_url = (
            matched["url"]
            if matched and matched.get("available") and matched.get("url")
            else (_is_allowed_release_url(raw.get("website_url")) or DEFAULT_WEBSITE_URL)
        )

        payload: dict[str, Any] = {
            "current_version": current_version,
            "latest_version": latest_version,
            "has_update": is_newer_version(latest_version, current_version),
            "released_at": str(raw.get("released_at") or ""),
            "summary": raw.get("summary") or {},
            "website_url": _is_allowed_release_url(raw.get("website_url")) or DEFAULT_WEBSITE_URL,
            "repo_url": _is_allowed_release_url(raw.get("repo_url")) or DEFAULT_REPO_URL,
            "changelog_url": (
                _is_allowed_release_url(raw.get("changelog_url")) or CHANGELOG_META_URL
            ),
            "platform_key": platform_key,
            "download_url": preferred_url,
            "downloads": downloads,
            "checked_at": checked_at,
            "online": True,
        }
        _cache = (now_mono, dict(payload))
        return payload
    except Exception as exc:
        logger.debug("Update check failed (offline/unreachable): %s", exc)
        return {
            "current_version": current_version,
            "latest_version": current_version,
            "has_update": False,
            "released_at": "",
            "summary": {},
            "website_url": DEFAULT_WEBSITE_URL,
            "repo_url": DEFAULT_REPO_URL,
            "changelog_url": CHANGELOG_META_URL,
            "platform_key": platform_key,
            "download_url": DEFAULT_WEBSITE_URL,
            "downloads": {},
            "checked_at": checked_at,
            "online": False,
        }
