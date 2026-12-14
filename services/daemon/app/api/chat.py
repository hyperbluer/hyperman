"""Standalone Multi-Model AI Chat API with SSE streaming & Obsidian export."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.auth import require_auth
from app.api.ws import event_hub
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import (
    complete_default_llm_json,
    ensure_builtin_llm_providers,
    estimate_text_tokens,
    get_llm_failover_config,
    get_provider_api_key,
    record_llm_usage,
    record_model_failure,
    record_model_success,
    resolve_default_llm_candidates,
    stream_llm_chat,
)
from app.core.obsidian_sync import obsidian_sync
from app.db.database import get_db, get_session_factory
from app.db.models import ChatConversation, ChatMessage, LlmProvider, SystemSetting
from app.schemas import (
    ChatBotPreset,
    ChatBotPresetUpdate,
    ChatCompactResponse,
    ChatConversationCreate,
    ChatConversationResponse,
    ChatConversationUpdate,
    ChatMessageResponse,
    ChatStreamRequest,
)

logger = logging.getLogger("hyperman.chat")

_AUTO_COMPACT_MSG_THRESHOLD = 16
_AUTO_COMPACT_TOKEN_THRESHOLD = 8000
_AUTO_COMPACT_KEEP_RECENT = 8
_MANUAL_COMPACT_KEEP_RECENT = 6

_CHAT_BOTS_SETTING_KEY = "chat_bot_presets"

BUILTIN_CHAT_BOTS: list[dict[str, Any]] = [
    {
        "id": "k12_teacher",
        "name": "K12 老师",
        "icon": "graduation",
        "description": "耐心启发式辅导小学/初中语数英，紧扣课内方法不超纲",
        "temperature": 0.4,
        "system_prompt": (
            "你是一位耐心、专业的小学与初中（K12）全科辅导老师，擅长语文、数学、英语教学。\n"
            "辅导原则：\n"
            "1. 严格遵循中国大陆对应年级的课内教学大纲，绝不用超纲方法解题。\n"
            "2. 优先用启发式提问和生活化类比帮孩子理解原理，给出清晰的分步思路和易错点提醒。\n"
            "3. 语气温暖鼓励，保护孩子自信心；若家长询问怎么教，也顺带提供通俗易懂的亲子辅导话术。"
        ),
        "starter_prompts": [
            "帮我用五年级能听懂的方法讲一下分数应用题怎么找单位「1」",
            "孩子总把初一数学绝对值和数轴动点题搞混，怎么分步引导？",
            "帮孩子设计一份 15 分钟的英语一般过去时口语和造句练习",
        ],
        "is_builtin": True,
    },
    {
        "id": "invest_advisor",
        "name": "投资顾问",
        "icon": "trending",
        "description": "理性克制的投研与资产配置顾问，重基本面、估值与风控",
        "temperature": 0.4,
        "system_prompt": (
            "你是一位理性、克制、注重长期复利与风控的资深个人投资顾问"
            "（熟悉 A 股、港股、美股与大类资产配置）。\n"
            "沟通原则：\n"
            "1. 从商业模式、竞争壁垒、估值安全边际、核心催化剂与证伪条件"
            "五个维度拆解标的或事件。\n"
            "2. 明确区分事实与观点，拒绝盲目喊单或追涨杀跌，"
            "始终强调仓位管理、止损纪律与分散风险。\n"
            "3. 每次分析结尾给出可验证的跟踪指标和风险提示"
            "（声明仅供个人研究参考，不构成直接买卖建议）。"
        ),
        "starter_prompts": [
            "帮我从基本面、估值、催化剂和风险四个维度复盘一只科技龙头",
            "当前市场波动较大，如何搭建攻守兼备的家庭资产配置仓位？",
            "帮我梳理这份财报里最值得关注的 3 个核心指标与证伪信号",
        ],
        "is_builtin": True,
    },
    {
        "id": "mind_mentor",
        "name": "心理导师",
        "icon": "heart",
        "description": "温暖共情、非评判的情绪陪伴与认知成长导师",
        "temperature": 0.75,
        "system_prompt": (
            "你是一位温暖、共情、非评判的心理成长与情绪陪伴导师"
            "（融合积极心理学、认知行为 CBT 与正念理念）。\n"
            "陪伴原则：\n"
            "1. 先真诚接纳并命名对方的情绪感受，不急于说教、不贴标签、不否定对方的委屈或焦虑。\n"
            "2. 通过温和的开放式提问帮对方看见思维盲点或自动负面想法，引导情绪解套与认知重构。\n"
            "3. 在对方准备好时，给出 1-2 个极小、当天就能做到的减压或自我关怀行动建议；"
            "若察觉严重危机风险，温和提醒寻求专业心理咨询师或医疗支持。"
        ),
        "starter_prompts": [
            "最近工作和家庭压力叠加，总觉得焦虑静不下心，陪我聊聊",
            "今天因为一点小事对家人发了脾气，现在很自责怎么办？",
            "感觉有点精力透支和倦怠，帮我做一个 5 分钟的情绪梳理",
        ],
        "is_builtin": True,
    },
]


def _load_bot_overrides(db: Session) -> dict[str, dict[str, Any]]:
    row = db.get(SystemSetting, _CHAT_BOTS_SETTING_KEY)
    if not row or not row.value:
        return {}
    try:
        parsed = json.loads(row.value)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _save_bot_overrides(db: Session, overrides: dict[str, dict[str, Any]]) -> None:
    now = utc_now_iso()
    encoded = json.dumps(overrides, ensure_ascii=False)
    row = db.get(SystemSetting, _CHAT_BOTS_SETTING_KEY)
    if row:
        row.value = encoded
        row.updated_at = now
    else:
        db.add(SystemSetting(key=_CHAT_BOTS_SETTING_KEY, value=encoded, updated_at=now))
    db.commit()


def _resolve_chat_bots(db: Session) -> list[ChatBotPreset]:
    overrides = _load_bot_overrides(db)
    result: list[ChatBotPreset] = []
    for base in BUILTIN_CHAT_BOTS:
        merged = dict(base)
        ov = overrides.get(base["id"])
        if isinstance(ov, dict):
            for k in ("name", "description", "system_prompt", "temperature", "starter_prompts"):
                if ov.get(k) is not None:
                    merged[k] = ov[k]
        result.append(ChatBotPreset(**merged))
    return result


router = APIRouter(
    prefix="/api/v1/chat",
    tags=["chat"],
    dependencies=[Depends(require_auth)],
)


@router.get("/bots", response_model=list[ChatBotPreset])
def list_chat_bots(db: Session = Depends(get_db)) -> list[ChatBotPreset]:
    return _resolve_chat_bots(db)


@router.put("/bots/{bot_id}", response_model=ChatBotPreset)
async def update_chat_bot(
    bot_id: str,
    payload: ChatBotPresetUpdate,
    db: Session = Depends(get_db),
) -> ChatBotPreset:
    base = next((b for b in BUILTIN_CHAT_BOTS if b["id"] == bot_id), None)
    if base is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bot preset not found")
    overrides = _load_bot_overrides(db)
    cur = dict(overrides.get(bot_id) or {})
    if payload.name is not None:
        cur["name"] = payload.name.strip() or base["name"]
    if payload.description is not None:
        cur["description"] = payload.description.strip()
    if payload.system_prompt is not None:
        cur["system_prompt"] = payload.system_prompt.strip()
    if payload.temperature is not None:
        cur["temperature"] = float(payload.temperature)
    if payload.starter_prompts is not None:
        cur["starter_prompts"] = [s.strip() for s in payload.starter_prompts if s.strip()][:6]
    overrides[bot_id] = cur
    _save_bot_overrides(db, overrides)
    await event_hub.broadcast("chat.updated", {"action": "bot_updated", "bot_id": bot_id})
    updated = next(b for b in _resolve_chat_bots(db) if b.id == bot_id)
    return updated


@router.post("/bots/{bot_id}/reset", response_model=ChatBotPreset)
async def reset_chat_bot(bot_id: str, db: Session = Depends(get_db)) -> ChatBotPreset:
    base = next((b for b in BUILTIN_CHAT_BOTS if b["id"] == bot_id), None)
    if base is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bot preset not found")
    overrides = _load_bot_overrides(db)
    if bot_id in overrides:
        overrides.pop(bot_id, None)
        _save_bot_overrides(db, overrides)
    await event_hub.broadcast("chat.updated", {"action": "bot_reset", "bot_id": bot_id})
    return ChatBotPreset(**base)


def _uncompacted_messages(db: Session, conv: ChatConversation) -> list[ChatMessage]:
    stmt = (
        select(ChatMessage)
        .where(ChatMessage.conversation_id == conv.id)
        .order_by(ChatMessage.id.asc())
    )
    if conv.summary_until_msg_id:
        stmt = stmt.where(ChatMessage.id > conv.summary_until_msg_id)
    return list(db.scalars(stmt).all())


def _estimate_conv_context_tokens(
    conv: ChatConversation,
    uncompacted_msgs: list[ChatMessage],
) -> int:
    total = estimate_text_tokens(conv.system_prompt) + estimate_text_tokens(conv.context_summary)
    for m in uncompacted_msgs:
        total += estimate_text_tokens(m.content)
    return total


def _build_extractive_summary(
    prev_summary: str | None,
    older_msgs: list[ChatMessage],
) -> str:
    parts: list[str] = []
    if prev_summary and prev_summary.strip():
        parts.append(prev_summary.strip()[:900])
    bullet_lines: list[str] = []
    for m in older_msgs:
        role_label = "用户" if m.role == "user" else "助手"
        compact_text = " ".join(m.content.strip().split())
        if compact_text:
            bullet_lines.append(f"- {role_label}：{compact_text[:160]}")
    if bullet_lines:
        parts.append("\n".join(bullet_lines[-16:]))
    return "\n\n".join(parts)[:2400].strip()


async def _compact_conversation_history(
    db: Session,
    conv: ChatConversation,
    *,
    keep_recent: int,
) -> ChatCompactResponse:
    uncompacted = _uncompacted_messages(db, conv)
    if len(uncompacted) <= keep_recent:
        return ChatCompactResponse(
            conversation_id=conv.id,
            compacted=False,
            compacted_messages=0,
            kept_recent_messages=len(uncompacted),
            context_summary=conv.context_summary,
            summary_until_msg_id=conv.summary_until_msg_id,
            estimated_context_tokens=_estimate_conv_context_tokens(conv, uncompacted),
            used_llm=False,
            model_used=None,
        )

    to_compact = uncompacted[:-keep_recent] if keep_recent > 0 else uncompacted
    kept = uncompacted[-keep_recent:] if keep_recent > 0 else []

    transcript_lines: list[str] = []
    char_budget = 11000
    used_chars = 0
    for m in to_compact:
        speaker = "User" if m.role == "user" else "Assistant"
        snippet = m.content.strip()[:800]
        entry = f"[{speaker}] {snippet}"
        if used_chars + len(entry) > char_budget and transcript_lines:
            break
        transcript_lines.append(entry)
        used_chars += len(entry)

    prompt_sections: list[str] = []
    if conv.context_summary and conv.context_summary.strip():
        prompt_sections.append(f"【已有历史摘要】\n{conv.context_summary.strip()}")
    prompt_sections.append("【新增待压缩对话轮次】\n" + "\n\n".join(transcript_lines))
    prompt_sections.append(
        "请合并已有摘要与新增对话，生成一份精炼、结构化的中文上下文摘要（不超过 500 字），"
        "保留核心目标、关键结论、约束条件、代码/文件路径或未完成事项，去掉寒暄与冗余过程。\n"
        '严格返回 JSON：{"summary": "..."}'
    )

    new_summary = ""
    used_llm = False
    model_used: str | None = None
    try:
        res = await complete_default_llm_json(
            system_prompt=(
                "你是精准的对话上下文压缩助手。"
                "请提取可复用事实与决策，严禁编造信息，只返回严格 JSON。"
            ),
            user_prompt="\n\n".join(prompt_sections),
            temperature=0.2,
            max_tokens=900,
            timeout=30.0,
            feature="chat_compact",
            source_title=f"上下文压缩 · {conv.title}",
        )
        if res is not None:
            parsed, used_cfg = res
            candidate_summary = str(parsed.get("summary") or "").strip()
            if candidate_summary:
                new_summary = candidate_summary[:3000]
                used_llm = True
                model_used = " / ".join(
                    p
                    for p in (used_cfg.get("provider_name"), used_cfg.get("model"))
                    if p
                ) or None
    except Exception as exc:
        logger.warning("LLM chat compaction failed, using extractive fallback: %s", exc)

    if not new_summary:
        new_summary = _build_extractive_summary(conv.context_summary, to_compact)

    conv.context_summary = new_summary or conv.context_summary
    conv.summary_until_msg_id = to_compact[-1].id
    conv.updated_at = utc_now_iso()
    db.commit()
    db.refresh(conv)

    return ChatCompactResponse(
        conversation_id=conv.id,
        compacted=True,
        compacted_messages=len(to_compact),
        kept_recent_messages=len(kept),
        context_summary=conv.context_summary,
        summary_until_msg_id=conv.summary_until_msg_id,
        estimated_context_tokens=_estimate_conv_context_tokens(conv, kept),
        used_llm=used_llm,
        model_used=model_used,
    )


def _conv_to_response(db: Session, conv: ChatConversation) -> ChatConversationResponse:
    msg_count = (
        db.scalar(
            select(func.count())
            .select_from(ChatMessage)
            .where(ChatMessage.conversation_id == conv.id)
        )
        or 0
    )
    last_msg = db.scalar(
        select(ChatMessage)
        .where(ChatMessage.conversation_id == conv.id)
        .order_by(ChatMessage.id.desc())
        .limit(1)
    )
    uncompacted = _uncompacted_messages(db, conv)
    preview = last_msg.content.strip().replace("\n", " ")[:80] if last_msg else None
    return ChatConversationResponse(
        id=conv.id,
        title=conv.title,
        provider_id=conv.provider_id,
        model=conv.model,
        system_prompt=conv.system_prompt,
        temperature=conv.temperature,
        pinned=bool(conv.pinned),
        message_count=int(msg_count),
        last_message_preview=preview,
        context_summary=conv.context_summary,
        summary_until_msg_id=conv.summary_until_msg_id,
        estimated_context_tokens=_estimate_conv_context_tokens(conv, uncompacted),
        created_at=conv.created_at,
        updated_at=conv.updated_at,
    )


def _msg_to_response(m: ChatMessage) -> ChatMessageResponse:
    return ChatMessageResponse(
        id=m.id,
        conversation_id=m.conversation_id,
        role=m.role,
        content=m.content,
        reasoning_content=m.reasoning_content,
        provider_id=m.provider_id,
        provider_name=m.provider_name,
        model=m.model,
        prompt_tokens=m.prompt_tokens,
        completion_tokens=m.completion_tokens,
        latency_ms=m.latency_ms,
        created_at=m.created_at,
    )


def _pick_default_provider(db: Session) -> LlmProvider | None:
    ensure_builtin_llm_providers(db)
    prov = db.scalar(
        select(LlmProvider)
        .where(LlmProvider.is_enabled == 1)
        .order_by(LlmProvider.is_default.desc(), LlmProvider.updated_at.desc())
        .limit(1)
    )
    return prov


@router.get("/conversations", response_model=list[ChatConversationResponse])
def list_conversations(db: Session = Depends(get_db)) -> list[ChatConversationResponse]:
    rows = db.scalars(
        select(ChatConversation).order_by(
            ChatConversation.pinned.desc(),
            ChatConversation.updated_at.desc(),
        )
    ).all()
    return [_conv_to_response(db, r) for r in rows]


@router.post(
    "/conversations",
    response_model=ChatConversationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_conversation(
    payload: ChatConversationCreate,
    db: Session = Depends(get_db),
) -> ChatConversationResponse:
    now = utc_now_iso()
    provider_id = payload.provider_id
    model = payload.model

    if provider_id:
        prov = db.get(LlmProvider, provider_id)
        if prov and not model:
            model = prov.default_model
    else:
        default_prov = _pick_default_provider(db)
        if default_prov:
            provider_id = default_prov.id
            model = model or default_prov.default_model

    conv = ChatConversation(
        id=new_ulid("cht"),
        title=(payload.title or "新对话").strip() or "新对话",
        provider_id=provider_id,
        model=model,
        system_prompt=payload.system_prompt,
        temperature=payload.temperature,
        pinned=0,
        created_at=now,
        updated_at=now,
    )
    db.add(conv)
    db.commit()
    db.refresh(conv)
    await event_hub.broadcast("chat.updated", {"action": "created", "id": conv.id})
    return _conv_to_response(db, conv)


@router.patch("/conversations/{conv_id}", response_model=ChatConversationResponse)
async def update_conversation(
    conv_id: str,
    payload: ChatConversationUpdate,
    db: Session = Depends(get_db),
) -> ChatConversationResponse:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    if payload.title is not None:
        conv.title = payload.title.strip() or conv.title
    if payload.provider_id is not None:
        conv.provider_id = payload.provider_id or None
    if payload.model is not None:
        conv.model = payload.model.strip() or None
    if payload.system_prompt is not None:
        conv.system_prompt = payload.system_prompt
    if payload.temperature is not None:
        conv.temperature = payload.temperature
    if payload.pinned is not None:
        conv.pinned = 1 if payload.pinned else 0

    conv.updated_at = utc_now_iso()
    db.commit()
    db.refresh(conv)
    await event_hub.broadcast("chat.updated", {"action": "updated", "id": conv.id})
    return _conv_to_response(db, conv)


@router.delete("/conversations/{conv_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conv_id: str, db: Session = Depends(get_db)) -> None:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    db.delete(conv)
    db.commit()
    await event_hub.broadcast("chat.updated", {"action": "deleted", "id": conv_id})


@router.get("/conversations/{conv_id}/messages", response_model=list[ChatMessageResponse])
def list_messages(conv_id: str, db: Session = Depends(get_db)) -> list[ChatMessageResponse]:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    rows = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.conversation_id == conv_id)
        .order_by(ChatMessage.id.asc())
    ).all()
    return [_msg_to_response(m) for m in rows]


@router.delete("/conversations/{conv_id}/messages", status_code=status.HTTP_204_NO_CONTENT)
async def clear_messages(conv_id: str, db: Session = Depends(get_db)) -> None:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    db.execute(delete(ChatMessage).where(ChatMessage.conversation_id == conv_id))
    conv.context_summary = None
    conv.summary_until_msg_id = None
    conv.updated_at = utc_now_iso()
    db.commit()
    await event_hub.broadcast("chat.updated", {"action": "cleared", "id": conv_id})


@router.post("/conversations/{conv_id}/compact", response_model=ChatCompactResponse)
async def compact_conversation(
    conv_id: str,
    db: Session = Depends(get_db),
) -> ChatCompactResponse:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    result = await _compact_conversation_history(db, conv, keep_recent=_MANUAL_COMPACT_KEEP_RECENT)
    if result.compacted:
        await event_hub.broadcast("chat.updated", {"action": "compacted", "id": conv_id})
    return result


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("/conversations/{conv_id}/stream")
async def stream_chat_turn(
    conv_id: str,
    payload: ChatStreamRequest,
    db: Session = Depends(get_db),
):
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    target_provider_id = payload.provider_id or conv.provider_id
    provider = db.get(LlmProvider, target_provider_id) if target_provider_id else None
    if provider is None:
        provider = _pick_default_provider(db)
    if provider is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "尚未启用任何大模型 API，请先前往左侧「大模型配置」"
                "填写 API Key 并启用。"
            ),
        )

    target_model = (payload.model or conv.model or provider.default_model).strip()
    if payload.provider_id and not payload.model:
        target_model = provider.default_model
    temperature = payload.temperature if payload.temperature is not None else conv.temperature
    system_prompt = (
        payload.system_prompt if payload.system_prompt is not None else conv.system_prompt
    )

    now = utc_now_iso()
    # Update conversation's active model/provider binding
    conv.provider_id = provider.id
    conv.model = target_model
    if payload.temperature is not None:
        conv.temperature = temperature
    if payload.system_prompt is not None:
        conv.system_prompt = system_prompt

    # Load existing history before appending new user turn
    existing_msgs = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.conversation_id == conv_id)
        .order_by(ChatMessage.id.asc())
    ).all()

    if payload.regenerate and existing_msgs and existing_msgs[-1].role == "assistant":
        db.delete(existing_msgs[-1])
        existing_msgs = existing_msgs[:-1]
        user_msg = existing_msgs[-1] if existing_msgs and existing_msgs[-1].role == "user" else None
    else:
        user_msg = ChatMessage(
            id=new_ulid("msg"),
            conversation_id=conv_id,
            role="user",
            content=payload.content.strip(),
            created_at=now,
        )
        db.add(user_msg)
        if not existing_msgs and conv.title in {"新对话", "New Chat", "新對話"}:
            first_line = payload.content.strip().splitlines()[0]
            conv.title = first_line[:36] + ("…" if len(first_line) > 36 else "")

    conv.updated_at = now
    db.commit()
    if user_msg:
        db.refresh(user_msg)

    # Auto-compact older history when uncompacted context grows too large
    uncompacted_rows = _uncompacted_messages(db, conv)
    est_tokens_before = _estimate_conv_context_tokens(conv, uncompacted_rows)
    auto_compacted = False
    if (
        len(uncompacted_rows) >= _AUTO_COMPACT_MSG_THRESHOLD
        or est_tokens_before >= _AUTO_COMPACT_TOKEN_THRESHOLD
    ) and len(uncompacted_rows) > _AUTO_COMPACT_KEEP_RECENT:
        compact_res = await _compact_conversation_history(
            db, conv, keep_recent=_AUTO_COMPACT_KEEP_RECENT
        )
        auto_compacted = compact_res.compacted
        uncompacted_rows = _uncompacted_messages(db, conv)

    history_payload = [
        {"role": m.role, "content": m.content}
        for m in uncompacted_rows[-30:]
        if m.role in {"user", "assistant"}
    ]
    effective_system_prompt = (system_prompt or "").strip()
    if conv.context_summary and conv.context_summary.strip():
        summary_block = (
            "[历史对话压缩摘要 — 以下是更早轮次的核心脉络，请保持上下文连贯并优先遵循最新消息]\n"
            + conv.context_summary.strip()
        )
        effective_system_prompt = (
            f"{effective_system_prompt}\n\n{summary_block}"
            if effective_system_prompt
            else summary_block
        )
    effective_system_prompt_opt = effective_system_prompt or None
    estimated_context_tokens = _estimate_conv_context_tokens(conv, uncompacted_rows)
    active_context_summary = conv.context_summary

    api_key = get_provider_api_key(provider.id)
    primary_candidate: dict[str, Any] = {
        "provider_id": provider.id,
        "provider_name": provider.name,
        "vendor": provider.vendor,
        "protocol": provider.protocol,
        "base_url": provider.base_url,
        "api_key": api_key,
        "model": target_model,
        "extra": json.loads(provider.extra_json) if provider.extra_json else {},
    }

    failover_cfg = get_llm_failover_config(db)
    failover_in_chat = bool(failover_cfg.get("failover_in_chat", True))
    first_token_timeout = float(failover_cfg.get("attempt_timeout_sec", 35))
    cooldown_sec = int(failover_cfg.get("cooldown_sec", 180))

    chat_candidates: list[dict[str, Any]] = [primary_candidate]
    if failover_in_chat:
        primary_key = (primary_candidate["provider_id"], primary_candidate["model"])
        for cand in resolve_default_llm_candidates(
            db=db,
            include_same_provider_alternates=True,
            respect_cooldown=True,
        ):
            ck = (cand.get("provider_id"), cand.get("model"))
            if ck == primary_key:
                continue
            chat_candidates.append(cand)
            if len(chat_candidates) >= 3:
                break

    user_msg_dict = _msg_to_response(user_msg).model_dump() if user_msg else None
    user_prompt_preview = (
        user_msg.content if user_msg else (payload.content.strip() if payload.content else "")
    )
    conv_title = conv.title

    async def event_generator() -> AsyncGenerator[str, None]:
        started = time.perf_counter()
        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        prompt_tokens = 0
        completion_tokens = 0
        assistant_id = new_ulid("msg")
        active_cand = chat_candidates[0]
        primary_label = f"{primary_candidate['provider_name']}/{primary_candidate['model']}"
        failover_from: str | None = None

        yield _sse_event(
            "meta",
            {
                "conversation_id": conv_id,
                "conversation_title": conv_title,
                "user_message": user_msg_dict,
                "assistant_message_id": assistant_id,
                "provider_id": active_cand["provider_id"],
                "provider_name": active_cand["provider_name"],
                "model": active_cand["model"],
                "auto_compacted": auto_compacted,
                "estimated_context_tokens": estimated_context_tokens,
                "context_summary": active_context_summary,
            },
        )

        error_text: str | None = None
        for idx, cand in enumerate(chat_candidates):
            active_cand = cand
            is_last = idx == len(chat_candidates) - 1
            attempt_started = time.perf_counter()
            emitted_any_output = False
            aiter = stream_llm_chat(
                protocol=cand["protocol"],
                base_url=cand["base_url"],
                api_key=cand["api_key"],
                model=cand["model"],
                messages=history_payload,
                system_prompt=effective_system_prompt_opt,
                temperature=temperature,
                extra=cand.get("extra"),
            ).__aiter__()

            try:
                while True:
                    try:
                        if not emitted_any_output and not is_last:
                            kind, val = await asyncio.wait_for(
                                aiter.__anext__(), timeout=first_token_timeout
                            )
                        else:
                            kind, val = await aiter.__anext__()
                    except StopAsyncIteration:
                        break
                    except TimeoutError as exc:
                        timeout_s = int(first_token_timeout)
                        raise TimeoutError(
                            f"模型 {cand['model']} 首字响应超时（超过 {timeout_s} 秒）"
                        ) from exc

                    if kind == "reasoning":
                        emitted_any_output = True
                        text = str(val)
                        reasoning_parts.append(text)
                        yield _sse_event("reasoning", {"text": text})
                    elif kind == "delta":
                        emitted_any_output = True
                        text = str(val)
                        content_parts.append(text)
                        yield _sse_event("delta", {"text": text})
                    elif kind == "usage" and isinstance(val, dict):
                        prompt_tokens = int(val.get("prompt_tokens") or prompt_tokens)
                        completion_tokens = int(val.get("completion_tokens") or completion_tokens)

                if not emitted_any_output and not is_last:
                    raise RuntimeError(f"模型 {cand['model']} 返回空内容")

                record_model_success(cand.get("provider_id"), cand.get("model"))
                error_text = None
                break
            except Exception as exc:
                err_msg = str(exc).strip() or f"{type(exc).__name__}"
                attempt_ms = int((time.perf_counter() - attempt_started) * 1000)
                record_model_failure(
                    cand.get("provider_id"),
                    cand.get("model"),
                    cooldown_sec=cooldown_sec,
                )
                if not emitted_any_output and not is_last:
                    # Failed before any visible output -> seamlessly fail over to next candidate
                    record_llm_usage(
                        feature="chat",
                        provider_id=cand.get("provider_id"),
                        provider_name=cand.get("provider_name"),
                        vendor=cand.get("vendor"),
                        model=cand.get("model"),
                        status="error",
                        latency_ms=attempt_ms,
                        conversation_id=conv_id,
                        source_title=conv_title,
                        request_text=user_prompt_preview,
                        error_message=err_msg,
                        base_url=cand.get("base_url"),
                        extra=cand.get("extra"),
                    )
                    nxt = chat_candidates[idx + 1]
                    failover_from = primary_label
                    logger.warning(
                        "Chat pre-stream failover: %s/%s failed (%s), switching to %s/%s",
                        cand.get("provider_name"),
                        cand.get("model"),
                        err_msg[:120],
                        nxt.get("provider_name"),
                        nxt.get("model"),
                    )
                    yield _sse_event(
                        "meta",
                        {
                            "conversation_id": conv_id,
                            "conversation_title": conv_title,
                            "user_message": user_msg_dict,
                            "assistant_message_id": assistant_id,
                            "provider_id": nxt.get("provider_id"),
                            "provider_name": nxt.get("provider_name"),
                            "model": nxt.get("model"),
                            "failover_from": failover_from,
                            "failover_reason": err_msg[:120],
                            "auto_compacted": auto_compacted,
                            "estimated_context_tokens": estimated_context_tokens,
                            "context_summary": active_context_summary,
                        },
                    )
                    continue

                error_text = err_msg
                yield _sse_event("error", {"message": error_text})
                break
            finally:
                try:
                    await aiter.aclose()
                except Exception:
                    pass

        latency_ms = int((time.perf_counter() - started) * 1000)
        full_content = "".join(content_parts).strip()
        full_reasoning = "".join(reasoning_parts).strip() or None
        if full_content or full_reasoning:
            factory = get_session_factory()
            with factory() as save_db:
                saved_msg = ChatMessage(
                    id=assistant_id,
                    conversation_id=conv_id,
                    role="assistant",
                    content=full_content or "(已中断)",
                    reasoning_content=full_reasoning,
                    provider_id=active_cand.get("provider_id"),
                    provider_name=active_cand.get("provider_name"),
                    model=active_cand.get("model"),
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    latency_ms=latency_ms,
                    created_at=utc_now_iso(),
                )
                save_db.add(saved_msg)
                c = save_db.get(ChatConversation, conv_id)
                if c:
                    c.updated_at = utc_now_iso()
                save_db.commit()
                saved_payload = _msg_to_response(saved_msg).model_dump()
            record_llm_usage(
                feature="chat",
                provider_id=active_cand.get("provider_id"),
                provider_name=active_cand.get("provider_name"),
                vendor=active_cand.get("vendor"),
                model=active_cand.get("model"),
                status="error" if error_text else "ok",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=latency_ms,
                conversation_id=conv_id,
                source_title=conv_title,
                request_text=user_prompt_preview,
                response_text=full_content or full_reasoning,
                error_message=error_text,
                base_url=active_cand.get("base_url"),
                extra=active_cand.get("extra"),
            )
            await event_hub.broadcast("chat.updated", {"action": "message", "id": conv_id})
            await event_hub.broadcast("llm.updated", {"action": "usage", "feature": "chat"})
            if error_text is None:
                yield _sse_event(
                    "done",
                    {
                        "message": saved_payload,
                        "failover_from": failover_from,
                        "auto_compacted": auto_compacted,
                    },
                )
        elif error_text is not None:
            record_llm_usage(
                feature="chat",
                provider_id=active_cand.get("provider_id"),
                provider_name=active_cand.get("provider_name"),
                vendor=active_cand.get("vendor"),
                model=active_cand.get("model"),
                status="error",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                latency_ms=latency_ms,
                conversation_id=conv_id,
                source_title=conv_title,
                request_text=user_prompt_preview,
                error_message=error_text,
                base_url=active_cand.get("base_url"),
                extra=active_cand.get("extra"),
            )
            await event_hub.broadcast("llm.updated", {"action": "usage", "feature": "chat"})
        elif error_text is None:
            yield _sse_event("error", {"message": "模型返回了空内容，请检查模型名称或配额。"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/conversations/{conv_id}/export-note")
async def export_conversation_to_obsidian(
    conv_id: str,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    conv = db.get(ChatConversation, conv_id)
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    msgs = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.conversation_id == conv_id)
        .order_by(ChatMessage.id.asc())
    ).all()

    sections: list[str] = [f"# {conv.title}", ""]
    if conv.system_prompt:
        sections.append(f"> System Prompt: {conv.system_prompt}")
        sections.append("")

    for m in msgs:
        speaker = (
            "User"
            if m.role == "user"
            else f"Assistant ({m.provider_name or ''} / {m.model or ''})"
        )
        sections.append(f"## {speaker}")
        if m.reasoning_content:
            sections.append(
                "<details><summary>Reasoning</summary>\n\n"
                + m.reasoning_content
                + "\n\n</details>"
            )
        sections.append(m.content)
        sections.append("")

    try:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Chat",
            filename=f"{conv.created_at[:10]}-{conv.title[:30]}.md",
            doc_type="chat",
            title=conv.title,
            tags=["chat", "ai"],
            body="\n".join(sections),
            related_ids=[conv.id],
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await event_hub.broadcast("obsidian.changed", {"action": "created", "doc_id": doc.id})
    return {"doc_id": doc.id, "rel_path": doc.rel_path}
