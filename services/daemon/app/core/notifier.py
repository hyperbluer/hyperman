"""Notification channels: macOS Notification Center + Bark APNs push."""

from __future__ import annotations

import json
import logging
import platform
import shutil
import subprocess
from typing import Any
from urllib.parse import quote

import httpx
from sqlalchemy.orm import Session

from app.api.ws import event_hub
from app.config import settings
from app.core.ids import utc_now_iso
from app.core.url_guard import validate_outbound_url
from app.db.database import get_session_factory
from app.db.models import SystemSetting

logger = logging.getLogger("hyperman.notifier")

_PUSH_PREFS_KEY = "push_preferences"

PUSH_RULE_DEFINITIONS: list[dict[str, str]] = [
    {
        "id": "due_reminders",
        "name_zh": "定时提醒与到期待办",
        "name_en": "Due Reminders & Todos",
        "cycle_zh": "每 15 秒扫描检查",
        "cycle_en": "Every 15 seconds",
        "desc_zh": "到点自动推送自定义提醒、待办截止与 K12 错题间隔复习提醒",
        "desc_en": "Fires scheduled reminders, due todos & K12 spaced-review alerts",
    },
    {
        "id": "market_alerts",
        "name_zh": "投资快讯与异动推送",
        "name_en": "Market News & Alerts",
        "cycle_zh": "每 10 分钟同步三源快讯",
        "cycle_en": "Every 10 minutes",
        "desc_zh": "同步财联社/东方财富/同花顺快讯并对命中自选池的高优催化推送告警",
        "desc_en": "Syncs 3 news feeds and alerts on high-relevance watchlist catalysts",
    },
    {
        "id": "daily_backup_alert",
        "name_zh": "数据热备失败告警",
        "name_en": "Daily Backup Failure Alert",
        "cycle_zh": "每日 23:30 (UTC) 热备检查",
        "cycle_en": "Daily 23:30 UTC",
        "desc_zh": "每日 SQLite 在线热备或 Obsidian Git 推送失败时主动发送高优告警",
        "desc_en": "Critical alert when daily SQLite snapshot or Git push fails",
    },
    {
        "id": "agent_approval",
        "name_zh": "开发 Agent 高危审批推送",
        "name_en": "Coding Agent Approval Alert",
        "cycle_zh": "实时事件触发",
        "cycle_en": "Real-time event",
        "desc_zh": "本机编码 Agent 命中高危操作等待审批时立即推送至桌面/手机/微信",
        "desc_en": "Instant alert when a local coding agent waits for Allow/Deny",
    },
    {
        "id": "routines",
        "name_zh": "每日早间晨报 & AI 定时自动化推送",
        "name_en": "Morning Brief & Scheduled AI Routines",
        "cycle_zh": "按各自动化任务自定义计划触发",
        "cycle_en": "Per routine schedule",
        "desc_zh": (
            "包含内置每日早间晨报与自定义 AI 自动化任务，在「AI 定时自动化」页可改时间与通道"
        ),
        "desc_en": (
            "Includes built-in Daily Morning Brief and custom AI routines "
            "(configurable schedule & channels)"
        ),
    },
]


def _default_push_prefs() -> dict[str, dict[str, bool]]:
    return {
        "channels": {"desktop": True, "bark": True, "wechat": True},
        "rules": {r["id"]: True for r in PUSH_RULE_DEFINITIONS},
    }


def load_push_preferences(db: Session | None = None) -> dict[str, dict[str, bool]]:
    prefs = _default_push_prefs()
    own_session = db is None
    sess = db or get_session_factory()()
    try:
        row = sess.get(SystemSetting, _PUSH_PREFS_KEY)
        if row and row.value:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                if isinstance(parsed.get("channels"), dict):
                    for k in prefs["channels"]:
                        if k in parsed["channels"]:
                            prefs["channels"][k] = bool(parsed["channels"][k])
                if isinstance(parsed.get("rules"), dict):
                    for k in prefs["rules"]:
                        if k in parsed["rules"]:
                            prefs["rules"][k] = bool(parsed["rules"][k])
    except Exception:
        pass
    finally:
        if own_session:
            sess.close()
    return prefs


