"""Multi-provider LLM secret store, preset catalog, and streaming chat client.

Supports:
- OpenAI-compatible protocol (DeepSeek, Zhipu GLM, Qwen/Qianwen, OpenAI ChatGPT, Ollama, Custom)
- Anthropic Messages protocol (Claude & compatible gateways)
- Google Gemini native REST protocol (Gemini 2.5 / 2.0 & compatible gateways)
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import threading
import time
from collections.abc import AsyncGenerator
from typing import Any
from urllib.parse import urlparse

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.core.agent_hub import _detect_macos_system_proxy
from app.core.ids import new_ulid, utc_now_iso
from app.core.url_guard import validate_outbound_url, write_secret_file
from app.db.database import get_session_factory
from app.db.models import ChatConversation, ChatMessage, LlmProvider, LlmUsageLog, SystemSetting

logger = logging.getLogger("hyperman.llm")

BUILTIN_VENDOR_PRESETS: list[dict[str, Any]] = [
    {
        "vendor": "deepseek",
        "name": "DeepSeek",
        "protocol": "openai_compatible",
        "default_base_url": "https://api.deepseek.com/v1",
        "default_models": ["deepseek-flash", "deepseek-v4-pro"],
        "default_model": "deepseek-flash",
        "api_key_placeholder": "sk-...",
        "docs_url": "https://platform.deepseek.com/api_keys",
    },
    {
        "vendor": "glm",
        "name": "智谱 GLM",
        "protocol": "openai_compatible",
        "default_base_url": "https://open.bigmodel.cn/api/paas/v4",
        "default_models": ["glm-5.4", "glm-5.3-flash"],
        "default_model": "glm-5.4",
        "api_key_placeholder": "xxx.xxxxxx",
        "docs_url": "https://open.bigmodel.cn/usercenter/apikeys",
    },
    {
        "vendor": "qianwen",
        "name": "通义千问 (Qwen)",
        "protocol": "openai_compatible",
        "default_base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "default_models": ["qwen4-max", "qwen3.8-flash"],
        "default_model": "qwen4-max",
        "api_key_placeholder": "sk-...",
        "docs_url": "https://bailian.console.aliyun.com/",
    },
    {
        "vendor": "chatgpt",
        "name": "OpenAI ChatGPT",
        "protocol": "openai_compatible",
        "default_base_url": "https://api.openai.com/v1",
        "default_models": ["gpt-6.2-sol", "gpt-6.2-astra"],
        "default_model": "gpt-6.2-sol",
        "api_key_placeholder": "sk-proj-...",
        "docs_url": "https://platform.openai.com/api-keys",
    },
    {
        "vendor": "gemini",
        "name": "Google Gemini",
        "protocol": "gemini",
        "default_base_url": "https://generativelanguage.googleapis.com/v1beta",
        "default_models": ["gemini-4-argon", "gemini-4-carbon"],
        "default_model": "gemini-4-argon",
        "api_key_placeholder": "AIza...",
        "docs_url": "https://aistudio.google.com/apikey",
    },
    {
        "vendor": "claude",
        "name": "Anthropic Claude",
        "protocol": "anthropic",
        "default_base_url": "https://api.anthropic.com",
        "default_models": ["claude-sonnet-5-5", "claude-opus-5-5"],
        "default_model": "claude-sonnet-5-5",
        "api_key_placeholder": "sk-ant-...",
        "docs_url": "https://console.anthropic.com/settings/keys",
    },
    {
        "vendor": "custom",
        "name": "自定义 API (Custom)",
        "protocol": "openai_compatible",
        "default_base_url": "http://127.0.0.1:11434/v1",
        "default_models": ["qwen3:14b", "deepseek-r1:14b"],
        "default_model": "qwen3:14b",
        "api_key_placeholder": "sk-... (本地 Ollama 可留空)",
        "docs_url": "",
    },
]

_LEGACY_BUILTIN_DEFAULT_MODELS: set[str] = {
    "deepseek-chat",
    "glm-4.5",
    "qwen-plus",
    "gpt-4o",
    "gemini-2.5-flash",
    "claude-sonnet-4-5",
}


# --- Isolated 0600 Secret File Store (~/.hyperman/llm_secrets.json) ---


_SECRETS_LOCK = threading.Lock()


def _secrets_file():
    return cfg_module.settings.llm_secrets_path


def _load_secrets() -> dict[str, str]:
    path = _secrets_file()
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in raw.items() if v} if isinstance(raw, dict) else {}
    except Exception:
        return {}


def _save_secrets(data: dict[str, str]) -> None:
    with _SECRETS_LOCK:
        write_secret_file(_secrets_file(), json.dumps(data, ensure_ascii=False, indent=2))


def get_provider_api_key(provider_id: str) -> str:
    return _load_secrets().get(provider_id, "")


def set_provider_api_key(provider_id: str, api_key: str) -> None:
    secrets_map = _load_secrets()
    cleaned = api_key.strip()
    if cleaned:
        secrets_map[provider_id] = cleaned
    else:
        secrets_map.pop(provider_id, None)
    _save_secrets(secrets_map)


def delete_provider_api_key(provider_id: str) -> None:
    secrets_map = _load_secrets()
    if provider_id in secrets_map:
        secrets_map.pop(provider_id, None)
        _save_secrets(secrets_map)


def mask_api_key(api_key: str) -> str | None:
    cleaned = api_key.strip()
    if not cleaned:
        return None
    if len(cleaned) >= 10:
        return f"{cleaned[:4]}****{cleaned[-4:]}"
    if len(cleaned) >= 5:
        return f"{cleaned[:2]}****{cleaned[-2:]}"
    return "****"


# --- Initial Seed ---


def ensure_builtin_llm_providers(db: Session) -> None:
    """Seed built-in vendor templates and upgrade untouched legacy unconfigured presets."""
    existing_rows = db.scalars(select(LlmProvider)).all()
    if not existing_rows:
        now = utc_now_iso()
        for preset in BUILTIN_VENDOR_PRESETS:
            if preset["vendor"] == "custom":
                continue
            db.add(
                LlmProvider(
                    id=new_ulid("llm"),
                    name=preset["name"],
                    vendor=preset["vendor"],
                    protocol=preset["protocol"],
                    base_url=preset["default_base_url"],
                    models_json=json.dumps(preset["default_models"], ensure_ascii=False),
                    default_model=preset["default_model"],
                    is_enabled=0,
                    is_default=0,
                    extra_json="{}",
                    created_at=now,
                    updated_at=now,
                )
            )
        db.commit()
        return

    # Refresh unconfigured legacy built-in cards to the latest 2 preset models automatically
    preset_by_vendor = {
        p["vendor"]: p for p in BUILTIN_VENDOR_PRESETS if p["vendor"] != "custom"
    }
    changed = False
    for prov in existing_rows:
        preset = preset_by_vendor.get(prov.vendor)
        if not preset:
            continue
        if prov.is_enabled == 1 or get_provider_api_key(prov.id):
            continue
        if prov.default_model in _LEGACY_BUILTIN_DEFAULT_MODELS:
            prov.models_json = json.dumps(preset["default_models"], ensure_ascii=False)
            prov.default_model = preset["default_model"]
            changed = True
    if changed:
        db.commit()


# --- HTTP / Proxy Helpers ---


def _is_local_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in {"127.0.0.1", "localhost", "::1", "0.0.0.0"}


def _build_async_client(base_url: str, timeout: float = 120.0) -> httpx.AsyncClient:
    if _is_local_url(base_url):
        return httpx.AsyncClient(timeout=timeout, trust_env=False)
    proxy_env = _detect_macos_system_proxy()
    proxy_url = (
        os.environ.get("HTTPS_PROXY")
        or os.environ.get("https_proxy")
        or proxy_env.get("https_proxy")
        or proxy_env.get("http_proxy")
    )
    if proxy_url:
        return httpx.AsyncClient(timeout=timeout, proxy=proxy_url)
    return httpx.AsyncClient(timeout=timeout)


def _extract_error_detail(status_code: int, body_text: str) -> str:
    text = body_text.strip()
    if text:
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                err = data.get("error")
                if isinstance(err, dict) and err.get("message"):
                    return f"HTTP {status_code}: {err['message']}"
                if isinstance(err, str):
                    return f"HTTP {status_code}: {err}"
                if data.get("message"):
                    return f"HTTP {status_code}: {data['message']}"
                if data.get("detail"):
                    return f"HTTP {status_code}: {data['detail']}"
        except json.JSONDecodeError:
            pass
    return f"HTTP {status_code}: {text[:300]}" if text else f"HTTP {status_code}"


def _openai_chat_url(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.endswith("/chat/completions"):
        return clean
    return f"{clean}/chat/completions"


def _anthropic_messages_url(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.endswith("/messages"):
        return clean
    if clean.endswith("/v1"):
        return f"{clean}/messages"
    return f"{clean}/v1/messages"


def _gemini_stream_url(base_url: str, model: str) -> str:
    clean = base_url.rstrip("/")
    if not clean.endswith(("/v1", "/v1beta")):
        clean = f"{clean}/v1beta"
    clean_model = model.removeprefix("models/")
    return f"{clean}/models/{clean_model}:streamGenerateContent?alt=sse"


# --- Multi-Protocol Streaming Chat Engine ---


def _strip_data_url_b64(raw: str) -> str:
    s = (raw or "").strip()
    if s.startswith("data:") and "," in s:
        return s.split(",", 1)[1].strip()
    return s


def _parse_tool_arguments(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {"value": parsed}
    except json.JSONDecodeError:
        return {"_raw": text}


async def stream_llm_chat(
    *,
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    system_prompt: str | None = None,
    temperature: float = 0.7,
    extra: dict[str, Any] | None = None,
    max_tokens: int | None = None,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, Any], None]:
    """Yield standardized tuples:
    ('reasoning', str) | ('delta', str) | ('tool_call', dict) | ('usage', dict).
    """
    extra_headers = {}
    if isinstance(extra, dict) and isinstance(extra.get("headers"), dict):
        extra_headers = {str(k): str(v) for k, v in extra["headers"].items()}

    if protocol == "anthropic":
        async for evt in _stream_anthropic(
            base_url=base_url,
            api_key=api_key,
            model=model,
            messages=messages,
            system_prompt=system_prompt,
            temperature=temperature,
            extra_headers=extra_headers,
            max_tokens=max_tokens or int((extra or {}).get("max_tokens") or 4096),
            tools=tools,
        ):
            yield evt
        return

    if protocol == "gemini":
        async for evt in _stream_gemini(
            base_url=base_url,
            api_key=api_key,
            model=model,
            messages=messages,
            system_prompt=system_prompt,
            temperature=temperature,
            extra_headers=extra_headers,
            max_tokens=max_tokens or (extra or {}).get("max_tokens"),
            tools=tools,
        ):
            yield evt
        return

    # Default: openai_compatible (DeepSeek, GLM, Qwen, ChatGPT, Ollama, Custom)
    async for evt in _stream_openai_compatible(
        base_url=base_url,
        api_key=api_key,
        model=model,
        messages=messages,
        system_prompt=system_prompt,
        temperature=temperature,
        extra_headers=extra_headers,
        max_tokens=max_tokens or (extra or {}).get("max_tokens"),
        tools=tools,
    ):
        yield evt


async def _stream_openai_compatible(
    *,
    base_url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    system_prompt: str | None,
    temperature: float,
    extra_headers: dict[str, str],
    max_tokens: int | None,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, Any], None]:
    url = _openai_chat_url(base_url)
    headers = {"Content-Type": "application/json", **extra_headers}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    api_messages: list[dict[str, Any]] = []
    if system_prompt and system_prompt.strip():
        api_messages.append({"role": "system", "content": system_prompt.strip()})
    for m in messages:
        role = m.get("role")
        if role == "tool":
            api_messages.append(
                {
                    "role": "tool",
                    "tool_call_id": str(m.get("tool_call_id") or ""),
                    "content": str(m.get("content") or ""),
                }
            )
        elif role == "assistant" and isinstance(m.get("tool_calls"), list) and m["tool_calls"]:
            tc_list = [
                {
                    "id": str(tc.get("id") or new_ulid("tc")),
                    "type": "function",
                    "function": {
                        "name": str(tc.get("name") or ""),
                        "arguments": json.dumps(
                            tc.get("arguments") if isinstance(tc.get("arguments"), dict) else {},
                            ensure_ascii=False,
                        ),
                    },
                }
                for tc in m["tool_calls"]
            ]
            msg_obj: dict[str, Any] = {
                "role": "assistant",
                "content": str(m["content"]) if m.get("content") else None,
                "tool_calls": tc_list,
            }
            api_messages.append(msg_obj)
        elif role == "user" and isinstance(m.get("images"), list) and m["images"]:
            parts: list[dict[str, Any]] = []
            if m.get("content"):
                parts.append({"type": "text", "text": str(m["content"])})
            for img in m["images"]:
                if not isinstance(img, dict) or not img.get("data_base64"):
                    continue
                mime = str(img.get("mime_type") or "image/png")
                b64 = _strip_data_url_b64(str(img["data_base64"]))
                parts.append(
                    {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}
                )
            api_messages.append({"role": "user", "content": parts})
        elif role in {"system", "user", "assistant"} and m.get("content") is not None:
            api_messages.append({"role": role, "content": str(m["content"])})

    payload: dict[str, Any] = {
        "model": model,
        "messages": api_messages,
        "stream": True,
    }
    if tools:
        payload["tools"] = [
            {
                "type": "function",
                "function": {
                    "name": t["name"],
                    "description": t.get("description", ""),
                    "parameters": t.get("parameters", {"type": "object", "properties": {}}),
                },
            }
            for t in tools
        ]
        payload["tool_choice"] = "auto"
    if not model.lower().startswith(("o1", "o3")):
        payload["temperature"] = temperature
    if max_tokens:
        payload["max_tokens"] = int(max_tokens)

    acc_tool_calls: dict[int, dict[str, str]] = {}

    async with _build_async_client(base_url) as client:
        async with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="replace")
                raise RuntimeError(_extract_error_detail(resp.status_code, body))

            async for line in resp.aiter_lines():
                stripped = line.strip()
                if not stripped or not stripped.startswith("data:"):
                    continue
                data_str = stripped.removeprefix("data:").strip()
                if data_str == "[DONE]":
                    break
                try:
                    evt = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                if isinstance(evt.get("usage"), dict):
                    usage = evt["usage"]
                    yield (
                        "usage",
                        {
                            "prompt_tokens": int(usage.get("prompt_tokens") or 0),
                            "completion_tokens": int(usage.get("completion_tokens") or 0),
                        },
                    )

                choices = evt.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                reasoning = delta.get("reasoning_content") or delta.get("reasoning")
                if reasoning:
                    yield ("reasoning", str(reasoning))
                content = delta.get("content")
                if content:
                    yield ("delta", str(content))

                tc_deltas = delta.get("tool_calls")
                if isinstance(tc_deltas, list):
                    for tc_delta in tc_deltas:
                        if not isinstance(tc_delta, dict):
                            continue
                        idx = int(tc_delta.get("index", 0))
                        entry = acc_tool_calls.setdefault(
                            idx, {"id": "", "name": "", "arguments": ""}
                        )
                        if tc_delta.get("id"):
                            entry["id"] = str(tc_delta["id"])
                        fn = tc_delta.get("function") or {}
                        if isinstance(fn, dict):
                            if fn.get("name"):
                                entry["name"] += str(fn["name"])
                            if fn.get("arguments"):
                                entry["arguments"] += str(fn["arguments"])

    for idx in sorted(acc_tool_calls.keys()):
        entry = acc_tool_calls[idx]
        if not entry["name"]:
            continue
        yield (
            "tool_call",
            {
                "id": entry["id"] or new_ulid("tc"),
                "name": entry["name"].strip(),
                "arguments": _parse_tool_arguments(entry["arguments"]),
            },
        )


async def _stream_anthropic(
    *,
    base_url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    system_prompt: str | None,
    temperature: float,
    extra_headers: dict[str, str],
    max_tokens: int,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, Any], None]:
    url = _anthropic_messages_url(base_url)
    headers = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        **extra_headers,
    }
    if api_key:
        headers["x-api-key"] = api_key

    def _to_blocks(content: Any) -> list[dict[str, Any]]:
        if isinstance(content, list):
            return list(content)
        text = str(content or "")
        return [{"type": "text", "text": text}] if text else []

    api_messages: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": str(m.get("tool_call_id") or ""),
                "content": str(m.get("content") or ""),
            }
            if api_messages and api_messages[-1]["role"] == "user":
                blocks = _to_blocks(api_messages[-1]["content"])
                blocks.append(block)
                api_messages[-1]["content"] = blocks
            else:
                api_messages.append({"role": "user", "content": [block]})
            continue

        if role not in {"user", "assistant"}:
            continue

        if role == "assistant" and isinstance(m.get("tool_calls"), list) and m["tool_calls"]:
            blocks: list[dict[str, Any]] = []
            text = str(m.get("content") or "").strip()
            if text:
                blocks.append({"type": "text", "text": text})
            for tc in m["tool_calls"]:
                blocks.append(
                    {
                        "type": "tool_use",
                        "id": str(tc.get("id") or new_ulid("tc")),
                        "name": str(tc.get("name") or ""),
                        "input": (
                            tc.get("arguments") if isinstance(tc.get("arguments"), dict) else {}
                        ),
                    }
                )
            if api_messages and api_messages[-1]["role"] == "assistant":
                existing = _to_blocks(api_messages[-1]["content"])
                existing.extend(blocks)
                api_messages[-1]["content"] = existing
            else:
                api_messages.append({"role": "assistant", "content": blocks})
            continue

        if role == "user" and isinstance(m.get("images"), list) and m["images"]:
            img_blocks: list[dict[str, Any]] = []
            for img in m["images"]:
                if not isinstance(img, dict) or not img.get("data_base64"):
                    continue
                img_blocks.append(
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": str(img.get("mime_type") or "image/png"),
                            "data": _strip_data_url_b64(str(img["data_base64"])),
                        },
                    }
                )
            if m.get("content"):
                img_blocks.append({"type": "text", "text": str(m["content"])})
            if api_messages and api_messages[-1]["role"] == "user":
                existing = _to_blocks(api_messages[-1]["content"])
                existing.extend(img_blocks)
                api_messages[-1]["content"] = existing
            else:
                api_messages.append({"role": "user", "content": img_blocks})
            continue

        text = str(m.get("content") or "")
        if api_messages and api_messages[-1]["role"] == role:
            if isinstance(api_messages[-1]["content"], list):
                api_messages[-1]["content"].append({"type": "text", "text": text})
            else:
                api_messages[-1]["content"] += f"\n\n{text}"
        else:
            api_messages.append({"role": role, "content": text})

    payload: dict[str, Any] = {
        "model": model,
        "max_tokens": int(max_tokens),
        "messages": api_messages,
        "temperature": temperature,
        "stream": True,
    }
    if tools:
        payload["tools"] = [
            {
                "name": t["name"],
                "description": t.get("description", ""),
                "input_schema": t.get("parameters", {"type": "object", "properties": {}}),
            }
            for t in tools
        ]
    if system_prompt and system_prompt.strip():
        payload["system"] = system_prompt.strip()

    prompt_tokens = 0
    completion_tokens = 0
    active_tool_blocks: dict[int, dict[str, str]] = {}

    async with _build_async_client(base_url) as client:
        async with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="replace")
                raise RuntimeError(_extract_error_detail(resp.status_code, body))

            async for line in resp.aiter_lines():
                stripped = line.strip()
                if not stripped or not stripped.startswith("data:"):
                    continue
                data_str = stripped.removeprefix("data:").strip()
                try:
                    evt = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                etype = evt.get("type")
                if etype == "error":
                    err = evt.get("error") or {}
                    raise RuntimeError(str(err.get("message") or evt))
                if etype == "message_start":
                    usage = (evt.get("message") or {}).get("usage") or {}
                    prompt_tokens = int(usage.get("input_tokens") or prompt_tokens)
                elif etype == "message_delta":
                    usage = evt.get("usage") or {}
                    completion_tokens = int(usage.get("output_tokens") or completion_tokens)
                elif etype == "content_block_start":
                    cb = evt.get("content_block") or {}
                    if cb.get("type") == "tool_use":
                        idx = int(evt.get("index", 0))
                        active_tool_blocks[idx] = {
                            "id": str(cb.get("id") or new_ulid("tc")),
                            "name": str(cb.get("name") or ""),
                            "input_str": "",
                        }
                elif etype == "content_block_delta":
                    delta = evt.get("delta") or {}
                    dtype = delta.get("type")
                    if dtype == "thinking_delta" and delta.get("thinking"):
                        yield ("reasoning", str(delta["thinking"]))
                    elif dtype == "text_delta" and delta.get("text"):
                        yield ("delta", str(delta["text"]))
                    elif dtype == "input_json_delta" and delta.get("partial_json"):
                        idx = int(evt.get("index", 0))
                        if idx in active_tool_blocks:
                            active_tool_blocks[idx]["input_str"] += str(delta["partial_json"])
                elif etype == "content_block_stop":
                    idx = int(evt.get("index", 0))
                    blk = active_tool_blocks.pop(idx, None)
                    if blk and blk["name"]:
                        yield (
                            "tool_call",
                            {
                                "id": blk["id"],
                                "name": blk["name"].strip(),
                                "arguments": _parse_tool_arguments(blk["input_str"]),
                            },
                        )

    # Flush any unclosed tool blocks defensively
    for idx in sorted(active_tool_blocks.keys()):
        blk = active_tool_blocks[idx]
        if blk["name"]:
            yield (
                "tool_call",
                {
                    "id": blk["id"],
                    "name": blk["name"].strip(),
                    "arguments": _parse_tool_arguments(blk["input_str"]),
                },
            )

    if prompt_tokens or completion_tokens:
        yield (
            "usage",
            {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens},
        )


async def _stream_gemini(
    *,
    base_url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    system_prompt: str | None,
    temperature: float,
    extra_headers: dict[str, str],
    max_tokens: int | None,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, Any], None]:
    url = _gemini_stream_url(base_url, model)
    headers = {"Content-Type": "application/json", **extra_headers}
    if api_key:
        headers["x-goog-api-key"] = api_key

    contents: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "tool":
            raw_content = str(m.get("content") or "")
            try:
                parsed_resp = json.loads(raw_content)
                resp_obj = parsed_resp if isinstance(parsed_resp, dict) else {"result": parsed_resp}
            except json.JSONDecodeError:
                resp_obj = {"result": raw_content}
            part = {
                "functionResponse": {
                    "name": str(m.get("name") or "tool"),
                    "response": resp_obj,
                }
            }
            if contents and contents[-1]["role"] == "user":
                contents[-1]["parts"].append(part)
            else:
                contents.append({"role": "user", "parts": [part]})
            continue

        if role not in {"user", "assistant"}:
            continue
        gem_role = "model" if role == "assistant" else "user"
        msg_parts: list[dict[str, Any]] = []
        text = str(m.get("content") or "")
        if text:
            msg_parts.append({"text": text})
        if role == "user" and isinstance(m.get("images"), list):
            for img in m["images"]:
                if not isinstance(img, dict) or not img.get("data_base64"):
                    continue
                msg_parts.append(
                    {
                        "inlineData": {
                            "mimeType": str(img.get("mime_type") or "image/png"),
                            "data": _strip_data_url_b64(str(img["data_base64"])),
                        }
                    }
                )
        if role == "assistant" and isinstance(m.get("tool_calls"), list):
            for tc in m["tool_calls"]:
                msg_parts.append(
                    {
                        "functionCall": {
                            "name": str(tc.get("name") or ""),
                            "args": (
                                tc.get("arguments")
                                if isinstance(tc.get("arguments"), dict)
                                else {}
                            ),
                        }
                    }
                )
        if not msg_parts:
            msg_parts.append({"text": ""})
        if contents and contents[-1]["role"] == gem_role:
            contents[-1]["parts"].extend(msg_parts)
        else:
            contents.append({"role": gem_role, "parts": msg_parts})

    gen_cfg: dict[str, Any] = {"temperature": temperature}
    if max_tokens:
        gen_cfg["maxOutputTokens"] = int(max_tokens)

    payload: dict[str, Any] = {
        "contents": contents,
        "generationConfig": gen_cfg,
    }
    if tools:
        payload["tools"] = [
            {
                "functionDeclarations": [
                    {
                        "name": t["name"],
                        "description": t.get("description", ""),
                        "parameters": t.get("parameters", {"type": "object", "properties": {}}),
                    }
                    for t in tools
                ]
            }
        ]
    if system_prompt and system_prompt.strip():
        payload["systemInstruction"] = {"parts": [{"text": system_prompt.strip()}]}

    prompt_tokens = 0
    completion_tokens = 0

    async with _build_async_client(base_url) as client:
        async with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="replace")
                raise RuntimeError(_extract_error_detail(resp.status_code, body))

            async for line in resp.aiter_lines():
                stripped = line.strip()
                if not stripped or not stripped.startswith("data:"):
                    continue
                data_str = stripped.removeprefix("data:").strip()
                try:
                    evt = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                meta = evt.get("usageMetadata") or {}
                if meta:
                    prompt_tokens = int(meta.get("promptTokenCount") or prompt_tokens)
                    completion_tokens = int(meta.get("candidatesTokenCount") or completion_tokens)

                candidates = evt.get("candidates") or []
                if not candidates:
                    continue
                parts = (candidates[0].get("content") or {}).get("parts") or []
                for part in parts:
                    fc = part.get("functionCall")
                    if isinstance(fc, dict) and fc.get("name"):
                        yield (
                            "tool_call",
                            {
                                "id": new_ulid("tc"),
                                "name": str(fc["name"]).strip(),
                                "arguments": (
                                    fc.get("args") if isinstance(fc.get("args"), dict) else {}
                                ),
                            },
                        )
                        continue
                    text = part.get("text")
                    if not text:
                        continue
                    if part.get("thought") is True:
                        yield ("reasoning", str(text))
                    else:
                        yield ("delta", str(text))

    if prompt_tokens or completion_tokens:
        yield (
            "usage",
            {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens},
        )


# --- Connectivity Test, Usage Telemetry & Remote Model Discovery ---

_SECRET_MASK_RE = re.compile(
    r"(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._-]{12,})"
)


def _sanitize_preview(text: str | None, max_len: int) -> str | None:
    if not text:
        return None
    cleaned = _SECRET_MASK_RE.sub("[REDACTED]", text.strip())
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1] + "…"
    return cleaned


def estimate_text_tokens(text: str | None) -> int:
    if not text:
        return 0
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return max(1, int(cjk * 1.5 + other * 0.28))


_CLOUD_MODEL_HINTS = (
    "gpt-",
    "chatgpt",
    "openai/",
    "claude",
    "anthropic/",
    "gemini",
    "google/",
    "deepseek-flash",
    "deepseek-v4",
    "deepseek-chat",
    "deepseek-reasoner",
    "deepseek/",
    "glm-4",
    "glm-5",
    "qwen-max",
    "qwen-plus",
    "qwen-turbo",
    "qwen3.",
    "qwen4-",
    "qwq-",
)


def _is_commercial_cloud_model(model: str | None, vendor: str | None = None) -> bool:
    """Return True if the model refers to a commercial cloud model (even via a local proxy)."""
    v = (vendor or "").lower()
    if v in {"deepseek", "glm", "qianwen", "chatgpt", "gemini", "claude"}:
        return True
    m = (model or "").lower().strip()
    if not m:
        return False
    # Ollama-style local tag like qwen3:14b or deepseek-r1:14b is free local inference
    if ":" in m and "/" not in m:
        return False
    if m.startswith(("o1", "o3", "o4")):
        return True
    return any(hint in m for hint in _CLOUD_MODEL_HINTS)


def estimate_cost_usd(
    *,
    model: str | None,
    vendor: str | None = None,
    base_url: str | None = None,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    extra: dict[str, Any] | None = None,
) -> float:
    if prompt_tokens <= 0 and completion_tokens <= 0:
        return 0.0
    if isinstance(extra, dict):
        custom_in = extra.get("input_price_per_1m")
        custom_out = extra.get("output_price_per_1m")
        if custom_in is not None or custom_out is not None:
            try:
                in_rate = float(custom_in or 0.0)
                out_rate = float(custom_out or 0.0)
                return round(
                    (prompt_tokens * in_rate + completion_tokens * out_rate) / 1_000_000.0, 6
                )
            except (TypeError, ValueError):
                pass
    # Only treat local endpoints as $0 when serving free local weights (e.g. Ollama),
    # NOT when a local proxy/gateway (like 127.0.0.1:3425) routes to paid cloud models.
    if base_url and _is_local_url(base_url) and not _is_commercial_cloud_model(model, vendor):
        return 0.0

    m = (model or "").lower()
    v = (vendor or "").lower()
    in_rate, out_rate = 0.30, 1.20
    if "deepseek" in m or v == "deepseek":
        if "pro" in m or "reasoner" in m or "r1" in m:
            in_rate, out_rate = 0.55, 2.19
        else:
            in_rate, out_rate = 0.27, 1.10
    elif "claude" in m or v == "claude":
        if "haiku" in m:
            in_rate, out_rate = 0.80, 4.00
        elif "opus" in m or "fable" in m:
            in_rate, out_rate = 15.0, 75.0
        else:
            in_rate, out_rate = 3.00, 15.00
    elif "gemini" in m or v == "gemini":
        if "carbon" in m or "pro" in m:
            in_rate, out_rate = 2.00, 12.00
        elif "argon" in m or "neon" in m:
            in_rate, out_rate = 1.25, 6.00
        else:
            in_rate, out_rate = 0.20, 0.80
    elif "gpt-" in m or "chatgpt" in m or m.startswith(("o1", "o3", "o4")) or v == "chatgpt":
        if "mini" in m or "nano" in m or "luna" in m:
            in_rate, out_rate = 0.25, 1.00
        elif "astra" in m or m.startswith(("o1", "o3")):
            in_rate, out_rate = 3.00, 12.00
        else:
            in_rate, out_rate = 2.00, 8.00
    elif "qwen" in m or "qwq" in m or v == "qianwen":
        if "max" in m:
            in_rate, out_rate = 1.60, 6.40
        elif "turbo" in m or "flash" in m:
            in_rate, out_rate = 0.10, 0.30
        else:
            in_rate, out_rate = 0.40, 1.20
    elif "glm" in m or v == "glm":
        if "flash" in m or "air" in m:
            in_rate, out_rate = 0.10, 0.30
        else:
            in_rate, out_rate = 0.60, 2.00

    return round((prompt_tokens * in_rate + completion_tokens * out_rate) / 1_000_000.0, 6)


def recalculate_zero_cost_usage_logs(db: Session) -> int:
    """Backfill estimated_cost_usd for existing ok rows with tokens > 0 that were recorded as 0."""
    rows = db.scalars(
        select(LlmUsageLog).where(
            LlmUsageLog.status == "ok",
            LlmUsageLog.total_tokens > 0,
            LlmUsageLog.estimated_cost_usd <= 0.0,
        )
    ).all()
    if not rows:
        return 0
    prov_map = {p.id: p for p in db.scalars(select(LlmProvider)).all()}
    updated = 0
    for row in rows:
        prov = prov_map.get(row.provider_id or "")
        extra = _parse_provider_extra(prov) if prov else {}
        new_cost = estimate_cost_usd(
            model=row.model,
            vendor=row.vendor or (prov.vendor if prov else None),
            base_url=prov.base_url if prov else None,
            prompt_tokens=int(row.prompt_tokens or 0),
            completion_tokens=int(row.completion_tokens or 0),
            extra=extra,
        )
        if new_cost > 0:
            row.estimated_cost_usd = new_cost
            updated += 1
    if updated > 0:
        db.commit()
    return updated


def record_llm_usage(
    *,
    feature: str,
    provider_id: str | None,
    provider_name: str | None,
    vendor: str | None,
    model: str | None,
    status: str = "ok",
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    latency_ms: int | None = None,
    conversation_id: str | None = None,
    source_title: str | None = None,
    request_text: str | None = None,
    response_text: str | None = None,
    error_message: str | None = None,
    base_url: str | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """Persist an LLM call audit/usage record safely (never raises to caller)."""
    try:
        estimated = 0
        p_tok = max(0, int(prompt_tokens or 0))
        c_tok = max(0, int(completion_tokens or 0))
        if status == "ok" and p_tok == 0 and c_tok == 0 and (request_text or response_text):
            p_tok = estimate_text_tokens(request_text)
            c_tok = estimate_text_tokens(response_text)
            estimated = 1
        total_tok = p_tok + c_tok
        cost = estimate_cost_usd(
            model=model,
            vendor=vendor,
            base_url=base_url,
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            extra=extra,
        )
        factory = get_session_factory()
        with factory() as sess:
            sess.add(
                LlmUsageLog(
                    id=new_ulid("lmu"),
                    feature=feature,
                    provider_id=provider_id,
                    provider_name=provider_name,
                    vendor=vendor,
                    model=model,
                    status=status,
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    total_tokens=total_tok,
                    tokens_estimated=estimated,
                    estimated_cost_usd=cost,
                    latency_ms=latency_ms,
                    conversation_id=conversation_id,
                    source_title=_sanitize_preview(source_title, 200),
                    request_preview=_sanitize_preview(request_text, 1200),
                    response_preview=_sanitize_preview(response_text, 2000),
                    error_message=_sanitize_preview(error_message, 500),
                    created_at=utc_now_iso(),
                )
            )
            sess.commit()
    except Exception as exc:
        logger.debug("Failed to record llm_usage_log: %s", exc)


def backfill_chat_usage_if_empty(db: Session) -> None:
    """One-time migration helper: seed LlmUsageLog from existing assistant chat messages."""
    existing = db.scalar(select(func.count()).select_from(LlmUsageLog)) or 0
    if existing > 0:
        return
    assistant_msgs = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.role == "assistant")
        .order_by(ChatMessage.id.asc())
    ).all()
    if not assistant_msgs:
        return
    conv_map = {
        c.id: c.title for c in db.scalars(select(ChatConversation)).all()
    }
    prov_map = {
        p.id: p for p in db.scalars(select(LlmProvider)).all()
    }
    all_msgs = db.scalars(select(ChatMessage).order_by(ChatMessage.id.asc())).all()
    prev_user_by_asst: dict[str, str] = {}
    last_user_by_conv: dict[str, str] = {}
    for m in all_msgs:
        if m.role == "user":
            last_user_by_conv[m.conversation_id] = m.content
        elif m.role == "assistant":
            prev_user_by_asst[m.id] = last_user_by_conv.get(m.conversation_id, "")

    for m in assistant_msgs:
        prov = prov_map.get(m.provider_id or "")
        req_text = prev_user_by_asst.get(m.id, "")
        p_tok = int(m.prompt_tokens or 0)
        c_tok = int(m.completion_tokens or 0)
        estimated = 0
        if p_tok == 0 and c_tok == 0:
            p_tok = estimate_text_tokens(req_text)
            c_tok = estimate_text_tokens(m.content)
            estimated = 1
        extra: dict[str, Any] = {}
        if prov and prov.extra_json:
            try:
                parsed = json.loads(prov.extra_json)
                if isinstance(parsed, dict):
                    extra = parsed
            except json.JSONDecodeError:
                pass
        cost = estimate_cost_usd(
            model=m.model,
            vendor=prov.vendor if prov else None,
            base_url=prov.base_url if prov else None,
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            extra=extra,
        )
        db.add(
            LlmUsageLog(
                id=new_ulid("lmu"),
                feature="chat",
                provider_id=m.provider_id,
                provider_name=m.provider_name or (prov.name if prov else None),
                vendor=prov.vendor if prov else None,
                model=m.model,
                status="ok",
                prompt_tokens=p_tok,
                completion_tokens=c_tok,
                total_tokens=p_tok + c_tok,
                tokens_estimated=estimated,
                estimated_cost_usd=cost,
                latency_ms=m.latency_ms,
                conversation_id=m.conversation_id,
                source_title=_sanitize_preview(conv_map.get(m.conversation_id, "AI 对话"), 200),
                request_preview=_sanitize_preview(req_text, 1200),
                response_preview=_sanitize_preview(m.content, 2000),
                error_message=None,
                created_at=m.created_at,
            )
        )
    db.commit()


async def test_provider_connection(
    *,
    provider: LlmProvider,
    api_key: str,
    model_override: str | None = None,
) -> dict[str, Any]:
    target_model = (model_override or provider.default_model).strip()
    extra = json.loads(provider.extra_json) if provider.extra_json else {}
    started = time.perf_counter()
    chunks: list[str] = []
    prompt_tokens = 0
    completion_tokens = 0
    test_prompt = "Reply with OK only."
    try:
        async for kind, val in stream_llm_chat(
            protocol=provider.protocol,
            base_url=provider.base_url,
            api_key=api_key,
            model=target_model,
            messages=[{"role": "user", "content": test_prompt}],
            temperature=0.0,
            extra=extra,
            max_tokens=32,
        ):
            if kind == "delta":
                chunks.append(str(val))
                if sum(len(c) for c in chunks) > 120:
                    break
            elif kind == "usage" and isinstance(val, dict):
                prompt_tokens = int(val.get("prompt_tokens") or prompt_tokens)
                completion_tokens = int(val.get("completion_tokens") or completion_tokens)
        latency_ms = int((time.perf_counter() - started) * 1000)
        preview = "".join(chunks).strip()[:120] or "(empty response)"
        record_llm_usage(
            feature="connectivity_test",
            provider_id=provider.id,
            provider_name=provider.name,
            vendor=provider.vendor,
            model=target_model,
            status="ok",
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            latency_ms=latency_ms,
            source_title=f"连通性测试 · {provider.name}",
            request_text=test_prompt,
            response_text=preview,
            base_url=provider.base_url,
            extra=extra,
        )
        return {
            "ok": True,
            "provider_id": provider.id,
            "model": target_model,
            "latency_ms": latency_ms,
            "reply_preview": preview,
            "error": None,
        }
    except Exception as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        err_msg = _sanitize_preview(str(exc), max_len=400) or "Unknown error"
        record_llm_usage(
            feature="connectivity_test",
            provider_id=provider.id,
            provider_name=provider.name,
            vendor=provider.vendor,
            model=target_model,
            status="error",
            latency_ms=latency_ms,
            source_title=f"连通性测试 · {provider.name}",
            request_text=test_prompt,
            error_message=err_msg,
            base_url=provider.base_url,
            extra=extra,
        )
        return {
            "ok": False,
            "provider_id": provider.id,
            "model": target_model,
            "latency_ms": latency_ms,
            "reply_preview": None,
            "error": err_msg,
        }


async def test_stateless_connection(
    *,
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
) -> dict[str, Any]:
    """Verify connectivity against an unsaved custom LLM endpoint before creating it."""
    clean_url = base_url.strip().rstrip("/")
    validate_outbound_url(clean_url, allow_private=True)
    target_model = model.strip()
    started = time.perf_counter()
    chunks: list[str] = []
    test_prompt = "Reply with OK only."
    try:
        async for kind, val in stream_llm_chat(
            protocol=protocol,
            base_url=clean_url,
            api_key=api_key.strip(),
            model=target_model,
            messages=[{"role": "user", "content": test_prompt}],
            temperature=0.0,
            max_tokens=32,
        ):
            if kind == "delta":
                chunks.append(str(val))
                if sum(len(c) for c in chunks) > 120:
                    break
        latency_ms = int((time.perf_counter() - started) * 1000)
        preview = "".join(chunks).strip()[:120] or "(empty response)"
        return {
            "ok": True,
            "provider_id": "draft",
            "model": target_model,
            "latency_ms": latency_ms,
            "reply_preview": preview,
            "error": None,
        }
    except Exception as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        err_msg = _sanitize_preview(str(exc), max_len=400) or "Unknown error"
        return {
            "ok": False,
            "provider_id": "draft",
            "model": target_model,
            "latency_ms": latency_ms,
            "reply_preview": None,
            "error": err_msg,
        }


async def fetch_provider_models(
    *,
    protocol: str,
    base_url: str,
    api_key: str,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    validate_outbound_url(base_url, allow_private=True)
    extra_headers: dict[str, str] = {}
    if isinstance(extra, dict) and isinstance(extra.get("headers"), dict):
        extra_headers = {str(k): str(v) for k, v in extra["headers"].items()}
    try:
        async with _build_async_client(base_url, timeout=15.0) as client:
            if protocol == "gemini":
                clean = base_url.rstrip("/")
                if not clean.endswith(("/v1", "/v1beta")):
                    clean = f"{clean}/v1beta"
                headers = {**extra_headers}
                if api_key:
                    headers["x-goog-api-key"] = api_key
                resp = await client.get(f"{clean}/models", headers=headers)
                if resp.status_code >= 400:
                    return {
                        "ok": False,
                        "models": [],
                        "error": _extract_error_detail(resp.status_code, resp.text),
                    }
                data = resp.json()
                names = [
                    str(m["name"]).removeprefix("models/")
                    for m in data.get("models", [])
                    if isinstance(m, dict)
                    and m.get("name")
                    and (
                        not m.get("supportedGenerationMethods")
                        or "generateContent" in (m.get("supportedGenerationMethods") or [])
                    )
                ]
                return {"ok": True, "models": sorted(set(names))[:200], "error": None}

            if protocol == "anthropic":
                clean = base_url.rstrip("/")
                url = f"{clean}/models" if clean.endswith("/v1") else f"{clean}/v1/models"
                headers = {"anthropic-version": "2023-06-01", **extra_headers}
                if api_key:
                    headers["x-api-key"] = api_key
                resp = await client.get(url, headers=headers)
                if resp.status_code >= 400:
                    return {
                        "ok": False,
                        "models": [],
                        "error": _extract_error_detail(resp.status_code, resp.text),
                    }
                data = resp.json()
                names = [
                    str(m["id"])
                    for m in data.get("data", [])
                    if isinstance(m, dict) and m.get("id")
                ]
                return {"ok": True, "models": names[:200], "error": None}

            # openai_compatible (with Ollama /api/tags fallback)
            clean = base_url.rstrip("/").removesuffix("/chat/completions")
            headers = {**extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            resp = await client.get(f"{clean}/models", headers=headers)
            if resp.status_code == 404 and ("11434" in clean or "ollama" in clean.lower()):
                parsed = urlparse(clean)
                origin = f"{parsed.scheme}://{parsed.netloc}"
                ollama_resp = await client.get(f"{origin}/api/tags", headers=extra_headers)
                if ollama_resp.status_code < 400:
                    odata = ollama_resp.json()
                    onames = [
                        str(m["name"])
                        for m in odata.get("models", [])
                        if isinstance(m, dict) and m.get("name")
                    ]
                    return {"ok": True, "models": sorted(set(onames))[:200], "error": None}
            if resp.status_code >= 400:
                return {
                    "ok": False,
                    "models": [],
                    "error": _extract_error_detail(resp.status_code, resp.text),
                }
            data = resp.json()
            raw_list = data.get("data") if isinstance(data, dict) else data
            names = [
                str(m["id"])
                for m in (raw_list or [])
                if isinstance(m, dict) and m.get("id")
            ]
            return {"ok": True, "models": sorted(set(names))[:200], "error": None}
    except Exception as exc:
        return {"ok": False, "models": [], "error": str(exc)[:300]}


# --- Auto-Failover Settings & Short-Lived Circuit-Breaker Cooldown ---

_FAILOVER_SETTING_KEY = "llm_failover_config"
_FEATURE_ROUTING_SETTING_KEY = "llm_feature_routing"

AI_FEATURE_DEFINITIONS: list[dict[str, str]] = [
    {
        "feature": "inbox_triage",
        "name_zh": "收件箱 AI 分诊（含微信）",
        "name_en": "Inbox & WeChat AI Triage",
        "desc_zh": "新入箱闪念与微信消息自动摘要、推荐流转类型与优先级",
        "desc_en": "Auto-summarize captures and suggest routing & priority",
    },
    {
        "feature": "clipper_summary",
        "name_zh": "Obsidian 网页剪藏摘要",
        "name_en": "Web Clipper Summary",
        "desc_zh": "剪藏网页后自动提炼 3 条中文核心要点与标签",
        "desc_en": "Extract 3 bullet takeaways & smart tags for clipped pages",
    },
    {
        "feature": "invest_analysis",
        "name_zh": "投研快讯催化分析",
        "name_en": "Investing Catalyst Analysis",
        "desc_zh": "自选命中快讯与手动情报的利好/利空及传导链分析",
        "desc_en": "Thesis-aware catalyst impact analysis on watchlist news",
    },
    {
        "feature": "study_quiz",
        "name_zh": "K12 针对性出题",
        "name_en": "K12 Targeted Quiz",
        "desc_zh": "结合本地学校 PDF/Word 资料与错题本生成年级同步变式题",
        "desc_en": "Generate grade-aligned quizzes from local materials",
    },
    {
        "feature": "study_tutor",
        "name_zh": "K12 双模式 AI 讲题",
        "name_en": "K12 Dual-Mode Tutor",
        "desc_zh": "孩子苏格拉底启发引导与家长速看解析模式讲题",
        "desc_en": "Student Socratic hints & parent quick explanation",
    },
    {
        "feature": "study_vision",
        "name_zh": "K12 扫描件视觉识题",
        "name_en": "K12 Vision OCR",
        "desc_zh": "对图片或扫描版 PDF 试卷进行多模态视觉精准识题",
        "desc_en": "Multimodal vision extraction for scanned worksheets",
    },
    {
        "feature": "chat_compact",
        "name_zh": "AI 对话上下文压缩",
        "name_en": "Chat Context Compaction",
        "desc_zh": "长对话自动/手动折叠早期历史为滚动摘要（关闭则走本地摘录）",
        "desc_en": "Summarize older chat turns (falls back to extractive digest)",
    },
    {
        "feature": "toolbox_translate",
        "name_zh": "工具箱 AI 翻译",
        "name_en": "Toolbox AI Translate",
        "desc_zh": "右侧工具箱多语翻译（关闭则自动回退免费在线翻译）",
        "desc_en": "LLM translation in Toolbox (falls back to free translator)",
    },
    {
        "feature": "software_guide",
        "name_zh": "常用软件 AI 安装文档",
        "name_en": "Software AI Install Guide",
        "desc_zh": "点击「建安装文档」时优先由大模型撰写安装命令、初始化配置与常用 Demo",
        "desc_en": "Generate tailored install steps, config & quick-start tips via LLM",
    },
    {
        "feature": "memory_extract",
        "name_zh": "长期记忆自动提炼",
        "name_en": "Long-Term Memory Extraction",
        "desc_zh": "对话压缩或结束后异步提炼稳定的个人偏好、画像与规则写入长期记忆",
        "desc_en": "Extract stable user preferences, profile & rules into long-term memory",
    },
]

_KNOWN_AI_FEATURES: set[str] = {item["feature"] for item in AI_FEATURE_DEFINITIONS}


def _default_feature_routing() -> dict[str, dict[str, Any]]:
    return {
        item["feature"]: {"enabled": True, "provider_id": None, "model": None}
        for item in AI_FEATURE_DEFINITIONS
    }


def get_llm_feature_routing(db: Session | None = None) -> dict[str, dict[str, Any]]:
    routing = _default_feature_routing()
    owned_session = db is None
    sess = db or get_session_factory()()
    try:
        row = sess.get(SystemSetting, _FEATURE_ROUTING_SETTING_KEY)
        if row and row.value:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                for feat, cfg in parsed.items():
                    if feat in _KNOWN_AI_FEATURES and isinstance(cfg, dict):
                        prov_id = str(cfg.get("provider_id") or "").strip() or None
                        model = str(cfg.get("model") or "").strip() or None
                        routing[feat] = {
                            "enabled": bool(cfg.get("enabled", True)),
                            "provider_id": prov_id,
                            "model": model if prov_id else None,
                        }
    except Exception:
        pass
    finally:
        if owned_session:
            sess.close()
    return routing


def save_llm_feature_routing(
    db: Session,
    updates: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    routing = get_llm_feature_routing(db)
    for item in updates:
        feat = str(item.get("feature") or "").strip()
        if feat not in _KNOWN_AI_FEATURES:
            continue
        prov_id = str(item.get("provider_id") or "").strip() or None
        model = str(item.get("model") or "").strip() or None
        routing[feat] = {
            "enabled": bool(item.get("enabled", True)),
            "provider_id": prov_id,
            "model": model if prov_id else None,
        }
    now = utc_now_iso()
    encoded = json.dumps(routing, ensure_ascii=False)
    row = db.get(SystemSetting, _FEATURE_ROUTING_SETTING_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_FEATURE_ROUTING_SETTING_KEY, value=encoded, updated_at=now))
    db.commit()
    return routing


def resolve_feature_llm_candidates(
    feature: str,
    db: Session | None = None,
    *,
    include_same_provider_alternates: bool = True,
    respect_cooldown: bool = True,
) -> tuple[bool, list[dict[str, Any]]]:
    """Return (feature_enabled, ordered_candidates) respecting per-module routing & toggles."""
    owned_session = db is None
    sess = db or get_session_factory()()
    try:
        routing = get_llm_feature_routing(sess)
        route = routing.get(feature)
        if route is not None and not route.get("enabled", True):
            return False, []

        base_candidates = resolve_default_llm_candidates(
            db=sess,
            include_same_provider_alternates=include_same_provider_alternates,
            respect_cooldown=respect_cooldown,
        )

        pinned_prov_id = route.get("provider_id") if route else None
        pinned_model = route.get("model") if route else None
        if not pinned_prov_id:
            return True, base_candidates

        prov = sess.get(LlmProvider, pinned_prov_id)
        if prov and prov.is_enabled == 1:
            api_key = get_provider_api_key(prov.id)
            if api_key or _is_local_url(prov.base_url):
                chosen_model = (pinned_model or prov.default_model).strip()
                cooled, rem = is_model_cooled_down(prov.id, chosen_model)
                pinned_cand: dict[str, Any] = {
                    "source": "llm_provider",
                    "provider_id": prov.id,
                    "provider_name": prov.name,
                    "vendor": prov.vendor,
                    "protocol": prov.protocol,
                    "base_url": prov.base_url,
                    "api_key": api_key,
                    "model": chosen_model,
                    "extra": _parse_provider_extra(prov),
                    "is_default": bool(prov.is_default),
                    "is_alternate_model": False,
                    "cooled_down": cooled,
                    "cooldown_remaining_sec": rem,
                }
                pinned_key = _candidate_key(prov.id, chosen_model)
                rest = [
                    c
                    for c in base_candidates
                    if _candidate_key(c.get("provider_id"), c.get("model")) != pinned_key
                ]
                return True, [pinned_cand, *rest]

        return True, base_candidates
    finally:
        if owned_session:
            sess.close()
DEFAULT_FAILOVER_CONFIG: dict[str, Any] = {
    "auto_failover": True,
    "failover_in_chat": True,
    "attempt_timeout_sec": 35,
    "cooldown_sec": 180,
}

# In-memory short-lived circuit breaker keyed by (provider_id or "env", model)
_model_failure_timestamps: dict[tuple[str, str], list[float]] = {}
_model_cooldown_until: dict[tuple[str, str], float] = {}
_FAILURE_WINDOW_SEC = 300.0

_FAST_MODEL_HINTS = ("flash", "mini", "turbo", "haiku", "air", "chat", "fast", "nano", "lite")
_SLOW_MODEL_HINTS = ("reasoner", "r1", "o1", "o3", "terra", "thinking", "opus")


def _normalize_failover_config(raw: dict[str, Any] | None) -> dict[str, Any]:
    data = dict(DEFAULT_FAILOVER_CONFIG)
    if isinstance(raw, dict):
        if "auto_failover" in raw:
            data["auto_failover"] = bool(raw["auto_failover"])
        if "failover_in_chat" in raw:
            data["failover_in_chat"] = bool(raw["failover_in_chat"])
        if "attempt_timeout_sec" in raw:
            try:
                data["attempt_timeout_sec"] = max(10, min(120, int(raw["attempt_timeout_sec"])))
            except (TypeError, ValueError):
                pass
        if "cooldown_sec" in raw:
            try:
                data["cooldown_sec"] = max(30, min(900, int(raw["cooldown_sec"])))
            except (TypeError, ValueError):
                pass
    return data


def get_llm_failover_config(db: Session | None = None) -> dict[str, Any]:
    owned_session = db is None
    sess = db or get_session_factory()()
    try:
        row = sess.get(SystemSetting, _FAILOVER_SETTING_KEY)
        if row and row.value:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                return _normalize_failover_config(parsed)
    except Exception:
        pass
    finally:
        if owned_session:
            sess.close()
    return dict(DEFAULT_FAILOVER_CONFIG)


def save_llm_failover_config(db: Session, payload: dict[str, Any]) -> dict[str, Any]:
    normalized = _normalize_failover_config(payload)
    now = utc_now_iso()
    encoded = json.dumps(normalized, ensure_ascii=False)
    row = db.get(SystemSetting, _FAILOVER_SETTING_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_FAILOVER_SETTING_KEY, value=encoded, updated_at=now))
    db.commit()
    return normalized


def _candidate_key(provider_id: str | None, model: str | None) -> tuple[str, str]:
    return (str(provider_id or "env"), str(model or ""))


def is_model_cooled_down(provider_id: str | None, model: str | None) -> tuple[bool, int]:
    key = _candidate_key(provider_id, model)
    until = _model_cooldown_until.get(key)
    if until is None:
        return False, 0
    remaining = until - time.monotonic()
    if remaining <= 0:
        _model_cooldown_until.pop(key, None)
        return False, 0
    return True, max(1, int(round(remaining)))


def record_model_failure(
    provider_id: str | None,
    model: str | None,
    *,
    cooldown_sec: int = 180,
) -> bool:
    """Track failure; after 2 failures within 5 minutes, deprioritize for cooldown_sec."""
    key = _candidate_key(provider_id, model)
    now = time.monotonic()
    recent = [
        ts
        for ts in _model_failure_timestamps.get(key, [])
        if now - ts <= _FAILURE_WINDOW_SEC
    ]
    recent.append(now)
    _model_failure_timestamps[key] = recent
    if len(recent) >= 2:
        _model_cooldown_until[key] = now + max(30, int(cooldown_sec))
        return True
    return False


def record_model_success(provider_id: str | None, model: str | None) -> None:
    key = _candidate_key(provider_id, model)
    _model_failure_timestamps.pop(key, None)
    _model_cooldown_until.pop(key, None)


def reset_failover_state() -> None:
    _model_failure_timestamps.clear()
    _model_cooldown_until.clear()


def _parse_provider_extra(prov: LlmProvider) -> dict[str, Any]:
    if not prov.extra_json:
        return {}
    try:
        parsed = json.loads(prov.extra_json)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _parse_provider_models(prov: LlmProvider) -> list[str]:
    models: list[str] = []
    try:
        parsed = json.loads(prov.models_json or "[]")
        if isinstance(parsed, list):
            models = [str(m).strip() for m in parsed if str(m).strip()]
    except json.JSONDecodeError:
        models = []
    if prov.default_model and prov.default_model not in models:
        models = [prov.default_model, *models]
    return models


def _rank_alternate_model(model_name: str) -> tuple[int, str]:
    low = model_name.lower()
    if any(h in low for h in _FAST_MODEL_HINTS):
        return (0, low)
    if any(h in low for h in _SLOW_MODEL_HINTS):
        return (2, low)
    return (1, low)


def resolve_default_llm_candidates(
    db: Session | None = None,
    *,
    include_same_provider_alternates: bool = True,
    max_same_provider_alternates: int = 2,
    respect_cooldown: bool = True,
) -> list[dict[str, Any]]:
    """Build ordered LLM candidate chain for automatic failover.

    Order:
    1) Primary default provider & all other enabled configured providers (default_model).
    2) Up to 2 faster alternate models from the primary provider (so single-provider
       setups still benefit from failover when a slow reasoning model times out).
    3) Legacy env fallback if no enabled DB providers exist.
    When `respect_cooldown=True`, currently cooled-down candidates are moved to the tail
    so healthy candidates are tried first while still keeping cooled models as last resort.
    """
    owned_session = db is None
    sess = db or get_session_factory()()
    base_candidates: list[dict[str, Any]] = []
    primary_prov_row: LlmProvider | None = None
    primary_api_key = ""
    primary_extra: dict[str, Any] = {}
    seen_keys: set[tuple[str, str]] = set()

    try:
        rows = sess.scalars(
            select(LlmProvider)
            .where(LlmProvider.is_enabled == 1)
            .order_by(LlmProvider.is_default.desc(), LlmProvider.updated_at.desc())
        ).all()
        for prov in rows:
            api_key = get_provider_api_key(prov.id)
            if not api_key and not _is_local_url(prov.base_url):
                continue
            extra = _parse_provider_extra(prov)
            if primary_prov_row is None:
                primary_prov_row = prov
                primary_api_key = api_key
                primary_extra = extra
            key = _candidate_key(prov.id, prov.default_model)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            cooled, rem = is_model_cooled_down(prov.id, prov.default_model)
            base_candidates.append(
                {
                    "source": "llm_provider",
                    "provider_id": prov.id,
                    "provider_name": prov.name,
                    "vendor": prov.vendor,
                    "protocol": prov.protocol,
                    "base_url": prov.base_url,
                    "api_key": api_key,
                    "model": prov.default_model,
                    "extra": extra,
                    "is_default": bool(prov.is_default),
                    "is_alternate_model": False,
                    "cooled_down": cooled,
                    "cooldown_remaining_sec": rem,
                }
            )
    except Exception as exc:
        logger.debug("Could not resolve llm_providers from DB: %s", exc)
    finally:
        if owned_session:
            sess.close()

    if include_same_provider_alternates and primary_prov_row is not None:
        all_models = _parse_provider_models(primary_prov_row)
        alt_models = [m for m in all_models if m != primary_prov_row.default_model]
        alt_models.sort(key=_rank_alternate_model)
        added = 0
        for alt_m in alt_models:
            if added >= max_same_provider_alternates:
                break
            key = _candidate_key(primary_prov_row.id, alt_m)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            cooled, rem = is_model_cooled_down(primary_prov_row.id, alt_m)
            base_candidates.append(
                {
                    "source": "llm_provider",
                    "provider_id": primary_prov_row.id,
                    "provider_name": primary_prov_row.name,
                    "vendor": primary_prov_row.vendor,
                    "protocol": primary_prov_row.protocol,
                    "base_url": primary_prov_row.base_url,
                    "api_key": primary_api_key,
                    "model": alt_m,
                    "extra": primary_extra,
                    "is_default": False,
                    "is_alternate_model": True,
                    "cooled_down": cooled,
                    "cooldown_remaining_sec": rem,
                }
            )
            added += 1

    if not base_candidates:
        cfg = cfg_module.settings
        if cfg.ai_api_base and cfg.ai_api_key:
            cooled, rem = is_model_cooled_down(None, cfg.ai_model)
            base_candidates.append(
                {
                    "source": "env_legacy",
                    "provider_id": None,
                    "provider_name": "Env OpenAI-Compatible",
                    "vendor": "custom",
                    "protocol": "openai_compatible",
                    "base_url": cfg.ai_api_base,
                    "api_key": cfg.ai_api_key,
                    "model": cfg.ai_model,
                    "extra": {},
                    "is_default": True,
                    "is_alternate_model": False,
                    "cooled_down": cooled,
                    "cooldown_remaining_sec": rem,
                }
            )

    if not respect_cooldown:
        return base_candidates

    healthy = [c for c in base_candidates if not c["cooled_down"]]
    cooled_list = [c for c in base_candidates if c["cooled_down"]]
    return healthy + cooled_list


# --- Unified Default LLM Resolver & JSON Completion (Inbox / Clipper / Investing) ---


def resolve_default_llm_config(db: Session | None = None) -> dict[str, Any] | None:
    """Resolve active default LLM provider (preserves configured default regardless of cooldown)."""
    candidates = resolve_default_llm_candidates(
        db=db,
        include_same_provider_alternates=False,
        respect_cooldown=False,
    )
    return candidates[0] if candidates else None


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse a JSON object robustly even when wrapped in ```json fences or brief prose."""
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        obj = json.loads(cleaned)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        obj = json.loads(cleaned[start : end + 1])
        if isinstance(obj, dict):
            return obj
    raise ValueError(f"LLM response did not contain a JSON object: {cleaned[:160]}")


