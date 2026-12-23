"""Unified Speech-to-Text (STT) engine: OpenAI-compatible Whisper API + local CLI fallback.

API keys are stored exclusively in ~/.hyperman/speech_secrets.json (mode 0600),
never in SQLite. Also supports reusing an already-configured OpenAI-compatible LLM provider.
"""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.agent_hub import _expanded_path, _no_window_kwargs, _subprocess_env
from app.core.ids import utc_now_iso
from app.core.llm_client import (
    _build_async_client,
    _is_local_url,
    get_provider_api_key,
    mask_api_key,
)
from app.core.url_guard import validate_outbound_url, write_secret_file
from app.db.models import LlmProvider, SystemSetting

logger = logging.getLogger("hyperman.speech")

_SPEECH_CONFIG_KEY = "speech_stt_config"
_MAX_AUDIO_BYTES = 25 * 1024 * 1024
_DEFAULT_WHISPER_BASE = "https://api.openai.com/v1"


# --- Isolated 0600 Secret Store (~/.hyperman/speech_secrets.json) ---


def _speech_secrets_path() -> Path:
    return cfg_module.settings.hyperman_home / "speech_secrets.json"


def _load_speech_secrets() -> dict[str, str]:
    p = _speech_secrets_path()
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {str(k): str(v) for k, v in data.items() if isinstance(v, str) and v.strip()}
    except Exception:
        pass
    return {}


def get_speech_api_key() -> str:
    return _load_speech_secrets().get("api_key", "")


def set_speech_api_key(api_key: str | None) -> None:
    store = _load_speech_secrets()
    cleaned = (api_key or "").strip()
    if cleaned:
        store["api_key"] = cleaned
    else:
        store.pop("api_key", None)
    write_secret_file(_speech_secrets_path(), json.dumps(store, ensure_ascii=False, indent=2))


# --- Local Tool Detection (launchd PATH-safe) ---


def detect_local_whisper_cli() -> tuple[str | None, str | None]:
    """Return (engine_name, binary_path) if a local whisper CLI is installed."""
    path_str = _expanded_path()
    for name, bin_name in (
        ("mlx_whisper", "mlx_whisper"),
        ("whisper_cpp", "whisper-cli"),
        ("openai_whisper_cli", "whisper"),
    ):
        found = shutil.which(bin_name, path=path_str)
        if found:
            return name, found
    return None, None


def detect_ffmpeg_bin() -> str | None:
    return shutil.which("ffmpeg", path=_expanded_path())


# --- Non-Secret Settings ---


def _default_speech_config() -> dict[str, Any]:
    return {
        "mode": "auto",
        "provider_id": None,
        "api_base": "",
        "model": "whisper-1",
        "language": "zh",
    }


def load_speech_config(db: Session | None = None) -> dict[str, Any]:
    cfg = _default_speech_config()
    if db is None:
        return cfg
    row = db.get(SystemSetting, _SPEECH_CONFIG_KEY)
    if not row or not row.value:
        return cfg
    try:
        parsed = json.loads(row.value)
        if isinstance(parsed, dict):
            mode = str(parsed.get("mode") or "auto").strip().lower()
            if mode in {"auto", "openai_whisper", "local_whisper"}:
                cfg["mode"] = mode
            cfg["provider_id"] = str(parsed.get("provider_id") or "").strip() or None
            cfg["api_base"] = str(parsed.get("api_base") or "").strip().rstrip("/")
            cfg["model"] = str(parsed.get("model") or "whisper-1").strip() or "whisper-1"
            cfg["language"] = str(parsed.get("language") or "zh").strip() or "zh"
    except json.JSONDecodeError:
        pass
    return cfg


def save_speech_config(
    db: Session,
    *,
    mode: str | None = None,
    provider_id: str | None = None,
    api_base: str | None = None,
    model: str | None = None,
    language: str | None = None,
    api_key: str | None = None,
) -> dict[str, Any]:
    cfg = load_speech_config(db)
    if mode is not None:
        m = mode.strip().lower()
        if m not in {"auto", "openai_whisper", "local_whisper"}:
            raise ValueError(f"Unsupported speech mode: {mode}")
        cfg["mode"] = m
    if provider_id is not None:
        cfg["provider_id"] = provider_id.strip() or None
    if api_base is not None:
        cleaned = api_base.strip().rstrip("/")
        if cleaned:
            cleaned = validate_outbound_url(cleaned, allow_private=True).rstrip("/")
        cfg["api_base"] = cleaned
    if model is not None:
        cfg["model"] = model.strip() or "whisper-1"
    if language is not None:
        cfg["language"] = language.strip() or "zh"

    now = utc_now_iso()
    encoded = json.dumps(cfg, ensure_ascii=False)
    row = db.get(SystemSetting, _SPEECH_CONFIG_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_SPEECH_CONFIG_KEY, value=encoded, updated_at=now))
    db.commit()

    if api_key is not None:
        set_speech_api_key(api_key)

    return get_public_speech_config(db)


