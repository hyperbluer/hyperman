"""Native WeChat ClawBot (Tencent iLink Bot API) client: QR login, long-poll, push & commands."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import os
import random
import re
import time
import uuid
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
import segno
from cryptography.hazmat.primitives import padding as crypto_padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from sqlalchemy import select

from app.api.ws import event_hub
from app.config import settings
from app.core.agent_hub import _detect_system_proxy, agent_hub
from app.core.ai_router import triage_inbox_item
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import stream_llm_chat
from app.core.memory_engine import create_memory, list_memories
from app.core.sanitizer import SensitiveContentError, assert_no_secrets
from app.core.study_engine import (
    SUPPORTED_EXTS,
    _next_review_iso,
    ask_study_tutor,
    create_study_reminder,
    generate_targeted_quiz,
    get_active_study_profile,
    infer_subject,
    parse_subjects,
    save_uploaded_material,
)
from app.core.url_guard import make_scoped_token, validate_outbound_url, write_secret_file
from app.db.database import get_session_factory
from app.db.models import AgentSession, InboxItem, StudyMaterial, StudyMistake, Todo

logger = logging.getLogger("hyperman.wechat_clawbot")

DEFAULT_ILINK_BASE_URL = "https://ilinkai.weixin.qq.com"
CDN_DOWNLOAD_BASE = "https://novac2c.cdn.weixin.qq.com/c2c/download"
CHANNEL_VERSION = "2.4.6"
STUDY_CAPTURE_TTL_SECONDS = 600.0
MAX_WECHAT_MEDIA_BYTES = 30 * 1024 * 1024
_URL_RE = re.compile(r"https?://[^\s]+", re.IGNORECASE)
_HEX32_RE = re.compile(r"^[0-9a-fA-F]{32}$")

_SUBJECT_ALIASES: dict[str, str] = {
    "语文": "语文",
    "语": "语文",
    "chinese": "语文",
    "数学": "数学",
    "数": "数学",
    "math": "数学",
    "英语": "英语",
    "英": "英语",
    "english": "英语",
    "物理": "物理",
    "化学": "化学",
    "生物": "生物",
    "历史": "历史",
    "地理": "地理",
    "道法": "道法",
    "道德与法治": "道法",
    "政治": "政治",
    "科学": "科学",
}


def decode_wechat_aes_key(raw_key: str) -> bytes | None:
    """Decode WeChat iLink AES-128 key from 32-char hex, base64(16B), or base64(32-char hex)."""
    s = (raw_key or "").strip()
    if not s:
        return None
    if _HEX32_RE.fullmatch(s):
        return bytes.fromhex(s)
    try:
        padded = s + "=" * (-len(s) % 4)
        decoded = base64.b64decode(padded)
    except Exception:
        return None
    if len(decoded) == 16:
        return decoded
    if len(decoded) == 32:
        try:
            as_text = decoded.decode("ascii")
            if _HEX32_RE.fullmatch(as_text):
                return bytes.fromhex(as_text)
        except Exception:
            return None
    return None


def decrypt_wechat_aes_ecb(ciphertext: bytes, key: bytes) -> bytes:
    """Decrypt WeChat CDN AES-128-ECB + PKCS7 padded media payload."""
    if not ciphertext or len(ciphertext) % 16 != 0:
        return ciphertext
    cipher = Cipher(algorithms.AES(key), modes.ECB())
    decryptor = cipher.decryptor()
    padded = decryptor.update(ciphertext) + decryptor.finalize()
    try:
        unpadder = crypto_padding.PKCS7(128).unpadder()
        return unpadder.update(padded) + unpadder.finalize()
    except ValueError:
        return ciphertext


def _detect_ext_from_bytes(data: bytes, fallback: str = ".jpg") -> str:
    if data.startswith(b"%PDF"):
        return ".pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data.startswith(b"\xd0\xcf\x11\xe0"):
        return ".doc"
    if data.startswith(b"PK\x03\x04"):
        return ".docx"
    return fallback


def _match_subject_token(token: str, subjects: list[str]) -> str | None:
    cleaned = token.strip().strip("【】[]()（）:：")
    if not cleaned:
        return None
    lower = cleaned.lower()
    for s in subjects:
        if lower == s.lower():
            return s
    mapped = _SUBJECT_ALIASES.get(cleaned) or _SUBJECT_ALIASES.get(lower)
    if mapped:
        for s in subjects:
            if s.lower() == mapped.lower():
                return s
        return mapped
    return None


def _infer_subject_from_text(text: str, subjects: list[str], fallback: str | None = None) -> str:
    lower = text.lower()
    for s in subjects:
        if s.lower() in lower:
            return s
    if any(k in lower for k in ("数学", "口算", "算术", "方程", "几何", "应用题", "竖式", "奥数")):
        return "数学"
    if any(k in lower for k in ("英语", "english", "unit", "单词", "默写单词", "语法", "完形")):
        return "英语"
    if any(k in lower for k in ("语文", "古诗", "作文", "生字", "背诵", "课文", "默写", "拼音")):
        return "语文"
    if fallback:
        return fallback
    return subjects[0] if subjects else "数学"


def generate_qr_svg_data_uri(content: str) -> str:
    """Render a crisp offline QR code as a data:image/svg+xml URI (zero third-party leakage)."""
    qr = segno.make(content, error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="svg", scale=6, border=2, dark="#0f172a", light="#ffffff")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/svg+xml;base64,{encoded}"


def _random_wechat_uin() -> str:
    val = str(random.randint(100_000_000, 4_294_967_295))
    return base64.b64encode(val.encode("utf-8")).decode("ascii")


def _resolve_wechat_proxy_url() -> str | None:
    proxy_url = (os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or "").strip()
    if proxy_url:
        return proxy_url
    proxy_env = _detect_system_proxy()
    return (proxy_env.get("https_proxy") or proxy_env.get("http_proxy") or "").strip() or None


def _wechat_client_kwargs(
    timeout: float | httpx.Timeout,
    *,
    follow_redirects: bool = False,
    direct: bool = False,
) -> tuple[dict[str, Any], bool]:
    """Build httpx.AsyncClient kwargs honoring macOS/Windows system proxy when active."""
    kwargs: dict[str, Any] = {"timeout": timeout}
    if follow_redirects:
        kwargs["follow_redirects"] = True
    if direct:
        kwargs["trust_env"] = False
        return kwargs, False
    proxy_url = _resolve_wechat_proxy_url()
    if proxy_url:
        kwargs["proxy"] = proxy_url
        return kwargs, True
    return kwargs, False


def _format_wechat_network_error(exc: Exception) -> str:
    text = str(exc).strip()
    lower = text.lower()
    if isinstance(exc, (httpx.ConnectError, httpx.ProxyError)) or any(
        hint in lower
        for hint in (
            "nodename nor servname",
            "name or service not known",
            "temporary failure in name resolution",
            "getaddrinfo",
            "errno 8",
        )
    ):
        return "网络或 DNS 暂不可达（Mac 休眠、切换 Wi-Fi 或代理变动后常见），后台正在自动重连…"
    if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
        return "微信 iLink 连接超时，后台正在自动重连…"
    return text[:200] or exc.__class__.__name__


@dataclass
class ClawBotState:
    enabled: bool = True
    desensitized_push: bool = False
    baseurl: str = DEFAULT_ILINK_BASE_URL
    bot_token: str = ""
    ilink_bot_id: str = ""
    ilink_user_id: str = ""
    context_token: str = ""
    get_updates_buf: str = ""
    status: str = "disconnected"  # disconnected | connected | expired
    last_user_msg_at: str | None = None
    last_error: str | None = None


class WeChatClawBotClient:
    """Manages iLink ClawBot credentials, background long-polling, inbound commands & push."""

    def __init__(self) -> None:
        self._state = ClawBotState()
        self._poll_task: asyncio.Task[None] | None = None
        self._running = False
        self._last_poll_activity: float = 0.0
        self._consecutive_poll_errors: int = 0
        # user_id -> (subject, monotonic_expires_at) for multi-message teacher homework forwarding
        self._study_capture_mode: dict[str, tuple[str, float]] = {}

    @property
    def session_file(self) -> Path:
        return settings.hyperman_home / "clawbot_session.json"

    @property
    def state(self) -> ClawBotState:
        return self._state

    def _load_state(self) -> None:
        path = self.session_file
        if not path.exists():
            self._state = ClawBotState()
            return
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            self._state = ClawBotState(
                enabled=bool(raw.get("enabled", True)),
                desensitized_push=bool(raw.get("desensitized_push", False)),
                baseurl=str(raw.get("baseurl") or DEFAULT_ILINK_BASE_URL).rstrip("/"),
                bot_token=str(raw.get("bot_token") or ""),
                ilink_bot_id=str(raw.get("ilink_bot_id") or ""),
                ilink_user_id=str(raw.get("ilink_user_id") or ""),
                context_token=str(raw.get("context_token") or ""),
                get_updates_buf=str(raw.get("get_updates_buf") or ""),
                status=str(raw.get("status") or "disconnected"),
                last_user_msg_at=raw.get("last_user_msg_at"),
                last_error=raw.get("last_error"),
            )
        except Exception as exc:
            logger.warning("Failed loading clawbot_session.json: %s", exc)
            self._state = ClawBotState()

    def _save_state(self) -> None:
        write_secret_file(
            self.session_file,
            json.dumps(asdict(self._state), ensure_ascii=False, indent=2),
        )

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "AuthorizationType": "ilink_bot_token",
            "Authorization": f"Bearer {self._state.bot_token}",
            "X-WECHAT-UIN": _random_wechat_uin(),
            "iLink-App-Id": "bot",
            "iLink-App-ClientVersion": "132102",
        }

    def get_public_status(self) -> dict[str, Any]:
        return {
            "status": self._state.status,
            "enabled": self._state.enabled,
            "desensitized_push": self._state.desensitized_push,
            "ilink_bot_id": self._state.ilink_bot_id or None,
            "ilink_user_id": self._state.ilink_user_id or None,
            "has_context_token": bool(self._state.context_token),
            "polling_active": bool(self._poll_task and not self._poll_task.done()),
            "last_user_msg_at": self._state.last_user_msg_at,
            "last_error": self._state.last_error,
        }

    def update_config(
        self,
        *,
        enabled: bool | None = None,
        desensitized_push: bool | None = None,
    ) -> dict[str, Any]:
        if enabled is not None:
            self._state.enabled = enabled
        if desensitized_push is not None:
            self._state.desensitized_push = desensitized_push
        self._save_state()
        return self.get_public_status()

    def start(self) -> None:
        self._load_state()
        self._running = True
        if self._state.status == "connected" and self._state.bot_token:
            self._ensure_poller()

    def stop(self) -> None:
        self._running = False
        if self._poll_task and not self._poll_task.done():
            self._poll_task.cancel()
        self._poll_task = None

    def _ensure_poller(self) -> None:
        if not self._running:
            return
        if self._poll_task and not self._poll_task.done():
            return
        try:
            loop = asyncio.get_running_loop()
            self._last_poll_activity = time.monotonic()
            self._poll_task = loop.create_task(self._poll_loop())
        except RuntimeError:
            pass

    def ensure_alive(self, *, max_stall_seconds: float = 180.0) -> bool:
        """Self-heal long-poller if stopped or wedged across macOS sleep/wake."""
        if not self._running or self._state.status != "connected" or not self._state.bot_token:
            return False
        now = time.monotonic()
        if self._poll_task is None or self._poll_task.done():
            logger.info("WeChat ClawBot watchdog restarting inactive long-poller.")
            self._poll_task = None
            self._ensure_poller()
            return True
        if self._last_poll_activity > 0 and (now - self._last_poll_activity) > max_stall_seconds:
            logger.warning(
                "WeChat ClawBot poller stalled for %.0fs; restarting.",
                now - self._last_poll_activity,
            )
            self._poll_task.cancel()
            self._poll_task = None
            self._ensure_poller()
            return True
        return False

    async def _request_json(
        self,
        method: str,
        url: str,
        *,
        timeout: float | httpx.Timeout,
        headers: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        kwargs, used_proxy = _wechat_client_kwargs(timeout)
        try:
            async with httpx.AsyncClient(**kwargs) as client:
                if method.upper() == "GET":
                    resp = await client.get(url, params=params, headers=headers)
                else:
                    resp = await client.post(url, headers=headers, json=json_body)
                resp.raise_for_status()
                return resp.json()
        except (httpx.ConnectError, httpx.ProxyError, httpx.TimeoutException):
            if not used_proxy:
                raise
            # Proxy may be inactive or misrouted for Tencent domestic endpoints; retry direct once.
            direct_kwargs, _ = _wechat_client_kwargs(timeout, direct=True)
            async with httpx.AsyncClient(**direct_kwargs) as client:
                if method.upper() == "GET":
                    resp = await client.get(url, params=params, headers=headers)
                else:
                    resp = await client.post(url, headers=headers, json=json_body)
                resp.raise_for_status()
                return resp.json()

    async def start_qr_login(self) -> dict[str, Any]:
        """Request a fresh WeChat ClawBot QR code from Tencent iLink."""
        url = f"{DEFAULT_ILINK_BASE_URL}/ilink/bot/get_bot_qrcode"
        data = await self._request_json(
            "GET",
            url,
            timeout=12.0,
            params={"bot_type": "3"},
            headers={"User-Agent": "Mozilla/5.0 Hyperman/0.3"},
        )

        qrcode_id = str(data.get("qrcode") or "")
        qr_content = str(data.get("qrcode_img_content") or "")
        if not qrcode_id or not qr_content:
            raise RuntimeError(f"Unexpected iLink QR response: {data}")

        return {
            "qrcode": qrcode_id,
            "qrcode_url": qr_content,
            "qrcode_svg": generate_qr_svg_data_uri(qr_content),
        }

    async def poll_qr_status(self, qrcode: str) -> dict[str, Any]:
        """Poll scan status; persist bot credentials & start long-poller once confirmed."""
        url = f"{DEFAULT_ILINK_BASE_URL}/ilink/bot/get_qrcode_status"
        data = await self._request_json(
            "GET",
            url,
            timeout=15.0,
            params={"qrcode": qrcode},
            headers={
                "User-Agent": "Mozilla/5.0 Hyperman/0.3",
                "iLink-App-ClientVersion": "1",
            },
        )

        qr_status = str(data.get("status") or "wait")
        if qr_status == "confirmed" and data.get("bot_token"):
            self._state.bot_token = str(data["bot_token"])
            self._state.ilink_bot_id = str(data.get("ilink_bot_id") or "")
            if data.get("ilink_user_id"):
                self._state.ilink_user_id = str(data["ilink_user_id"])
            if data.get("baseurl"):
                self._state.baseurl = str(data["baseurl"]).rstrip("/")
            else:
                self._state.baseurl = DEFAULT_ILINK_BASE_URL
            self._state.status = "connected"
            self._state.last_error = None
            self._save_state()
            self._running = True
            self._ensure_poller()
            await event_hub.broadcast("wechat.status_changed", self.get_public_status())

        return {
            "scan_status": qr_status,
            "bot_status": self.get_public_status(),
        }

    async def disconnect(self) -> dict[str, Any]:
        self.stop()
        self._state = ClawBotState(
            enabled=self._state.enabled,
            desensitized_push=self._state.desensitized_push,
            status="disconnected",
        )
        if self.session_file.exists():
            try:
                self.session_file.unlink()
            except OSError:
                pass
        await event_hub.broadcast("wechat.status_changed", self.get_public_status())
        return self.get_public_status()

    async def send_text(
        self,
        text: str,
        *,
        to_user_id: str | None = None,
        context_token: str | None = None,
    ) -> tuple[bool, str]:
        if self._state.status != "connected" or not self._state.bot_token:
            return False, "wechat_clawbot not connected"

        target_user = (to_user_id or self._state.ilink_user_id or "").strip()
        ctx_tok = (context_token or self._state.context_token or "").strip()
        if not target_user:
            return False, "缺少目标微信用户 ID（请先在微信给 ClawBot 发一条消息）"
        if not ctx_tok:
            return (
                False,
                "缺少会话 context_token（请先在微信给 ClawBot 发任意消息激活 24h 推送窗口）",
            )

        url = f"{self._state.baseurl.rstrip('/')}/ilink/bot/sendmessage"
        payload = {
            "msg": {
                "from_user_id": "",
                "to_user_id": target_user,
                "client_id": uuid.uuid4().hex,
                "message_type": 2,
                "message_state": 2,
                "context_token": ctx_tok,
                "item_list": [
                    {
                        "type": 1,
                        "text_item": {"text": text[:1500]},
                    }
                ],
            },
            "base_info": {"channel_version": CHANNEL_VERSION},
        }
        try:
            data = await self._request_json(
                "POST",
                url,
                timeout=12.0,
                headers=self._auth_headers(),
                json_body=payload,
            )
            ret = data.get("ret", 0)
            errcode = data.get("errcode", 0)
            if ret == -14 or errcode == -14:
                self._state.status = "expired"
                self._state.last_error = "登录态已过期 (-14)，请重新扫码绑定"
                self._save_state()
                await event_hub.broadcast("wechat.status_changed", self.get_public_status())
                return False, self._state.last_error
            if ret != 0 or errcode != 0:
                msg = str(data.get("errmsg") or data)
                friendly = (
                    f"{msg}（若长时间未在微信互动，"
                    "请先给 ClawBot 发任意消息如 /today 刷新推送窗口）"
                )
                self._state.last_error = friendly
                self._save_state()
                return False, friendly
            if self._state.last_error is not None:
                self._state.last_error = None
                self._save_state()
            return True, "sent via WeChat ClawBot"
        except Exception as exc:
            logger.warning("WeChat ClawBot send_text failed: %s", exc)
            friendly = _format_wechat_network_error(exc)
            self._state.last_error = friendly
            return False, friendly

    def _build_hyperman_url(self, deep_link: str | None = None) -> str:
        from app.api.auth import detect_preferred_base_url

        base = detect_preferred_base_url().rstrip("/")
        if not deep_link:
            return base
        return deep_link if deep_link.startswith("http") else f"{base}/{deep_link.lstrip('/')}"

    async def send_notification(
        self,
        title: str,
        body: str,
        *,
        deep_link: str | None = None,
    ) -> tuple[bool, str]:
        if not self._state.enabled:
            return False, "wechat_clawbot disabled"
        if self._state.status != "connected" or not self._state.bot_token:
            return False, "wechat_clawbot not connected"

        link = self._build_hyperman_url(deep_link)
        if self._state.desensitized_push:
            text = f"【Hyperman 提醒】您有 1 条新动态，点击打开查看：\n{link}"
        else:
            text = f"【{title}】\n{body}\n\n👉 打开工作台：{link}"
        return await self.send_text(text)

    async def _poll_loop(self) -> None:
        logger.info("WeChat ClawBot long-poller started.")
        backoff = 2.0
        poll_timeout = httpx.Timeout(connect=10.0, read=45.0, write=10.0, pool=10.0)
        while self._running and self._state.status == "connected" and self._state.bot_token:
            self._last_poll_activity = time.monotonic()
            url = f"{self._state.baseurl.rstrip('/')}/ilink/bot/getupdates"
            body = {
                "get_updates_buf": self._state.get_updates_buf,
                "base_info": {"channel_version": CHANNEL_VERSION},
            }
            try:
                data = await asyncio.wait_for(
                    self._request_json(
                        "POST",
                        url,
                        timeout=poll_timeout,
                        headers=self._auth_headers(),
                        json_body=body,
                    ),
                    timeout=60.0,
                )
                self._last_poll_activity = time.monotonic()

                ret = data.get("ret", 0)
                errcode = data.get("errcode", 0)
                if ret == -14 or errcode == -14:
                    self._state.status = "expired"
                    self._state.last_error = "ClawBot 会话已过期 (-14)，请重新扫码绑定"
                    self._save_state()
                    await event_hub.broadcast("wechat.status_changed", self.get_public_status())
                    break

                if ret != 0 or errcode != 0:
                    self._consecutive_poll_errors += 1
                    errmsg = str(
                        data.get("errmsg") or f"iLink 轮询异常 (ret={ret}, errcode={errcode})"
                    )
                    logger.debug(
                        "WeChat ClawBot poll returned error (retrying in %.1fs): %s",
                        backoff,
                        errmsg,
                    )
                    if self._consecutive_poll_errors >= 2 and self._state.last_error != errmsg:
                        self._state.last_error = errmsg
                        await event_hub.broadcast("wechat.status_changed", self.get_public_status())
                    await asyncio.sleep(backoff)
                    backoff = min(backoff * 2.0, 30.0)
                    continue

                self._consecutive_poll_errors = 0
                state_dirty = False
                if self._state.last_error is not None:
                    self._state.last_error = None
                    state_dirty = True

                new_buf = str(data.get("get_updates_buf") or "")
                if new_buf and new_buf != self._state.get_updates_buf:
                    self._state.get_updates_buf = new_buf
                    state_dirty = True

                if state_dirty:
                    self._save_state()
                    await event_hub.broadcast("wechat.status_changed", self.get_public_status())

                msgs = data.get("msgs") or []
                for msg in msgs:
                    await self._handle_inbound_message(msg)
                backoff = 2.0
            except asyncio.CancelledError:
                break
            except Exception as exc:
                self._last_poll_activity = time.monotonic()
                self._consecutive_poll_errors += 1
                logger.debug("WeChat ClawBot poll error (retrying in %.1fs): %s", backoff, exc)
                if self._consecutive_poll_errors >= 2:
                    friendly = _format_wechat_network_error(exc)
                    if self._state.last_error != friendly:
                        self._state.last_error = friendly
                        await event_hub.broadcast("wechat.status_changed", self.get_public_status())
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2.0, 30.0)
        logger.info("WeChat ClawBot long-poller stopped.")

    def _extract_text(self, msg: dict[str, Any]) -> str:
        parts: list[str] = []
        for item in msg.get("item_list") or []:
            if item.get("type") == 1:
                text_obj = item.get("text_item") or item.get("text") or {}
                if isinstance(text_obj, dict) and text_obj.get("text"):
                    parts.append(str(text_obj["text"]))
                elif isinstance(text_obj, dict) and text_obj.get("content"):
                    parts.append(str(text_obj["content"]))
        return "\n".join(parts).strip()

    def _extract_media_items(self, msg: dict[str, Any]) -> list[dict[str, Any]]:
        """Extract image (type=2) and file (type=4) media descriptors from an iLink message."""
        found: list[dict[str, Any]] = []
        for item in msg.get("item_list") or []:
            itype = item.get("type")
            if itype == 2:
                img = item.get("image_item") or item.get("image") or {}
                if not isinstance(img, dict):
                    continue
                media = img.get("media") if isinstance(img.get("media"), dict) else {}
                enc_param = str(
                    media.get("encrypt_query_param")
                    or media.get("encrypted_query_param")
                    or img.get("encrypt_query_param")
                    or ""
                ).strip()
                full_url = str(media.get("full_url") or img.get("url") or "").strip()
                aes_key = str(
                    img.get("aeskey") or media.get("aes_key") or item.get("aeskey") or ""
                ).strip()
                if full_url or enc_param:
                    found.append(
                        {
                            "kind": "image",
                            "file_name": str(img.get("file_name") or "").strip(),
                            "full_url": full_url,
                            "encrypt_query_param": enc_param,
                            "aes_key": aes_key,
                        }
                    )
            elif itype == 4:
                fobj = item.get("file_item") or item.get("file") or {}
                if not isinstance(fobj, dict):
                    continue
                media = fobj.get("media") if isinstance(fobj.get("media"), dict) else {}
                enc_param = str(
                    media.get("encrypt_query_param")
                    or media.get("encrypted_query_param")
                    or fobj.get("encrypt_query_param")
                    or ""
                ).strip()
                full_url = str(media.get("full_url") or fobj.get("url") or "").strip()
                aes_key = str(
                    media.get("aes_key") or fobj.get("aeskey") or item.get("aeskey") or ""
                ).strip()
                file_name = str(
                    fobj.get("file_name") or fobj.get("filename") or fobj.get("name") or ""
                ).strip()
                if full_url or enc_param:
                    found.append(
                        {
                            "kind": "file",
                            "file_name": file_name,
                            "full_url": full_url,
                            "encrypt_query_param": enc_param,
                            "aes_key": aes_key,
                        }
                    )
        return found

    def _extract_voice_items(self, msg: dict[str, Any]) -> list[dict[str, Any]]:
        """Extract voice note items (iLink type=3 or voice_item/audio_item)."""
        found: list[dict[str, Any]] = []
        for item in msg.get("item_list") or []:
            itype = item.get("type")
            vobj = item.get("voice_item") or item.get("audio_item") or item.get("voice")
            if itype != 3 and not isinstance(vobj, dict):
                continue
            vdict = vobj if isinstance(vobj, dict) else {}
            media = vdict.get("media") if isinstance(vdict.get("media"), dict) else {}
            transcript = str(
                vdict.get("text")
                or vdict.get("asr_text")
                or vdict.get("transcript")
                or item.get("text")
                or ""
            ).strip()
            enc_param = str(
                media.get("encrypt_query_param")
                or media.get("encrypted_query_param")
                or vdict.get("encrypt_query_param")
                or ""
            ).strip()
            full_url = str(media.get("full_url") or vdict.get("url") or "").strip()
            aes_key = str(
                media.get("aes_key") or vdict.get("aeskey") or item.get("aeskey") or ""
            ).strip()
            fmt = str(vdict.get("format") or vdict.get("codec") or "silk").strip().lower()
            file_name = str(vdict.get("file_name") or f"wechat_voice.{fmt}").strip()
            if transcript or full_url or enc_param:
                found.append(
                    {
                        "transcript": transcript,
                        "file_name": file_name,
                        "full_url": full_url,
                        "encrypt_query_param": enc_param,
                        "aes_key": aes_key,
                    }
                )
        return found

    async def _download_and_decrypt_media(self, media_item: dict[str, Any]) -> bytes:
        full_url = str(media_item.get("full_url") or "").strip()
        enc_param = str(media_item.get("encrypt_query_param") or "").strip()
        if full_url:
            url = validate_outbound_url(
                full_url,
                allowed_host_suffixes=("weixin.qq.com", "qpic.cn", "wx.qq.com", "qq.com"),
            )
        elif enc_param:
            url = f"{CDN_DOWNLOAD_BASE}?encrypted_query_param={quote(enc_param, safe='')}"
        else:
            raise ValueError("缺少微信媒体下载链接参数")

        chunks = bytearray()
        dl_kwargs, used_proxy = _wechat_client_kwargs(45.0, follow_redirects=False)
        try:
            async with httpx.AsyncClient(**dl_kwargs) as client:
                async with client.stream(
                    "GET", url, headers={"User-Agent": "Mozilla/5.0 Hyperman/0.3"}
                ) as resp:
                    resp.raise_for_status()
                    async for chunk in resp.aiter_bytes(chunk_size=1024 * 1024):
                        chunks.extend(chunk)
                        if len(chunks) > MAX_WECHAT_MEDIA_BYTES:
                            raise ValueError("附件超过 30MB 上限，请在 Mac 端直接拖入本地文件夹")
        except (httpx.ConnectError, httpx.ProxyError, httpx.TimeoutException):
            if not used_proxy or chunks:
                raise
            direct_kwargs, _ = _wechat_client_kwargs(45.0, follow_redirects=False, direct=True)
            async with httpx.AsyncClient(**direct_kwargs) as client:
                async with client.stream(
                    "GET", url, headers={"User-Agent": "Mozilla/5.0 Hyperman/0.3"}
                ) as resp:
                    resp.raise_for_status()
                    async for chunk in resp.aiter_bytes(chunk_size=1024 * 1024):
                        chunks.extend(chunk)
                        if len(chunks) > MAX_WECHAT_MEDIA_BYTES:
                            raise ValueError("附件超过 30MB 上限，请在 Mac 端直接拖入本地文件夹")

        raw = bytes(chunks)
        if not raw:
            raise ValueError("下载的附件为空")

        aes_raw = str(media_item.get("aes_key") or "").strip()
        if aes_raw:
            key = decode_wechat_aes_key(aes_raw)
            if key:
                raw = decrypt_wechat_aes_ecb(raw, key)
        return raw

    def _get_capture_subject(self, user_id: str) -> str | None:
        entry = self._study_capture_mode.get(user_id)
        if not entry:
            return None
        subject, expires_at = entry
        if time.monotonic() > expires_at:
            self._study_capture_mode.pop(user_id, None)
            return None
        return subject

    def _set_capture_subject(self, user_id: str, subject: str) -> None:
        self._study_capture_mode[user_id] = (
            subject,
            time.monotonic() + STUDY_CAPTURE_TTL_SECONDS,
        )

    def _clear_capture_subject(self, user_id: str) -> str | None:
        entry = self._study_capture_mode.pop(user_id, None)
        return entry[0] if entry else None

    async def _save_study_bytes(
        self,
        *,
        subject: str,
        filename: str,
        content: bytes,
    ) -> tuple[str, str, str, int]:
        """Persist bytes into K12 study_materials/<subject>/ and run local parser/OCR."""
        factory = get_session_factory()

        def _run() -> tuple[str, str, str, int]:
            with factory() as db:
                profile = get_active_study_profile(db)
                mat = save_uploaded_material(db, profile, subject, filename, content)
                return mat.id, mat.rel_path, mat.parse_status, len(mat.extracted_text or "")

        mat_id, rel_path, parse_status, text_len = await asyncio.to_thread(_run)
        await event_hub.broadcast(
            "study.updated",
            {"action": "material_uploaded", "id": mat_id, "source": "wechat_clawbot"},
        )
        return mat_id, rel_path, parse_status, text_len

    async def _handle_inbound_media(
        self,
        media_items: list[dict[str, Any]],
        *,
        user_id: str,
        caption_text: str = "",
    ) -> str:
        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            subjects = parse_subjects(profile.subjects_json)

        capture_subj = self._get_capture_subject(user_id)
        caption_subj = (
            _match_subject_token(caption_text, subjects)
            if caption_text and len(caption_text) <= 8
            else None
        )

        saved_lines: list[str] = []
        last_subject = capture_subj or caption_subj or (subjects[0] if subjects else "数学")
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")

        for idx, m_item in enumerate(media_items, start=1):
            try:
                raw = await self._download_and_decrypt_media(m_item)
            except Exception as exc:
                logger.warning("Failed downloading WeChat media: %s", exc)
                saved_lines.append(f"⚠️ 附件下载失败：{exc}")
                continue

            kind = m_item.get("kind") or "file"
            orig_name = str(m_item.get("file_name") or "").strip()
            if orig_name:
                ext = Path(orig_name).suffix.lower()
                if not ext:
                    ext = _detect_ext_from_bytes(raw, ".jpg" if kind == "image" else ".pdf")
                    filename = f"{orig_name}{ext}"
                else:
                    filename = orig_name
            else:
                ext = _detect_ext_from_bytes(raw, ".jpg" if kind == "image" else ".pdf")
                suffix_idx = f"-{idx}" if len(media_items) > 1 else ""
                tag = "微信作业图片" if kind == "image" else "微信作业文件"
                filename = f"{stamp}{suffix_idx}-{tag}{ext}"

            if Path(filename).suffix.lower() not in SUPPORTED_EXTS:
                saved_lines.append(
                    f"⚠️ 暂不支持 {Path(filename).suffix.lower() or '该格式'}（{filename}），"
                    "请转发 PDF / Word (.docx/.doc) / 图片 / TXT。"
                )
                continue

            if capture_subj:
                subject = capture_subj
                self._set_capture_subject(user_id, subject)
            elif caption_subj:
                subject = caption_subj
            elif orig_name:
                subject = infer_subject(Path(orig_name), subjects)
            elif caption_text:
                subject = _infer_subject_from_text(caption_text, subjects)
            else:
                subject = subjects[0] if subjects else "数学"
            last_subject = subject

            try:
                _mid, rel_path, parse_status, text_len = await self._save_study_bytes(
                    subject=subject,
                    filename=filename,
                    content=raw,
                )
            except Exception as exc:
                logger.warning("Failed saving WeChat study material %s: %s", filename, exc)
                saved_lines.append(f"⚠️ 保存失败（{filename}）：{exc}")
                continue

            if parse_status == "ok":
                status_tip = f"已解析 {text_len} 字"
            elif parse_status == "empty_scanned":
                status_tip = "图片/扫描件暂未识别到文字，可在工作台用 AI 视觉解析"
            else:
                status_tip = f"已入库（状态：{parse_status}）"
            saved_lines.append(f"• [{subject}] {rel_path}（{status_tip}）")

        if not saved_lines:
            return ""

        footer = f"\n💡 发「/出题 {last_subject}」可立即基于资料库出卷并生成可打印 PDF。"
        if not capture_subj:
            footer += "\n📌 提示：先发「/作业 数学」（或语文/英语）再连续转发，可自动归入指定学科。"
        return "📚 已收到老师转发的作业资料并归档：\n" + "\n".join(saved_lines) + footer

    async def _handle_inbound_message(self, msg: dict[str, Any]) -> None:
        # Ignore outgoing bot echoes (message_type == 2)
        if msg.get("message_type") == 2:
            return
        from_user = str(msg.get("from_user_id") or "").strip()
        if not from_user or from_user == self._state.ilink_bot_id:
            return

        # Enforce owner sender authorization once bound
        if self._state.ilink_user_id and from_user != self._state.ilink_user_id:
            logger.warning(
                "Rejected unauthorized WeChat ClawBot message from %s (bound owner: %s)",
                from_user[:16],
                self._state.ilink_user_id[:16],
            )
            return

        ctx_token = str(msg.get("context_token") or "").strip()
        if not self._state.ilink_user_id:
            self._state.ilink_user_id = from_user
        if ctx_token:
            self._state.context_token = ctx_token
        self._state.last_user_msg_at = utc_now_iso()
        self._state.last_error = None
        self._save_state()
        await event_hub.broadcast("wechat.status_changed", self.get_public_status())

        text = self._extract_text(msg)
        voice_items = self._extract_voice_items(msg)
        media_items = self._extract_media_items(msg)

        if voice_items:
            voice_reply = await self._handle_inbound_voice(voice_items, user_id=from_user)
            if voice_reply:
                await self.send_text(voice_reply, to_user_id=from_user, context_token=ctx_token)
            return

        if media_items:
            media_reply = await self._handle_inbound_media(
                media_items,
                user_id=from_user,
                caption_text=text,
            )
            if media_reply:
                await self.send_text(media_reply, to_user_id=from_user, context_token=ctx_token)
            if text and text.startswith("/"):
                cmd_reply = await self.process_user_command(text, user_id=from_user)
                if cmd_reply:
                    await self.send_text(cmd_reply, to_user_id=from_user, context_token=ctx_token)
            return

        if not text:
            return

        reply = await self.process_user_command(text, user_id=from_user)
        if reply:
            await self.send_text(reply, to_user_id=from_user, context_token=ctx_token)

    def _build_tokenized_url(self, path: str, *, scope: str | None = None) -> str:
        base = self._build_hyperman_url(path)
        raw_tok = (
            make_scoped_token(settings.auth_token, scope, ttl_seconds=7200)
            if scope
            else settings.auth_token
        )
        tok = quote(raw_tok, safe="")
        sep = "&" if "?" in base else "?"
        return f"{base}{sep}token={tok}"

    async def _handle_study_overview(self) -> str:
        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            mats = list(
                db.scalars(
                    select(StudyMaterial).where(StudyMaterial.profile_id == profile.id)
                ).all()
            )
            mistakes = list(
                db.scalars(
                    select(StudyMistake).where(
                        StudyMistake.profile_id == profile.id,
                        StudyMistake.mastery_status != "mastered",
                    )
                ).all()
            )
            by_subj = Counter(m.subject for m in mats)
            now_iso = utc_now_iso()
            due_cnt = sum(1 for m in mistakes if m.next_review_at and m.next_review_at <= now_iso)
            weak_pts = Counter((m.subject, m.knowledge_point) for m in mistakes).most_common(3)
            prof_name = profile.name
            prof_grade = profile.grade

        subj_summary = (
            "、".join(f"{s} {c}份" for s, c in by_subj.items()) if by_subj else "暂无资料"
        )
        weak_str = (
            "；".join(f"[{s}]{kp}({cnt}次)" for (s, kp), cnt in weak_pts)
            if weak_pts
            else "暂无薄弱考点"
        )
        return (
            f"🎓 K12 学习辅导（{prof_name} · {prof_grade}）\n"
            f"• 本地资料库：{len(mats)} 份（{subj_summary}）\n"
            f"• 未掌握错题：{len(mistakes)} 题（今日待复盘 {due_cnt} 题）\n"
            f"• 薄弱考点：{weak_str}\n\n"
            "📌 常用 K12 微信指令：\n"
            "• 直接转发 PDF / Word / 作业照片 → 自动存资料库\n"
            "• /作业 数学 → 开启 10 分钟收集模式（转发群文字/图/文件自动归类）\n"
            "• /作业 数学 <文字内容> → 立即保存文字作业到资料库\n"
            "• /出题 数学 [题数] [基础|标准|拔高] → 针对性出卷并生成打印 PDF\n"
            "• /错题 数学 <题目> → 快速记错题并设次日复盘\n"
            "• /讲题 [学科] <题目> → 家长速看解析与讲题话术"
        )

    async def _handle_study_homework_cmd(self, rest: str, *, user_id: str) -> str:
        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            subjects = parse_subjects(profile.subjects_json)

        cleaned = rest.strip()
        if not cleaned:
            default_subj = self._get_capture_subject(user_id) or (
                subjects[0] if subjects else "数学"
            )
            self._set_capture_subject(user_id, default_subj)
            return (
                f"📂 已进入【{default_subj}】作业资料收集模式（10 分钟内有效）。\n"
                "现在直接把老师发的文字作业、作业图片、PDF 或 Word 转发给我，都会自动存进资料库！\n"
                "• 切换学科请发：/作业 语文 或 /作业 英语\n"
                "• 发「结束」可退出收集模式。"
            )

        # Split first line/token to detect optional leading subject
        parts = re.split(r"[\s\n]+", cleaned, maxsplit=1)
        first_subj = _match_subject_token(parts[0], subjects)
        if first_subj and len(parts) == 1:
            self._set_capture_subject(user_id, first_subj)
            return (
                f"📂 已开启【{first_subj}】作业资料收集模式（10 分钟内有效）。\n"
                "现在直接转发老师在群里发的文字作业、作业照片、PDF 或 Word 给我，"
                "都会自动归档到对应学科文件夹并解析！\n"
                "发「结束」退出收集模式。"
            )

        if first_subj:
            subject = first_subj
            body = parts[1].strip()
        else:
            subject = self._get_capture_subject(user_id) or _infer_subject_from_text(
                cleaned, subjects
            )
            body = cleaned

        try:
            assert_no_secrets(body)
        except SensitiveContentError as exc:
            return f"🛡️ 安全拦截：{exc}"

        stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
        filename = f"{stamp}-微信作业.md"
        md_content = (
            f"# {subject}作业（微信转发 {datetime.now().strftime('%Y-%m-%d %H:%M')}）\n\n"
            f"{body}\n"
        ).encode()
        _mid, rel_path, _status, text_len = await self._save_study_bytes(
            subject=subject,
            filename=filename,
            content=md_content,
        )
        return (
            f"📚 已将老师文字作业存入【{subject}】资料库：\n"
            f"• 文件：{rel_path}（{text_len} 字）\n"
            f"💡 发送「/出题 {subject}」即可基于该作业出同步练习卷并生成打印 PDF！"
        )

    async def _handle_study_quiz_cmd(self, rest: str, *, user_id: str) -> str:
        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            subjects = parse_subjects(profile.subjects_json)

            subject = self._get_capture_subject(user_id) or (subjects[0] if subjects else "数学")
            question_count = 5
            difficulty = "standard"
            include_mistakes = True
            focus_tokens: list[str] = []

            tokens = [t.strip() for t in re.split(r"\s+", rest.strip()) if t.strip()]
            for tok in tokens:
                low = tok.lower()
                matched_subj = _match_subject_token(tok, subjects)
                if matched_subj:
                    subject = matched_subj
                    continue
                m_cnt = re.fullmatch(r"(\d{1,2})题?", tok)
                if m_cnt:
                    question_count = max(1, min(15, int(m_cnt.group(1))))
                    continue
                if low in {"基础", "简单", "basic", "easy"}:
                    difficulty = "basic"
                    continue
                if low in {"标准", "同步", "standard", "normal"}:
                    difficulty = "standard"
                    continue
                if low in {"拔高", "难题", "提高", "拓展", "challenge", "hard"}:
                    difficulty = "challenge"
                    continue
                if low in {"不含错题", "仅资料", "no_mistakes"}:
                    include_mistakes = False
                    continue
                focus_tokens.append(tok)

            focus_note = " ".join(focus_tokens).strip() or None
            if focus_note:
                try:
                    assert_no_secrets(focus_note)
                except SensitiveContentError as exc:
                    return f"🛡️ 安全拦截：{exc}"

            quiz, by_llm = await generate_targeted_quiz(
                db,
                profile=profile,
                subject=subject,
                material_ids=[],
                question_count=question_count,
                difficulty=difficulty,
                include_mistakes=include_mistakes,
                focus_note=focus_note,
            )
            await event_hub.broadcast(
                "study.updated",
                {"action": "quiz_generated", "id": quiz.id, "source": "wechat_clawbot"},
            )
            questions = json.loads(quiz.questions_json or "[]")
            sources = json.loads(quiz.source_titles_json or "[]")
            prof_grade = profile.grade
            quiz_id = quiz.id
            quiz_title = quiz.title
            quiz_total = quiz.total_count

        diff_cn = {"basic": "基础", "standard": "标准", "challenge": "拔高"}.get(
            difficulty, difficulty
        )
        blank_pdf_url = self._build_tokenized_url(
            f"/api/v1/study/quizzes/{quiz_id}/pdf?include_answers=false",
            scope=f"quiz_pdf:{quiz_id}",
        )
        answer_pdf_url = self._build_tokenized_url(
            f"/api/v1/study/quizzes/{quiz_id}/pdf?include_answers=true",
            scope=f"quiz_pdf:{quiz_id}",
        )

        src_line = (
            f"📚 参考校内资料：{'、'.join(str(s) for s in sources[:2])}"
            + (f" 等{len(sources)}份" if len(sources) > 2 else "")
            if sources
            else "📚 参考：当前年级同步考点"
        )
        preview_lines: list[str] = []
        for q in questions[:3]:
            stem = re.sub(r"\s+", " ", str(q.get("stem") or "")).strip()
            if len(stem) > 46:
                stem = stem[:46] + "…"
            preview_lines.append(f"{q.get('index', '')}. [{q.get('type', '题')}] {stem}")
        if len(questions) > 3:
            preview_lines.append(f"…共 {quiz_total} 题，完整排版请打开下方 PDF")

        mode_tag = "AI 针对性组卷" if by_llm else "校内原题精选"
        return (
            f"📝 {quiz_title}\n"
            f"年级：{prof_grade} | {subject} · {quiz_total}题 · {diff_cn}（{mode_tag}）\n"
            f"{src_line}\n\n"
            + "\n".join(preview_lines)
            + "\n\n"
            f"🖨️ 学生空白卷 PDF（点开直接打印）：\n{blank_pdf_url}\n\n"
            f"🔑 家长答案解析 PDF：\n{answer_pdf_url}"
        )

    async def _handle_study_mistake_cmd(self, rest: str, *, user_id: str) -> str:
        cleaned = rest.strip()
        if not cleaned:
            return "用法：/错题 数学 <错题题干>（示例：/错题 数学 12.6÷0.28 计算小数点移错位）"
        try:
            assert_no_secrets(cleaned)
        except SensitiveContentError as exc:
            return f"🛡️ 安全拦截：{exc}"

        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            subjects = parse_subjects(profile.subjects_json)
            parts = re.split(r"[\s\n]+", cleaned, maxsplit=1)
            first_subj = _match_subject_token(parts[0], subjects)
            if first_subj and len(parts) > 1:
                subject = first_subj
                q_text = parts[1].strip()
            else:
                subject = self._get_capture_subject(user_id) or _infer_subject_from_text(
                    cleaned, subjects
                )
                q_text = cleaned

            now = utc_now_iso()
            next_rev = _next_review_iso(1)
            kp = f"{subject}高频易错"
            mk = StudyMistake(
                id=new_ulid("stk"),
                profile_id=profile.id,
                subject=subject,
                knowledge_point=kp,
                error_reason="concept",
                question_text=q_text[:1000],
                source_ref="微信快速录入",
                mastery_status="unmastered",
                review_count=0,
                next_review_at=next_rev,
                created_at=now,
                updated_at=now,
            )
            db.add(mk)
            rem = create_study_reminder(
                db,
                title=f"复盘{subject}错题：{q_text[:28]}",
                remind_at=next_rev,
                mistake_id=mk.id,
            )
            mk.reminder_id = rem.id
            db.commit()
            await event_hub.broadcast("study.updated", {"action": "mistake_created", "id": mk.id})

        return (
            f"📌 已记入【{subject}】错题本并设置明日复盘提醒：\n"
            f"• {q_text[:120]}\n"
            f"💡 发「/出题 {subject}」会自动针对该错题生成巩固变式卷！"
        )

    async def _handle_study_tutor_cmd(self, rest: str, *, user_id: str) -> str:
        cleaned = rest.strip()
        if not cleaned:
            return "用法：/讲题 [学科] <题目内容>（示例：/讲题 数学 鸡兔同笼共35头94足）"
        try:
            assert_no_secrets(cleaned)
        except SensitiveContentError as exc:
            return f"🛡️ 安全拦截：{exc}"

        factory = get_session_factory()
        with factory() as db:
            profile = get_active_study_profile(db)
            subjects = parse_subjects(profile.subjects_json)
            parts = re.split(r"[\s\n]+", cleaned, maxsplit=1)
            first_subj = _match_subject_token(parts[0], subjects)
            if first_subj and len(parts) > 1:
                subject = first_subj
                q_text = parts[1].strip()
            else:
                subject = self._get_capture_subject(user_id) or _infer_subject_from_text(
                    cleaned, subjects
                )
                q_text = cleaned

            res = await ask_study_tutor(
                db,
                profile=profile,
                subject=subject,
                mode="parent",
                question=q_text,
            )

        steps = "\n".join(f"{i}. {s}" for i, s in enumerate(res["guidance_steps"][:4], start=1))
        tip = (
            f"\n💡 讲给孩子听：{res['parent_teaching_tip']}"
            if res.get("parent_teaching_tip")
            else ""
        )
        return (
            f"🧑‍🏫 家长速看解析（{res['grade']} · {subject} | 考点：{res['knowledge_point']}）\n"
            f"答案与思路：{res['answer_summary']}\n\n"
            f"{steps}{tip}"
        )

    async def process_user_command(self, text: str, *, user_id: str = "_default") -> str:
        """Process inbound WeChat command or capture text directly into Hyperman."""
        trimmed = text.strip()
        lower = trimmed.lower()
        factory = get_session_factory()

        if lower in {"/help", "help", "帮助", "?"}:
            link = self._build_hyperman_url("/")
            return (
                "Hyperman 微信指令指南：\n"
                "【日常与个人助理 Agent】\n"
                "• 直接发文字/链接 → 自动收入收件箱并 AI 分诊\n"
                "• /ask <问题>（或 问 <问题>）→ 调用个人助理智能体（自动查待办/笔记/记忆）\n"
                "• /记住 <内容> → 沉淀长期个人记忆；/记忆 [关键词] → 检索长期记忆\n"
                "• /todo <内容> → 立即新建待办\n"
                "• /today → 查看今日重点待办与状态\n"
                "• 允许 / 拒绝 → 审批最近一条等待中的 Agent 操作\n\n"
                "【K12 学习辅导】\n"
                "• 直接转发 PDF / Word / 作业照片 → 自动存资料库并解析\n"
                "• /k12 → 查看学习概览与薄弱点\n"
                "• /作业 数学 [内容] → 存老师文字作业，或开启10分钟连续收集模式\n"
                "• /出题 数学 [题数] [基础|标准|拔高] → 针对性出卷并生成打印 PDF\n"
                "• /错题 数学 <题目> → 快速记错题并设复盘提醒\n"
                "• /讲题 [学科] <题目> → 家长速看分步解析\n"
                f"• 工作台入口：{link}"
            )

        if lower in {"结束", "退出", "/exit", "退出收集", "取消收集"}:
            prev_subj = self._clear_capture_subject(user_id)
            if prev_subj:
                return (
                    f"✅ 已退出【{prev_subj}】作业资料收集模式。\n"
                    f"发送「/出题 {prev_subj}」可立即基于资料库出卷并生成打印 PDF。"
                )

        # --- K12 Study Commands ---
        if lower in {"/k12", "k12", "/学习", "学习情况", "学习概览"}:
            return await self._handle_study_overview()

        if lower.startswith("/k12 "):
            sub = trimmed[5:].strip()
            sub_low = sub.lower()
            if sub_low.startswith(("出题", "出卷")):
                return await self._handle_study_quiz_cmd(sub[2:].strip(), user_id=user_id)
            if sub_low.startswith(("作业", "存资料")):
                return await self._handle_study_homework_cmd(sub[2:].strip(), user_id=user_id)
            if sub_low.startswith("存 "):
                return await self._handle_study_homework_cmd(sub[2:].strip(), user_id=user_id)
            if sub_low.startswith("错题"):
                return await self._handle_study_mistake_cmd(sub[2:].strip(), user_id=user_id)
            if sub_low.startswith("讲题"):
                return await self._handle_study_tutor_cmd(sub[2:].strip(), user_id=user_id)
            return await self._handle_study_homework_cmd(sub, user_id=user_id)

        for prefix in ("/作业", "/存资料", "存作业 ", "存资料 "):
            if trimmed.startswith(prefix) and (
                len(trimmed) == len(prefix)
                or prefix.endswith(" ")
                or trimmed[len(prefix)].isspace()
            ):
                return await self._handle_study_homework_cmd(
                    trimmed[len(prefix) :].strip(), user_id=user_id
                )

        for prefix in ("/出题", "/出卷", "出题 ", "出卷 "):
            if trimmed.startswith(prefix) and (
                len(trimmed) == len(prefix)
                or prefix.endswith(" ")
                or trimmed[len(prefix)].isspace()
            ):
                return await self._handle_study_quiz_cmd(
                    trimmed[len(prefix) :].strip(), user_id=user_id
                )

        for prefix in ("/错题", "记错题 "):
            if trimmed.startswith(prefix) and (
                len(trimmed) == len(prefix)
                or prefix.endswith(" ")
                or trimmed[len(prefix)].isspace()
            ):
                return await self._handle_study_mistake_cmd(
                    trimmed[len(prefix) :].strip(), user_id=user_id
                )

        for prefix in ("/讲题", "讲题 "):
            if trimmed.startswith(prefix) and (
                len(trimmed) == len(prefix)
                or prefix.endswith(" ")
                or trimmed[len(prefix)].isspace()
            ):
                return await self._handle_study_tutor_cmd(
                    trimmed[len(prefix) :].strip(), user_id=user_id
                )

        if lower in {"/today", "today", "今日", "待办"}:
            with factory() as db:
                open_todos = list(
                    db.scalars(
                        select(Todo)
                        .where(Todo.status.in_(["todo", "in_progress"]))
                        .order_by(Todo.priority.asc(), Todo.created_at.desc())
                        .limit(6)
                    ).all()
                )
                pending_inbox = len(
                    db.scalars(select(InboxItem.id).where(InboxItem.status == "pending")).all()
                )
            lines = [f"• [P{t.priority}] {t.title}" for t in open_todos] or ["• 暂无未完成待办"]
            return (
                f"📋 今日概览（待分诊收件箱 {pending_inbox} 条）：\n"
                + "\n".join(lines)
                + f"\n\n👉 {self._build_hyperman_url('/')}"
            )

        if lower in {"允许", "allow", "同意", "拒绝", "deny"}:
            decision = "allow" if lower in {"允许", "allow", "同意"} else "deny"
            with factory() as db:
                waiting = db.scalar(
                    select(AgentSession)
                    .where(AgentSession.status == "waiting_approval")
                    .order_by(AgentSession.updated_at.desc())
                    .limit(1)
                )
                if not waiting:
                    return "当前没有等待审批的 Agent 操作。"
                updated = await agent_hub.resolve_approval(
                    db, waiting, decision=decision, feedback="via WeChat ClawBot"
                )
                return f"🤖 已对 [{updated.provider}] {updated.title} 执行：{decision.upper()}。"

        try:
            assert_no_secrets(trimmed)
        except SensitiveContentError as exc:
            return f"🛡️ 安全拦截：{exc}"

        if lower.startswith("/todo ") or trimmed.startswith("待办 "):
            todo_title = trimmed.split(" ", 1)[1].strip()
            if not todo_title:
                return "用法：/todo 你的待办内容"
            now = utc_now_iso()
            with factory() as db:
                todo = Todo(
                    id=new_ulid("td"),
                    title=todo_title[:200],
                    status="todo",
                    priority=2,
                    tags="[]",
                    created_at=now,
                    updated_at=now,
                )
                db.add(todo)
                db.commit()
                await event_hub.broadcast("todo.updated", {"action": "created", "id": todo.id})
            return f"✅ 已添加待办：{todo_title}"

        if trimmed.startswith(("/记住 ", "记住 ")):
            mem_text = trimmed.split(" ", 1)[1].strip()
            if not mem_text:
                return "用法：/记住 你的偏好、画像或长期事实"
            with factory() as db:
                mem, created = create_memory(
                    db, content=mem_text, category="preference", importance=4, tags=["wechat"]
                )
                await event_hub.broadcast("memories.updated", {"action": "created", "id": mem.id})
            verb = "已记住" if created else "已更新记忆"
            return f"🧠 {verb}：{mem.content}"

        if lower == "/记忆" or trimmed.startswith(("/记忆 ", "记忆 ")):
            kw = trimmed.split(" ", 1)[1].strip() if " " in trimmed else ""
            with factory() as db:
                rows = list_memories(db, query=kw or None, limit=8)
            if not rows:
                return "🧠 暂无匹配的长期记忆。发送「/记住 内容」可添加。"
            lines = [f"• [{m.category}] {m.content}" for m in rows]
            return "🧠 长期记忆：\n" + "\n".join(lines)

        if lower.startswith(("/ask ", "/ai ")) or trimmed.startswith("问 "):
            question = trimmed.split(" ", 1)[1].strip()
            if not question:
                return "用法：/ask 你的问题（例如：/ask 今天有哪些高优待办？）"
            return await self._handle_personal_agent_ask(question)

        # Archive forwarded text straight into study_materials when K12 capture mode is active
        active_capture_subj = self._get_capture_subject(user_id)
        if active_capture_subj and not trimmed.startswith("/"):
            self._set_capture_subject(user_id, active_capture_subj)
            stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
            now_fmt = datetime.now().strftime("%Y-%m-%d %H:%M")
            filename = f"{stamp}-微信作业.md"
            md_content = (
                f"# {active_capture_subj}作业（微信转发 {now_fmt}）\n\n"
                f"{trimmed}\n"
            ).encode()
            _mid, rel_path, _status, text_len = await self._save_study_bytes(
                subject=active_capture_subj,
                filename=filename,
                content=md_content,
            )
            return (
                f"📚 已归档到【{active_capture_subj}】资料库：{rel_path}（{text_len} 字）\n"
                "• 可继续转发下一条作业，发「结束」退出收集，"
                f"或发「/出题 {active_capture_subj}」立即出卷。"
            )

        # Default: capture into Inbox with AI triage
        is_url = bool(_URL_RE.match(trimmed))
        content_type = "url" if is_url else "text"
        triaged = await triage_inbox_item(trimmed, content_type)
        now = utc_now_iso()
        with factory() as db:
            item = InboxItem(
                id=new_ulid("inb"),
                source="ios_shortcut",
                content_type=content_type,
                raw_content=trimmed,
                ai_summary=triaged.get("summary"),
                ai_suggested_type=triaged.get("suggested_type"),
                ai_suggested_payload=json.dumps(
                    triaged.get("suggested_payload") or {}, ensure_ascii=False
                ),
                status="pending",
                created_at=now,
                updated_at=now,
            )
            db.add(item)
            db.commit()
            await event_hub.broadcast("inbox.created", {"id": item.id, "source": "wechat_clawbot"})
        return (
            f"📥 已收入 Hyperman 收件箱（AI 建议：{triaged.get('suggested_type', 'todo')}）\n"
            f"发 /help 可查看全部微信指令。"
        )

    async def _handle_personal_agent_ask(self, question: str) -> str:
        """Run a concise Personal Assistant Agent turn (read tools + web + memory) for WeChat."""
        from app.core.agent_runner import run_headless_personal_agent

        res = await run_headless_personal_agent(
            question,
            system_preamble=(
                "你是 Hyperman 微信端个人助理智能体。请简洁直接地回答问题（适合手机阅读）。"
                "可调用只读工具查询待办、提醒、收件箱、Obsidian 笔记、投研、错题本与三层记忆，"
                "也可调用联网搜索（web_search）与网页阅读（read_web_pages）获取公开信息并注明来源。"
            ),
            feature="wechat_ask",
            source_title=f"WeChat /ask: {question[:40]}",
            allow_write_tools=False,
            max_steps=4,
            include_mcp=True,
            temperature=0.4,
            stream_fn=stream_llm_chat,
        )
        if not res.ok:
            if res.error and "尚未配置" in res.error:
                return f"⚠️ {res.error}"
            return f"⚠️ 助理响应异常：{(res.error or '未知错误')[:180]}"
        answer = res.output_text.strip()
        return f"🤖 {answer}" if answer else "🤖 暂时没有生成回复，请稍后重试。"

    async def _handle_inbound_voice(
        self,
        voice_items: list[dict[str, Any]],
        *,
        user_id: str,
    ) -> str:
        """Transcribe inbound WeChat voice note and dispatch to Personal Assistant Agent."""
        from app.core.speech import transcribe_audio_bytes

        transcript = ""
        for v_item in voice_items:
            if v_item.get("transcript"):
                transcript = str(v_item["transcript"]).strip()
                break
            try:
                raw_audio = await self._download_and_decrypt_media(v_item)
            except Exception as exc:
                return f"⚠️ 语音下载失败：{str(exc)[:180]}"
            factory = get_session_factory()
            with factory() as db:
                stt = await transcribe_audio_bytes(
                    db,
                    raw_audio,
                    filename=str(v_item.get("file_name") or "wechat_voice.silk"),
                )
            if not stt.get("ok"):
                return f"⚠️ 语音转写失败：{stt.get('error') or '未知错误'}"
            transcript = str(stt.get("text") or "").strip()
            if transcript:
                break

        if not transcript:
            return "🎙️ 未识别到清晰语音内容，请再说一次或直接发送文字。"

        return await self.handle_voice_transcript(transcript, user_id=user_id)

    async def handle_voice_transcript(self, transcript: str, *, user_id: str = "") -> str:
        """Execute a transcribed WeChat voice command (read + safe personal capture/schedule)."""
        cleaned = transcript.strip()
        if not cleaned:
            return "🎙️ 未识别到清晰语音内容。"
        if cleaned.startswith("/"):
            cmd_reply = await self.process_user_command(cleaned, user_id=user_id)
            return f"🎙️ 「{cleaned}」\n\n{cmd_reply}"

        from app.core.agent_runner import run_headless_personal_agent

        res = await run_headless_personal_agent(
            cleaned,
            system_preamble=(
                "你是 Hyperman 微信语音私人助理。用户发来了一条语音指令，可能同时包含多个意图"
                "（例如记待办/设提醒/记一条长期记忆 + 查历史知识笔记/收件箱/投研数据/联网搜索）。\n"
                "请一次性理解并调用所需工具完成全部任务：你可以直接调用所有只读/检索工具，"
                "也可以直接调用 create_todo、create_reminder、add_inbox、"
                "save_memory 完成记录与提醒。\n"
                "回答请简洁清晰、适合手机阅读，并明确告知已创建的提醒/待办与查找到的资料。"
            ),
            feature="wechat_voice",
            source_title=f"WeChat Voice: {cleaned[:40]}",
            allow_write_tools=True,
            allowed_write_tools=["create_todo", "create_reminder", "add_inbox", "save_memory"],
            max_steps=5,
            include_mcp=True,
            temperature=0.35,
            stream_fn=stream_llm_chat,
        )
        if not res.ok:
            return f"🎙️ 「{cleaned}」\n\n⚠️ 助理执行异常：{(res.error or '未知错误')[:180]}"

        answer = res.output_text.strip() or "已完成语音指令处理。"
        return f"🎙️ 「{cleaned}」\n\n🤖 {answer}"


wechat_clawbot = WeChatClawBotClient()