async def complete_default_llm_json(
    *,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.2,
    max_tokens: int = 800,
    timeout: float = 20.0,
    feature: str = "internal",
    source_title: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]] | None:
    """Run a single-turn JSON completion with automatic multi-model failover on timeout/error."""
    failover_cfg = get_llm_failover_config()
    auto_failover = bool(failover_cfg.get("auto_failover", True))
    cooldown_sec = int(failover_cfg.get("cooldown_sec", 180))
    attempt_timeout_cap = float(failover_cfg.get("attempt_timeout_sec", 35))

    feature_enabled, candidates = resolve_feature_llm_candidates(
        feature,
        include_same_provider_alternates=auto_failover,
        respect_cooldown=auto_failover,
    )
    if not feature_enabled or not candidates:
        return None

    attempt_list = candidates[:3] if auto_failover else candidates[:1]
    primary_label = f"{attempt_list[0].get('provider_name')}/{attempt_list[0].get('model')}"
    first_error_summary: str | None = None
    last_exc: Exception | None = None

    for idx, cfg in enumerate(attempt_list):
        is_last = idx == len(attempt_list) - 1
        if is_last or len(attempt_list) == 1:
            effective_timeout = float(timeout)
        else:
            cap = max(attempt_timeout_cap, 45.0) if feature == "study_quiz" else attempt_timeout_cap
            effective_timeout = min(float(timeout), cap)

        started = time.perf_counter()
        usage_box = {"prompt_tokens": 0, "completion_tokens": 0}

        async def _collect(cand: dict[str, Any] = cfg, ubox: dict[str, int] = usage_box) -> str:
            chunks: list[str] = []
            async for kind, val in stream_llm_chat(
                protocol=cand["protocol"],
                base_url=cand["base_url"],
                api_key=cand["api_key"],
                model=cand["model"],
                messages=[{"role": "user", "content": user_prompt}],
                system_prompt=system_prompt,
                temperature=temperature,
                extra=cand.get("extra"),
                max_tokens=max_tokens,
            ):
                if kind == "delta":
                    chunks.append(str(val))
                elif kind == "usage" and isinstance(val, dict):
                    ubox["prompt_tokens"] = int(val.get("prompt_tokens") or ubox["prompt_tokens"])
                    ubox["completion_tokens"] = int(
                        val.get("completion_tokens") or ubox["completion_tokens"]
                    )
            return "".join(chunks)

        try:
            try:
                raw_text = await asyncio.wait_for(_collect(), timeout=effective_timeout)
            except TimeoutError as exc:
                raise TimeoutError(
                    f"模型 {cfg['model']} 响应超时（超过 {int(effective_timeout)} 秒）"
                ) from exc
            parsed = _extract_json_object(raw_text)
            latency_ms = int((time.perf_counter() - started) * 1000)
            record_model_success(cfg.get("provider_id"), cfg.get("model"))
            record_llm_usage(
                feature=feature,
                provider_id=cfg.get("provider_id"),
                provider_name=cfg.get("provider_name"),
                vendor=cfg.get("vendor"),
                model=cfg.get("model"),
                status="ok",
                prompt_tokens=usage_box["prompt_tokens"],
                completion_tokens=usage_box["completion_tokens"],
                latency_ms=latency_ms,
                source_title=source_title,
                request_text=user_prompt,
                response_text=raw_text,
                base_url=cfg.get("base_url"),
                extra=cfg.get("extra"),
            )
            result_cfg = dict(cfg)
            if idx > 0:
                result_cfg["failover_from"] = primary_label
                result_cfg["failover_reason"] = first_error_summary
            return parsed, result_cfg
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            err_msg = str(exc).strip() or f"{type(exc).__name__}"
            record_model_failure(
                cfg.get("provider_id"),
                cfg.get("model"),
                cooldown_sec=cooldown_sec,
            )
            record_llm_usage(
                feature=feature,
                provider_id=cfg.get("provider_id"),
                provider_name=cfg.get("provider_name"),
                vendor=cfg.get("vendor"),
                model=cfg.get("model"),
                status="error",
                prompt_tokens=usage_box["prompt_tokens"],
                completion_tokens=usage_box["completion_tokens"],
                latency_ms=latency_ms,
                source_title=source_title,
                request_text=user_prompt,
                error_message=err_msg,
                base_url=cfg.get("base_url"),
                extra=cfg.get("extra"),
            )
            if first_error_summary is None:
                first_error_summary = err_msg[:120]
            last_exc = exc
            if not is_last:
                nxt = attempt_list[idx + 1]
                logger.warning(
                    "LLM failover (%s): %s/%s failed (%s), switching to %s/%s",
                    feature,
                    cfg.get("provider_name"),
                    cfg.get("model"),
                    err_msg[:120],
                    nxt.get("provider_name"),
                    nxt.get("model"),
                )
                continue
            raise

    if last_exc is not None:
        raise last_exc
    return None