def _resolve_whisper_endpoint(
    db: Session | None, cfg: dict[str, Any]
) -> tuple[str, str, str] | None:
    """Resolve (base_url, api_key, model) for OpenAI-compatible /audio/transcriptions."""
    dedicated_key = get_speech_api_key()
    custom_base = str(cfg.get("api_base") or "").strip().rstrip("/")
    model = str(cfg.get("model") or "whisper-1").strip() or "whisper-1"

    if custom_base and (dedicated_key or _is_local_url(custom_base)):
        return custom_base, dedicated_key, model
    if dedicated_key:
        return custom_base or _DEFAULT_WHISPER_BASE, dedicated_key, model

    if db is not None:
        # Try explicit provider_id first, then any enabled OpenAI-compatible provider with key
        prov: LlmProvider | None = None
        if cfg.get("provider_id"):
            prov = db.get(LlmProvider, cfg["provider_id"])
        if prov is None:
            from sqlalchemy import select

            for cand in db.scalars(
                select(LlmProvider)
                .where(LlmProvider.is_enabled == 1, LlmProvider.protocol == "openai_compatible")
                .order_by(LlmProvider.is_default.desc())
            ).all():
                if cand.vendor in {"openai", "custom"} and get_provider_api_key(cand.id):
                    prov = cand
                    break
        if prov is not None and prov.is_enabled == 1:
            pkey = get_provider_api_key(prov.id)
            base = prov.base_url.rstrip("/").removesuffix("/chat/completions")
            if pkey or _is_local_url(base):
                return base, pkey, model
    return None


def get_public_speech_config(db: Session) -> dict[str, Any]:
    cfg = load_speech_config(db)
    raw_key = get_speech_api_key()
    local_engine, local_bin = detect_local_whisper_cli()
    resolved = _resolve_whisper_endpoint(db, cfg)
    return {
        **cfg,
        "has_api_key": bool(raw_key),
        "key_preview": mask_api_key(raw_key) if raw_key else None,
        "whisper_api_ready": resolved is not None,
        "local_whisper_available": local_bin is not None,
        "local_whisper_engine": local_engine,
        "ffmpeg_available": detect_ffmpeg_bin() is not None,
    }


def _convert_to_wav_if_possible(src_path: Path, dst_wav: Path) -> Path:
    if src_path.suffix.lower() == ".wav":
        return src_path
    ffmpeg = detect_ffmpeg_bin()
    if ffmpeg:
        try:
            subprocess.run(
                [ffmpeg, "-y", "-i", str(src_path), "-ar", "16000", "-ac", "1", str(dst_wav)],
                capture_output=True,
                timeout=20,
                env=_subprocess_env(),
                **_no_window_kwargs(),
                check=True,
            )
            if dst_wav.exists() and dst_wav.stat().st_size > 0:
                return dst_wav
        except Exception as exc:
            logger.debug("ffmpeg conversion skipped: %s", exc)
    return src_path


async def _transcribe_via_whisper_api(
    *,
    base_url: str,
    api_key: str,
    model: str,
    audio_bytes: bytes,
    filename: str,
    language: str | None,
) -> str:
    clean_base = base_url.rstrip("/").removesuffix("/chat/completions")
    endpoint = (
        clean_base
        if clean_base.endswith("/audio/transcriptions")
        else f"{clean_base}/audio/transcriptions"
    )
    validate_outbound_url(endpoint, allow_private=True)
    headers: dict[str, str] = {}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    data_fields: dict[str, str] = {"model": model}
    if language:
        data_fields["language"] = language
    files = {"file": (filename or "voice.webm", audio_bytes, "application/octet-stream")}

    async with _build_async_client(endpoint, timeout=45.0) as client:
        resp = await client.post(endpoint, headers=headers, data=data_fields, files=files)
        resp.raise_for_status()
        body = resp.json()
    return str(body.get("text") or "").strip()