def save_push_preferences(
    db: Session,
    *,
    channels: dict[str, bool] | None = None,
    rules: dict[str, bool] | None = None,
) -> dict[str, dict[str, bool]]:
    prefs = load_push_preferences(db)
    if channels:
        for k, v in channels.items():
            if k in prefs["channels"]:
                prefs["channels"][k] = bool(v)
    if rules:
        for k, v in rules.items():
            if k in prefs["rules"]:
                prefs["rules"][k] = bool(v)
    now = utc_now_iso()
    encoded = json.dumps(prefs, ensure_ascii=False)
    row = db.get(SystemSetting, _PUSH_PREFS_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_PUSH_PREFS_KEY, value=encoded, updated_at=now))
    db.commit()
    return prefs


def build_push_config_payload(db: Session) -> dict[str, Any]:
    from app.core.wechat_clawbot import wechat_clawbot

    prefs = load_push_preferences(db)
    wx_status = wechat_clawbot.get_public_status()
    wx_state = str(wx_status.get("status") or "disconnected")
    wx_ready = wx_state == "connected"
    wx_expired = wx_state == "expired"
    bark_ready = bool((settings.bark_url or "").strip())
    desktop_ready = True

    channels = [
        {
            "id": "desktop",
            "name_zh": "桌面原生通知 & 应用内浮窗",
            "name_en": "Desktop Native & In-App Toast",
            "enabled": prefs["channels"]["desktop"],
            "configured": desktop_ready,
            "status_text_zh": (
                "桌面在线" if event_hub.has_desktop_client else "已就绪（桌面打开时触发）"
            ),
            "status_text_en": "Desktop Online" if event_hub.has_desktop_client else "Ready",
        },
        {
            "id": "bark",
            "name_zh": "Bark (iOS 强提醒推送)",
            "name_en": "Bark (iOS Push)",
            "enabled": prefs["channels"]["bark"],
            "configured": bark_ready,
            "status_text_zh": "已配置 Bark URL" if bark_ready else "未配置（可在系统设置填写）",
            "status_text_en": "Configured" if bark_ready else "Not configured",
        },
        {
            "id": "wechat",
            "name_zh": "微信 ClawBot 推送",
            "name_en": "WeChat ClawBot Push",
            "enabled": prefs["channels"]["wechat"],
            "configured": wx_ready,
            "status_text_zh": (
                "已扫码绑定"
                if wx_ready
                else "会话已过期（请在系统设置重新扫码）"
                if wx_expired
                else "未绑定（可在系统设置扫码）"
            ),
            "status_text_en": (
                "Connected"
                if wx_ready
                else "Expired (re-scan in Settings)"
                if wx_expired
                else "Not connected"
            ),
        },
    ]

    active_channel_ids = [c["id"] for c in channels if c["enabled"]]
    rules = [
        {
            **meta,
            "enabled": prefs["rules"].get(meta["id"], True),
            "channels": active_channel_ids,
        }
        for meta in PUSH_RULE_DEFINITIONS
    ]
    return {"channels": channels, "rules": rules}


_MACOS_BUNDLE_ID = "com.hyperman.desktop"


def send_macos_notification(title: str, body: str) -> tuple[bool, str]:
    """Optional macOS headless fallback when Hyperman.app is not connected.

    Never invokes `osascript` (which attributes notifications to Script Editor and
    launches Script Editor on click). When `Hyperman.app` is running, native macOS
    notifications are delivered directly via Tauri (`com.hyperman.desktop`).
    """
    if platform.system() != "Darwin":
        return True, "dispatched via cross-platform desktop WS notification"

    if event_hub.has_desktop_client:
        return True, "delivered via Hyperman.app native notification"

    tn = shutil.which("terminal-notifier")
    if tn:
        try:
            subprocess.run(
                [
                    tn,
                    "-title",
                    title,
                    "-message",
                    body,
                    "-sound",
                    "Glass",
                    "-sender",
                    _MACOS_BUNDLE_ID,
                    "-activate",
                    _MACOS_BUNDLE_ID,
                ],
                check=True,
                capture_output=True,
                timeout=5,
            )
            return True, "sent via terminal-notifier (Hyperman bundle)"
        except Exception as exc:
            logger.warning("terminal-notifier failed: %s", exc)
            return False, str(exc)

    return False, "Hyperman.app not connected (osascript disabled to avoid Script Editor)"