def _gemini_generate_url(base_url: str, model: str) -> str:
    clean = base_url.rstrip("/")
    if not clean.endswith(("/v1", "/v1beta")):
        clean = f"{clean}/v1beta"
    clean_model = model.removeprefix("models/")
    return f"{clean}/models/{clean_model}:generateContent"


async def complete_default_llm_vision(
    *,
    system_prompt: str,
    user_prompt: str,
    images: list[tuple[bytes, str]],
    temperature: float = 0.1,
    max_tokens: int = 2400,
    timeout: float = 60.0,
    feature: str = "study_vision",
    source_title: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """Run a multimodal vision completion with automatic multi-model failover on timeout/error."""
    failover_cfg = get_llm_failover_config()
    auto_failover = bool(failover_cfg.get("auto_failover", True))
    cooldown_sec = int(failover_cfg.get("cooldown_sec", 180))
    attempt_timeout_cap = float(failover_cfg.get("attempt_timeout_sec", 35))

    feature_enabled, candidates = resolve_feature_llm_candidates(
        feature,
        include_same_provider_alternates=auto_failover,
        respect_cooldown=auto_failover,
    )
    if not feature_enabled:
        raise RuntimeError(
            "「K12 扫描件视觉识题」AI 赋能当前已关闭，"
            "请前往「大模型配置 → AI 自动赋能模块」开启后再试。"
        )
    if not candidates:
        raise RuntimeError(
            "尚未配置全局默认大模型，请先前往「大模型配置」启用支持视觉的多模态模型"
            "（如 Gemini / GPT-4o / Claude / Qwen-VL）。"
        )
    if not images:
        raise ValueError("No images provided for vision completion")

    encoded_imgs = [
        (base64.b64encode(raw).decode("ascii"), mime) for raw, mime in images
    ]
    attempt_list = candidates[:3] if auto_failover else candidates[:1]
    primary_label = f"{attempt_list[0].get('provider_name')}/{attempt_list[0].get('model')}"
    first_error_summary: str | None = None
    last_exc: Exception | None = None

    for idx, cfg in enumerate(attempt_list):
        is_last = idx == len(attempt_list) - 1
        effective_timeout = (
            float(timeout)
            if (is_last or len(attempt_list) == 1)
            else min(float(timeout), max(attempt_timeout_cap, 45.0))
        )
        extra = cfg.get("extra") or {}
        extra_headers = (
            {str(k): str(v) for k, v in extra["headers"].items()}
            if isinstance(extra, dict) and isinstance(extra.get("headers"), dict)
            else {}
        )
        protocol = cfg["protocol"]
        base_url = cfg["base_url"]
        api_key = cfg["api_key"]
        model = cfg["model"]

        started = time.perf_counter()
        prompt_tokens = 0
        completion_tokens = 0
        result_text = ""

        try:
            async with _build_async_client(base_url, timeout=effective_timeout) as client:
                if protocol == "gemini":
                    url = _gemini_generate_url(base_url, model)
                    headers = {"Content-Type": "application/json", **extra_headers}
                    if api_key:
                        headers["x-goog-api-key"] = api_key
                    parts: list[dict[str, Any]] = [{"text": user_prompt}]
                    for b64, mime in encoded_imgs:
                        parts.append({"inlineData": {"mimeType": mime, "data": b64}})
                    payload: dict[str, Any] = {
                        "contents": [{"role": "user", "parts": parts}],
                        "generationConfig": {
                            "temperature": temperature,
                            "maxOutputTokens": max_tokens,
                        },
                    }
                    if system_prompt.strip():
                        payload["systemInstruction"] = {"parts": [{"text": system_prompt.strip()}]}
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise RuntimeError(_extract_error_detail(resp.status_code, resp.text))
                    data = resp.json()
                    meta = data.get("usageMetadata") or {}
                    prompt_tokens = int(meta.get("promptTokenCount") or 0)
                    completion_tokens = int(meta.get("candidatesTokenCount") or 0)
                    cands = data.get("candidates") or []
                    if cands:
                        out_parts = (cands[0].get("content") or {}).get("parts") or []
                        result_text = "".join(
                            str(p.get("text") or "")
                            for p in out_parts
                            if isinstance(p, dict) and not p.get("thought")
                        ).strip()

                elif protocol == "anthropic":
                    url = _anthropic_messages_url(base_url)
                    headers = {
                        "Content-Type": "application/json",
                        "anthropic-version": "2023-06-01",
                        **extra_headers,
                    }
                    if api_key:
                        headers["x-api-key"] = api_key
                    content_blocks: list[dict[str, Any]] = [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": mime,
                                "data": b64,
                            },
                        }
                        for b64, mime in encoded_imgs
                    ]
                    content_blocks.append({"type": "text", "text": user_prompt})
                    payload = {
                        "model": model,
                        "max_tokens": int(max_tokens),
                        "temperature": temperature,
                        "messages": [{"role": "user", "content": content_blocks}],
                    }
                    if system_prompt.strip():
                        payload["system"] = system_prompt.strip()
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise RuntimeError(_extract_error_detail(resp.status_code, resp.text))
                    data = resp.json()
                    usage = data.get("usage") or {}
                    prompt_tokens = int(usage.get("input_tokens") or 0)
                    completion_tokens = int(usage.get("output_tokens") or 0)
                    result_text = "".join(
                        str(b.get("text") or "")
                        for b in (data.get("content") or [])
                        if isinstance(b, dict) and b.get("type") == "text"
                    ).strip()

                else:
                    url = _openai_chat_url(base_url)
                    headers = {"Content-Type": "application/json", **extra_headers}
                    if api_key:
                        headers["Authorization"] = f"Bearer {api_key}"
                    user_content: list[dict[str, Any]] = [{"type": "text", "text": user_prompt}]
                    for b64, mime in encoded_imgs:
                        user_content.append(
                            {
                                "type": "image_url",
                                "image_url": {"url": f"data:{mime};base64,{b64}"},
                            }
                        )
                    messages_payload: list[dict[str, Any]] = []
                    if system_prompt.strip():
                        messages_payload.append(
                            {"role": "system", "content": system_prompt.strip()}
                        )
                    messages_payload.append({"role": "user", "content": user_content})
                    payload = {
                        "model": model,
                        "messages": messages_payload,
                        "max_tokens": int(max_tokens),
                    }
                    if not model.lower().startswith(("o1", "o3")):
                        payload["temperature"] = temperature
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code >= 400:
                        raise RuntimeError(_extract_error_detail(resp.status_code, resp.text))
                    data = resp.json()
                    usage = data.get("usage") or {}
                    prompt_tokens = int(usage.get("prompt_tokens") or 0)
                    completion_tokens = int(usage.get("completion_tokens") or 0)
                    choices = data.get("choices") or []
                    if choices:
                        msg = choices[0].get("message") or {}
                        result_text = str(msg.get("content") or "").strip()

            latency_ms = int((time.perf_counter() - started) * 1000)
            record_model_success(cfg.get("provider_id"), model)
            record_llm_usage(
                feature=feature,
                provider_id=cfg.get("provider_id"),
                provider_name=cfg.get("provider_name"),
                vendor=cfg.get("vendor"),
                model=model,
                status="ok",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=latency_ms,
                source_title=source_title,
                request_text=f"{user_prompt[:400]} [{len(images)} image(s)]",
                response_text=result_text,
                base_url=base_url,
                extra=extra,
            )
            result_cfg = dict(cfg)
            if idx > 0:
                result_cfg["failover_from"] = primary_label
                result_cfg["failover_reason"] = first_error_summary
            return result_text, result_cfg
        except Exception as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            err_msg = str(exc).strip() or f"{type(exc).__name__}"
            record_model_failure(cfg.get("provider_id"), model, cooldown_sec=cooldown_sec)
            record_llm_usage(
                feature=feature,
                provider_id=cfg.get("provider_id"),
                provider_name=cfg.get("provider_name"),
                vendor=cfg.get("vendor"),
                model=model,
                status="error",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=latency_ms,
                source_title=source_title,
                request_text=f"{user_prompt[:400]} [{len(images)} image(s)]",
                error_message=err_msg,
                base_url=base_url,
                extra=extra,
            )
            if first_error_summary is None:
                first_error_summary = err_msg[:120]
            last_exc = exc
            if not is_last:
                nxt = attempt_list[idx + 1]
                logger.warning(
                    "LLM vision failover (%s): %s/%s failed (%s), switching to %s/%s",
                    feature,
                    cfg.get("provider_name"),
                    model,
                    err_msg[:120],
                    nxt.get("provider_name"),
                    nxt.get("model"),
                )
                continue
            raise

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No vision LLM candidate succeeded")