def _transcribe_via_local_cli_sync(
    *,
    engine: str,
    binary: str,
    audio_bytes: bytes,
    filename: str,
    language: str | None,
) -> str:
    ext = Path(filename or "voice.webm").suffix.lower() or ".webm"
    with tempfile.TemporaryDirectory(prefix="hm_stt_") as tmpdir:
        tmp_dir = Path(tmpdir)
        src = tmp_dir / f"input{ext}"
        src.write_bytes(audio_bytes)
        wav = _convert_to_wav_if_possible(src, tmp_dir / "input.wav")

        if engine == "whisper_cpp":
            cmd = [binary, "-f", str(wav), "--no-timestamps"]
            if language:
                cmd.extend(["-l", language])
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=60,
                env=_subprocess_env(),
                **_no_window_kwargs(),
            )
            if proc.returncode != 0:
                raise RuntimeError(proc.stderr.strip()[:200] or "whisper-cli failed")
            return proc.stdout.strip()

        out_dir = tmp_dir / "out"
        out_dir.mkdir(exist_ok=True)
        cmd = [binary, str(wav), "--output-format", "txt", "--output-dir", str(out_dir)]
        if language:
            cmd.extend(["--language", language])
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=90,
            env=_subprocess_env(),
            **_no_window_kwargs(),
        )
        if proc.returncode != 0:
            raise RuntimeError(proc.stderr.strip()[:200] or f"{engine} failed")
        txt_files = list(out_dir.glob("*.txt"))
        if txt_files:
            return txt_files[0].read_text(encoding="utf-8", errors="replace").strip()
        return proc.stdout.strip()


async def transcribe_audio_bytes(
    db: Session | None,
    audio_bytes: bytes,
    *,
    filename: str = "voice.webm",
    language: str | None = None,
) -> dict[str, Any]:
    """Transcribe audio bytes via configured Whisper API or local Whisper CLI."""
    t0 = time.monotonic()
    if not audio_bytes:
        return {"ok": False, "text": "", "engine": "none", "error": "音频数据为空"}
    if len(audio_bytes) > _MAX_AUDIO_BYTES:
        return {"ok": False, "text": "", "engine": "none", "error": "音频超过 25 MB 上限"}

    cfg = load_speech_config(db)
    lang = (language or cfg.get("language") or "zh").strip() or "zh"
    mode = cfg.get("mode") or "auto"
    errors: list[str] = []

    if mode in {"auto", "openai_whisper"}:
        resolved = _resolve_whisper_endpoint(db, cfg)
        if resolved is not None:
            base_url, api_key, model = resolved
            try:
                text = await _transcribe_via_whisper_api(
                    base_url=base_url,
                    api_key=api_key,
                    model=model,
                    audio_bytes=audio_bytes,
                    filename=filename,
                    language=lang,
                )
                return {
                    "ok": True,
                    "text": text,
                    "engine": "openai_whisper",
                    "model": model,
                    "duration_ms": int((time.monotonic() - t0) * 1000),
                }
            except Exception as exc:
                logger.warning("Whisper API transcription failed: %s", exc)
                errors.append(f"Whisper API: {str(exc)[:160]}")

    if mode in {"auto", "local_whisper"}:
        local_engine, local_bin = detect_local_whisper_cli()
        if local_engine and local_bin:
            try:
                text = await asyncio.to_thread(
                    _transcribe_via_local_cli_sync,
                    engine=local_engine,
                    binary=local_bin,
                    audio_bytes=audio_bytes,
                    filename=filename,
                    language=lang,
                )
                return {
                    "ok": True,
                    "text": text,
                    "engine": local_engine,
                    "model": local_engine,
                    "duration_ms": int((time.monotonic() - t0) * 1000),
                }
            except Exception as exc:
                logger.warning("Local whisper CLI transcription failed: %s", exc)
                errors.append(f"本地 Whisper: {str(exc)[:160]}")

    detail = (
        "; ".join(errors)
        if errors
        else "尚未配置 Whisper 语音转写 API（或本机未安装 mlx_whisper / whisper-cli），"
        "请在「AI 对话 → 工具/MCP → 语音转写」中配置。"
    )
    return {
        "ok": False,
        "text": "",
        "engine": "none",
        "duration_ms": int((time.monotonic() - t0) * 1000),
        "error": detail,
    }