async def send_bark_notification(
    title: str,
    body: str,
    *,
    severity: str = "normal",
    deep_link: str | None = None,
    bark_url_override: str | None = None,
) -> tuple[bool, str]:
    bark_base = (bark_url_override or settings.bark_url or "").strip().rstrip("/")
    if not bark_base:
        return False, "bark_url not configured"
    try:
        bark_base = validate_outbound_url(bark_base, allow_private=True)
    except ValueError as exc:
        return False, f"invalid bark_url: {exc}"

    payload: dict[str, Any] = {
        "title": title,
        "body": body,
        "group": "Hyperman",
    }
    if severity == "critical":
        payload["level"] = "timeSensitive"
        payload["sound"] = "alarm"
    elif severity == "silent":
        payload["level"] = "passive"

    if deep_link:
        base = (settings.tailscale_base_url or f"http://127.0.0.1:{settings.port}").rstrip("/")
        payload["url"] = (
            deep_link if deep_link.startswith("http") else f"{base}/{deep_link.lstrip('/')}"
        )

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            # Support both standard Bark base URL (https://api.day.app/<key>) via POST or GET
            resp = await client.post(bark_base, json=payload)
            if resp.status_code >= 400:
                fallback = f"{bark_base}/{quote(title)}/{quote(body)}"
                resp = await client.get(fallback)
            resp.raise_for_status()
            return True, f"HTTP {resp.status_code}"
    except Exception as exc:
        logger.warning("Bark notification failed: %s", exc)
        return False, str(exc)


async def dispatch_notification(
    title: str,
    body: str,
    *,
    severity: str = "normal",
    deep_link: str | None = None,
    bark_url: str | None = None,
    category: str | None = None,
    channels_override: list[str] | None = None,
) -> dict[str, Any]:
    if severity == "silent":
        return {
            "macos": {"ok": False, "detail": "silent mode"},
            "bark": {"ok": False, "detail": "silent mode"},
        }

    prefs = load_push_preferences()
    if category and not prefs["rules"].get(category, True):
        return {
            "skipped": True,
            "reason": f"push rule '{category}' disabled",
            "macos": {"ok": False, "detail": "rule disabled"},
            "desktop_ws": {"ok": False, "detail": "rule disabled"},
            "bark": {"ok": False, "detail": "rule disabled"},
            "wechat": {"ok": False, "detail": "rule disabled"},
        }

    ch = prefs["channels"]
    allowed_set = (
        {str(c).strip().lower() for c in channels_override if str(c).strip()}
        if channels_override is not None
        else None
    )

    def _channel_enabled(name: str) -> bool:
        if allowed_set is not None and name not in allowed_set:
            return False
        return bool(ch.get(name, True))

    if _channel_enabled("desktop"):
        await event_hub.broadcast(
            "notification.dispatch",
            {
                "title": title,
                "body": body,
                "severity": severity,
                "deep_link": deep_link,
            },
        )
        mac_ok, mac_detail = send_macos_notification(title, body)
        ws_result = {"ok": True, "detail": "broadcasted to Hyperman.app"}
    else:
        mac_ok, mac_detail = False, "desktop channel disabled"
        ws_result = {"ok": False, "detail": "desktop channel disabled"}

    if _channel_enabled("bark"):
        bark_ok, bark_detail = await send_bark_notification(
            title,
            body,
            severity=severity,
            deep_link=deep_link,
            bark_url_override=bark_url,
        )
    else:
        bark_ok, bark_detail = False, "bark channel disabled"

    if _channel_enabled("wechat"):
        from app.core.wechat_clawbot import wechat_clawbot

        wx_ok, wx_detail = await wechat_clawbot.send_notification(
            title,
            body,
            deep_link=deep_link,
        )
    else:
        wx_ok, wx_detail = False, "wechat channel disabled"

    return {
        "macos": {"ok": mac_ok, "detail": mac_detail},
        "desktop_ws": ws_result,
        "bark": {"ok": bark_ok, "detail": bark_detail},
        "wechat": {"ok": wx_ok, "detail": wx_detail},
    }
