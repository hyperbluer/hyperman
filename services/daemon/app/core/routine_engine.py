"""Personal Routines / Scheduled AI Automations engine (v0.3.0 P0-1)."""

from __future__ import annotations

import json
import logging
import os
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config as cfg_module
from app.api.ws import event_hub
from app.core.agent_runner import run_headless_personal_agent
from app.core.agent_tools import TOOL_BY_NAME
from app.core.brief_engine import generate_morning_brief, today_date_str
from app.core.ids import new_ulid, utc_now_iso
from app.core.llm_client import complete_default_llm_json
from app.core.notifier import dispatch_notification, load_push_preferences
from app.core.obsidian_sync import obsidian_sync
from app.db.database import get_session_factory
from app.db.models import AgentRoutine, AgentRoutineRun, DailyBrief, SystemSetting

logger = logging.getLogger("hyperman.routines")

VALID_ROUTINE_CHANNELS = ("desktop", "wechat", "bark", "obsidian", "brief")
BUILTIN_MORNING_BRIEF_ID = "rtn_builtin_morning_brief"
_BUILTIN_ROUTINES_SEEDED_KEY = "builtin_routines_seeded_v1"
_ACTIVE_ROUTINE_IDS: set[str] = set()

BUILTIN_ROUTINE_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "morning_digest",
        "name": "早间私人简报",
        "description": "每个工作日早上汇总高优待办、到期提醒、收件箱待处理项与重点投研快讯",
        "prompt": (
            "请帮我整理今天的早间私人简报：\n"
            "1. 列出今日到期及 P0/P1 高优待办与活跃提醒；\n"
            "2. 检查收件箱里尚未处理的条目并给出处理建议；\n"
            "3. 如有自选/持仓投研快讯或商业人脉到期跟进，一并精简汇报。\n"
            "请用清晰的分点 Markdown 输出，控制在 500 字以内，便于手机快速浏览。"
        ),
        "cron_expr": "30 8 * * 1-5",
        "channels": ["desktop", "wechat"],
        "obsidian_subdir": "Routines",
        "allow_write_tools": False,
        "allowed_write_tools": [],
    },
    {
        "id": "market_close_review",
        "name": "盘后投研复盘",
        "description": "每个交易日收盘后结合自选持仓与联网最新动态生成盘后复盘摘要",
        "prompt": (
            "请为我生成今日盘后投研复盘：\n"
            "1. 先查询我的投资持仓与观察池标的及今日投研快讯；\n"
            "2. 针对重点持仓或关注赛道联网搜索当日核心催化新闻（带来源编号）；\n"
            "3. 检查是否有到期复盘的交易计划，给出理性、克制的风险与关注点提示。"
        ),
        "cron_expr": "30 15 * * 1-5",
        "channels": ["desktop", "obsidian"],
        "obsidian_subdir": "Routines/Investing",
        "allow_write_tools": False,
        "allowed_write_tools": [],
    },
    {
        "id": "weekly_retro",
        "name": "每周总结与下周计划",
        "description": "每周日晚回顾本周已完成/未完成待办、情景记忆与商业项目推进",
        "prompt": (
            "请帮我做本周复盘与下周规划：\n"
            "1. 回顾近期情景记忆与本周待办推进情况；\n"
            "2. 盘点活跃商业项目与成本账本近期支出；\n"
            "3. 提炼 3 条下周最关键的聚焦动作与风险提醒，输出为结构化 Markdown。"
        ),
        "cron_expr": "0 20 * * 0",
        "channels": ["desktop", "obsidian", "brief"],
        "obsidian_subdir": "Routines/Weekly",
        "allow_write_tools": False,
        "allowed_write_tools": [],
    },
    {
        "id": "overdue_and_study_check",
        "name": "晚间待办与 K12 错题巡检",
        "description": "每晚检查未完成的高优任务与孩子待复习的 K12 错题",
        "prompt": (
            "请做一次晚间巡检：\n"
            "1. 检查尚未完成的 P0/P1 待办与今日到期提醒；\n"
            "2. 查询 K12 错题本中待复习或未掌握的重点薄弱题型；\n"
            "3. 给出简洁的晚间收尾清单（200-350 字）。"
        ),
        "cron_expr": "0 20 * * 1-5",
        "channels": ["desktop", "wechat"],
        "obsidian_subdir": "Routines",
        "allow_write_tools": False,
        "allowed_write_tools": [],
    },
]


def detect_local_timezone() -> str:
    """Detect local IANA timezone name (stdlib only, works on macOS/Linux/Windows)."""
    env_tz = (os.environ.get("TZ") or "").strip()
    if env_tz:
        try:
            ZoneInfo(env_tz)
            return env_tz
        except ZoneInfoNotFoundError:
            pass

    localtime_path = Path("/etc/localtime")
    if localtime_path.is_symlink():
        try:
            resolved = str(localtime_path.resolve())
            if "zoneinfo/" in resolved:
                candidate = resolved.split("zoneinfo/", 1)[1]
                ZoneInfo(candidate)
                return candidate
        except Exception:
            pass

    tzinfo = datetime.now().astimezone().tzinfo
    tz_key = getattr(tzinfo, "key", None)
    if isinstance(tz_key, str):
        try:
            ZoneInfo(tz_key)
            return tz_key
        except ZoneInfoNotFoundError:
            pass

    # Fallback by current UTC offset for common zones
    offset = datetime.now().astimezone().utcoffset()
    if offset == timedelta(hours=8):
        return "Asia/Shanghai"
    return "UTC"


def resolve_zoneinfo(tz_name: str | None) -> tuple[str, ZoneInfo]:
    candidate = (tz_name or "").strip() or detect_local_timezone()
    try:
        return candidate, ZoneInfo(candidate)
    except ZoneInfoNotFoundError:
        fallback = detect_local_timezone()
        try:
            return fallback, ZoneInfo(fallback)
        except ZoneInfoNotFoundError:
            return "UTC", ZoneInfo("UTC")


def validate_cron_and_next_run(cron_expr: str, tz_name: str | None = None) -> tuple[str, str]:
    """Validate 5-field cron expression and return (resolved_tz, next_run_iso)."""
    cleaned = " ".join((cron_expr or "").strip().split())
    parts = cleaned.split(" ")
    if len(parts) != 5:
        raise ValueError("Cron 表达式必须为标准 5 段格式（分 时 日 月 周），例如 '30 8 * * 1-5'")
    resolved_tz, tz_obj = resolve_zoneinfo(tz_name)
    try:
        trigger = CronTrigger.from_crontab(cleaned, timezone=tz_obj)
    except Exception as exc:
        raise ValueError(f"无效的 Cron 表达式 '{cleaned}': {exc}") from exc
    now_local = datetime.now(tz_obj)
    next_fire = trigger.get_next_fire_time(None, now_local + timedelta(seconds=1))
    next_iso = (
        next_fire.astimezone(UTC).isoformat(timespec="seconds")
        if next_fire is not None
        else utc_now_iso()
    )
    return resolved_tz, next_iso


def sanitize_channels(channels: list[str] | None) -> list[str]:
    if not channels:
        return ["desktop"]
    cleaned = [
        str(c).strip().lower()
        for c in channels
        if str(c).strip().lower() in VALID_ROUTINE_CHANNELS
    ]
    deduped = list(dict.fromkeys(cleaned))
    return deduped or ["desktop"]


def sanitize_write_whitelist(tools: list[str] | None) -> list[str]:
    if not tools:
        return []
    out: list[str] = []
    for raw in tools:
        name = str(raw or "").strip()
        if not name:
            continue
        spec = TOOL_BY_NAME.get(name)
        if (spec and spec.mode == "write") or name.startswith("mcp__"):
            if name not in out:
                out.append(name)
    return out


def sanitize_obsidian_subdir(subdir: str | None) -> str:
    raw = (subdir or "").strip().replace("\\", "/").strip("/")
    if not raw or ".." in raw.split("/"):
        return "Routines"
    return raw[:100]


def ensure_builtin_routines(db: Session) -> None:
    """Idempotently seed built-in routines once (e.g. zero-token Daily Morning Brief)."""
    if db.get(SystemSetting, _BUILTIN_ROUTINES_SEEDED_KEY) is not None:
        return

    existing = db.get(AgentRoutine, BUILTIN_MORNING_BRIEF_ID)
    now = utc_now_iso()
    if existing is None:
        # Respect user's legacy morning_brief push rule setting if previously disabled
        enabled_flag = 1
        try:
            prefs = load_push_preferences(db)
            if prefs.get("rules", {}).get("morning_brief") is False:
                enabled_flag = 0
        except Exception:
            pass

        tz_name = detect_local_timezone()
        cron_expr = "30 8 * * *"
        resolved_tz, next_iso = validate_cron_and_next_run(cron_expr, tz_name)
        db.add(
            AgentRoutine(
                id=BUILTIN_MORNING_BRIEF_ID,
                kind="system_morning_brief",
                name="每日早间晨报",
                description=(
                    "系统内置零 Token 定时任务：自动聚合今日重点待办、人脉跟进与高优投研催化，"
                    "可自由修改时间、启停或切换推送通道"
                ),
                prompt=(
                    "自动汇总今日重点待办、人脉跟进与高优投研催化并生成每日晨报"
                    "（系统内置，无需消耗大模型 Token）。"
                ),
                cron_expr=cron_expr,
                timezone=resolved_tz,
                enabled=enabled_flag,
                allow_write_tools=0,
                allowed_write_tools_json="[]",
                channels_json=json.dumps(["desktop", "wechat", "bark"], ensure_ascii=False),
                obsidian_subdir="Daily",
                max_steps=1,
                next_run_at=next_iso if enabled_flag else None,
                created_at=now,
                updated_at=now,
            )
        )

    db.add(
        SystemSetting(
            key=_BUILTIN_ROUTINES_SEEDED_KEY,
            value=json.dumps({"seeded_at": now}, ensure_ascii=False),
            updated_at=now,
        )
    )
    db.commit()


def _format_system_morning_brief_md(brief: DailyBrief) -> str:
    try:
        data = json.loads(brief.morning_brief_json) if brief.morning_brief_json else {}
        if not isinstance(data, dict):
            data = {}
    except json.JSONDecodeError:
        data = {}

    focus_todos = data.get("focus_todos") or []
    due_followups = data.get("due_followups") or []
    catalysts = data.get("invest_catalysts") or []
    stats = data.get("stats") or {}

    lines = [f"### Hyperman 每日晨报 ({brief.date})", ""]
    pending_inb = stats.get("pending_inbox", 0)
    active_rem = stats.get("active_reminders", 0)
    lines.append(
        f"- **今日重点待办**：{len(focus_todos)} 项"
        f"（待处理收件箱 {pending_inb} · 活跃提醒 {active_rem}）"
    )
    for item in focus_todos[:5]:
        if isinstance(item, dict) and item.get("title"):
            lines.append(f"  - [P{item.get('priority', 2)}] {item['title']}")

    if due_followups:
        lines.append(f"- **待跟进人脉**：{len(due_followups)} 位")
        for c in due_followups[:3]:
            if isinstance(c, dict) and c.get("name"):
                lines.append(f"  - {c['name']}")

    if catalysts:
        lines.append(f"- **高优投研催化**：{len(catalysts)} 条")
        for ev in catalysts[:3]:
            if isinstance(ev, dict) and ev.get("title"):
                lines.append(f"  - {ev['title']}")

    if not focus_todos and not due_followups and not catalysts:
        lines.append("今日暂无紧急待办、到期人脉或高优催化，祝工作顺利。")

    return "\n".join(lines)


def routine_to_dict(r: AgentRoutine) -> dict[str, Any]:
    try:
        channels = json.loads(r.channels_json) if r.channels_json else ["desktop"]
    except json.JSONDecodeError:
        channels = ["desktop"]
    try:
        allowed_writes = (
            json.loads(r.allowed_write_tools_json) if r.allowed_write_tools_json else []
        )
    except json.JSONDecodeError:
        allowed_writes = []
    return {
        "id": r.id,
        "kind": getattr(r, "kind", None) or "ai_agent",
        "name": r.name,
        "description": r.description,
        "prompt": r.prompt,
        "cron_expr": r.cron_expr,
        "timezone": r.timezone,
        "enabled": bool(r.enabled),
        "allow_write_tools": bool(r.allow_write_tools),
        "allowed_write_tools": allowed_writes,
        "channels": channels,
        "obsidian_subdir": r.obsidian_subdir,
        "provider_id": r.provider_id,
        "model": r.model,
        "max_steps": r.max_steps,
        "last_run_at": r.last_run_at,
        "last_status": r.last_status,
        "last_summary": r.last_summary,
        "next_run_at": r.next_run_at,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }


def routine_run_to_dict(run: AgentRoutineRun) -> dict[str, Any]:
    try:
        tool_calls = json.loads(run.tool_calls_json) if run.tool_calls_json else []
    except json.JSONDecodeError:
        tool_calls = []
    try:
        delivery_results = (
            json.loads(run.delivery_results_json) if run.delivery_results_json else {}
        )
    except json.JSONDecodeError:
        delivery_results = {}
    return {
        "id": run.id,
        "routine_id": run.routine_id,
        "trigger_source": run.trigger_source,
        "status": run.status,
        "output_text": run.output_text,
        "tool_calls": tool_calls,
        "delivery_results": delivery_results,
        "provider_name": run.provider_name,
        "model": run.model,
        "prompt_tokens": run.prompt_tokens,
        "completion_tokens": run.completion_tokens,
        "duration_ms": run.duration_ms,
        "error_message": run.error_message,
        "created_at": run.created_at,
    }


# --- Natural Language -> Structured Routine Parser (LLM + Deterministic Fallback) ---


def _heuristic_parse_routine(text: str) -> dict[str, Any]:
    raw = text.strip()
    tz = detect_local_timezone()

    # Extract time HH:MM or X点Y分 / X点半
    hour, minute = 8, 30
    hm_match = re.search(r"(\d{1,2})[:：](\d{2})", raw)
    cn_time = re.search(r"(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分?)?", raw)
    if hm_match:
        hour = max(0, min(int(hm_match.group(1)), 23))
        minute = max(0, min(int(hm_match.group(2)), 59))
    elif cn_time:
        hour = max(0, min(int(cn_time.group(1)), 23))
        if cn_time.group(2) == "半":
            minute = 30
        elif cn_time.group(3):
            minute = max(0, min(int(cn_time.group(3)), 59))
        else:
            minute = 0
        if any(k in raw for k in ("晚上", "晚间", "下午", "盘后")) and 1 <= hour <= 11:
            hour += 12
    elif any(k in raw for k in ("晚上", "晚间", "睡前")):
        hour, minute = 21, 0
    elif any(k in raw for k in ("盘后", "收盘")):
        hour, minute = 15, 30
    elif any(k in raw for k in ("中午", "午间")):
        hour, minute = 12, 30

    # Extract weekday / frequency
    dow = "*"
    if any(k in raw for k in ("工作日", "交易日", "周一到周五", "周一至周五")):
        dow = "1-5"
    elif "周末" in raw:
        dow = "6,0"
    elif any(k in raw for k in ("每周日", "周日", "星期日", "星期天")):
        dow = "0"
    elif any(k in raw for k in ("每周一", "周一", "星期一")):
        dow = "1"
    elif any(k in raw for k in ("每周二", "周二", "星期二")):
        dow = "2"
    elif any(k in raw for k in ("每周三", "周三", "星期三")):
        dow = "3"
    elif any(k in raw for k in ("每周四", "周四", "星期四")):
        dow = "4"
    elif any(k in raw for k in ("每周五", "周五", "星期五")):
        dow = "5"
    elif any(k in raw for k in ("每周六", "周六", "星期六")):
        dow = "6"

    cron_expr = f"{minute} {hour} * * {dow}"

    channels: list[str] = ["desktop"]
    if any(k in raw for k in ("微信", "wechat", "发我微信")):
        channels.append("wechat")
    if "bark" in raw.lower() or "手机强提醒" in raw:
        channels.append("bark")
    if any(k in raw.lower() for k in ("obsidian", "笔记", "存档", "归档")):
        channels.append("obsidian")
    if any(k in raw for k in ("今日快报", "今日驾驶舱", "晨报")):
        channels.append("brief")
    channels = sanitize_channels(channels)

    title = raw[:28].rstrip("，。,. ")
    if len(raw) > 28:
        title += "..."

    return {
        "name": title or "自定义定时任务",
        "description": f"由自然语言解析：{raw[:120]}",
        "prompt": raw,
        "cron_expr": cron_expr,
        "timezone": tz,
        "channels": channels,
        "obsidian_subdir": "Routines",
        "allow_write_tools": False,
        "allowed_write_tools": [],
        "parsed_by_llm": False,
    }


async def parse_natural_language_routine(db: Session, instruction: str) -> dict[str, Any]:
    """Parse a natural language schedule request into a structured Routine draft."""
    fallback = _heuristic_parse_routine(instruction)
    local_tz = detect_local_timezone()

    system_prompt = (
        "你是 Hyperman 定时自动化任务解析器。请把用户的自然语言定时任务需求转成严格 JSON：\n"
        "{\n"
        '  "name": "简短任务名称（<=24字）",\n'
        '  "description": "一句话说明",\n'
        '  "prompt": "给个人助理智能体定时执行时使用的清晰、完整指令",\n'
        '  "cron_expr": "标准5段 cron（分 时 日 月 周），使用用户本地时间",\n'
        '  "channels": ["desktop"|"wechat"|"bark"|"obsidian"|"brief" 中适用的列表],\n'
        '  "obsidian_subdir": "Routines 或子目录名"\n'
        "}\n"
        f"当前用户本地时区为 {local_tz}。只输出 JSON，不要多余解释。"
    )

    try:
        parsed = await complete_default_llm_json(
            db,
            feature="routine_parse",
            system_prompt=system_prompt,
            user_prompt=instruction.strip(),
            source_title="Parse Routine NL",
        )
    except Exception as exc:
        logger.debug("LLM routine parse fallback: %s", exc)
        parsed = None

    if not isinstance(parsed, dict):
        return fallback

    cron_candidate = str(parsed.get("cron_expr") or "").strip()
    try:
        resolved_tz, _ = validate_cron_and_next_run(cron_candidate, local_tz)
    except ValueError:
        cron_candidate = fallback["cron_expr"]
        resolved_tz = local_tz

    raw_channels = parsed.get("channels") if isinstance(parsed.get("channels"), list) else None
    return {
        "name": str(parsed.get("name") or fallback["name"]).strip()[:120],
        "description": str(parsed.get("description") or fallback["description"]).strip()[:300],
        "prompt": str(parsed.get("prompt") or instruction).strip(),
        "cron_expr": cron_candidate,
        "timezone": resolved_tz,
        "channels": sanitize_channels(raw_channels) if raw_channels else fallback["channels"],
        "obsidian_subdir": sanitize_obsidian_subdir(str(parsed.get("obsidian_subdir") or "")),
        "allow_write_tools": False,
        "allowed_write_tools": [],
        "parsed_by_llm": True,
    }


# --- Routine Execution & Multi-Channel Output Delivery ---


def _append_routine_digest_to_brief(
    db: Session,
    *,
    routine_name: str,
    routine_id: str,
    summary_text: str,
) -> tuple[bool, str]:
    date_str = today_date_str()
    brief = db.get(DailyBrief, date_str)
    if brief is None:
        brief = generate_morning_brief(db, target_date=date_str)

    try:
        payload = json.loads(brief.morning_brief_json) if brief.morning_brief_json else {}
        if not isinstance(payload, dict):
            payload = {}
    except json.JSONDecodeError:
        payload = {}

    digests = payload.get("routine_digests")
    if not isinstance(digests, list):
        digests = []
    digests = [
        d for d in digests if not (isinstance(d, dict) and d.get("routine_id") == routine_id)
    ]
    digests.insert(
        0,
        {
            "routine_id": routine_id,
            "routine_name": routine_name,
            "summary": summary_text[:1200],
            "updated_at": utc_now_iso(),
        },
    )
    payload["routine_digests"] = digests[:8]
    brief.morning_brief_json = json.dumps(payload, ensure_ascii=False)
    brief.updated_at = utc_now_iso()
    db.commit()
    return True, f"已同步到今日驾驶舱 ({date_str})"


async def execute_routine(
    routine_id: str,
    *,
    trigger_source: str = "schedule",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Run a single AgentRoutine with anti-reentry guard, logging, and channel delivery."""
    if routine_id in _ACTIVE_ROUTINE_IDS:
        return {"ok": False, "error": "该自动化任务正在运行中，已跳过重叠触发"}

    factory = get_session_factory()
    with factory() as db:
        routine = db.get(AgentRoutine, routine_id)
        if routine is None:
            return {"ok": False, "error": f"未找到自动化任务: {routine_id}"}
        snap = routine_to_dict(routine)

    _ACTIVE_ROUTINE_IDS.add(routine_id)
    try:
        if snap.get("kind") == "system_morning_brief":
            t0_ms = datetime.now(UTC)
            with factory() as db:
                brief = generate_morning_brief(db)
                output_md = _format_system_morning_brief_md(brief)
                brief_date = brief.date
            if not dry_run:
                await event_hub.broadcast("brief.updated", {"date": brief_date})
            elapsed_ms = max(1, int((datetime.now(UTC) - t0_ms).total_seconds() * 1000))
            from app.core.agent_runner import HeadlessAgentResult

            agent_res = HeadlessAgentResult(
                ok=True,
                output_text=output_md,
                tool_calls=[
                    {
                        "name": "generate_morning_brief",
                        "label": "本地聚合今日晨报",
                        "mode": "read",
                        "arguments": {"date": brief_date},
                        "status": "ok",
                        "duration_ms": elapsed_ms,
                    }
                ],
                provider_name="系统内置（零 Token）",
                model="local_brief_engine",
                prompt_tokens=0,
                completion_tokens=0,
                duration_ms=elapsed_ms,
            )
        else:
            system_preamble = (
                f"你是 Hyperman 定时自动化私人助理，正在执行定时任务「{snap['name']}」。\n"
                "请严格围绕用户预设指令调用必要工具获取真实数据后，输出结构清晰、简洁易读的最终报告。"
            )
            agent_res = await run_headless_personal_agent(
                snap["prompt"],
                system_preamble=system_preamble,
                feature="routine",
                source_title=f"Routine: {snap['name']}",
                provider_id=snap["provider_id"],
                model=snap["model"],
                allow_write_tools=snap["allow_write_tools"],
                allowed_write_tools=snap["allowed_write_tools"],
                dry_run=dry_run,
                max_steps=snap["max_steps"],
                include_mcp=True,
            )

        delivery_results: dict[str, Any] = {}
        channels: list[str] = list(snap["channels"] or ["desktop"])

        if dry_run:
            delivery_results["dry_run"] = {
                "ok": True,
                "detail": f"试跑模式未实际投递（预设通道：{', '.join(channels)}）",
            }
        elif agent_res.ok and agent_res.output_text:
            title = f"⚡ {snap['name']}"
            body_preview = agent_res.output_text.strip()
            notif_channels = [c for c in channels if c in {"desktop", "wechat", "bark"}]
            if notif_channels:
                notif_res = await dispatch_notification(
                    title=title,
                    body=body_preview[:1500],
                    severity="normal",
                    deep_link="/reminders",
                    category="routines",
                    channels_override=notif_channels,
                )
                for ch in notif_channels:
                    key = "macos" if ch == "desktop" else ch
                    delivery_results[ch] = notif_res.get(key) or {
                        "ok": not bool(notif_res.get("skipped")),
                        "detail": notif_res.get("reason") or "dispatched",
                    }

            if "obsidian" in channels:
                if cfg_module.settings.obsidian_vault_path:
                    try:
                        now_local = datetime.now().strftime("%Y-%m-%d_%H%M")
                        note_title = (
                            f"{snap['name']} ({datetime.now().strftime('%Y-%m-%d %H:%M')})"
                        )
                        with factory() as db:
                            doc = obsidian_sync.create_or_append_structured_note(
                                db,
                                subdir=snap["obsidian_subdir"],
                                filename=f"{now_local}-{snap['name']}",
                                doc_type="routine",
                                title=note_title,
                                body=agent_res.output_text,
                                tags=["routine", "automation"],
                                extra_frontmatter={"routine_id": routine_id},
                            )
                            doc_id = doc.id
                            doc_rel_path = doc.rel_path
                        delivery_results["obsidian"] = {
                            "ok": True,
                            "detail": doc_rel_path,
                            "doc_id": doc_id,
                        }
                        await event_hub.broadcast(
                            "obsidian.changed",
                            {"action": "routine_archived", "doc_id": doc_id},
                        )
                    except Exception as exc:
                        delivery_results["obsidian"] = {"ok": False, "detail": str(exc)[:200]}
                else:
                    delivery_results["obsidian"] = {
                        "ok": False,
                        "detail": "未配置 Obsidian 知识库目录",
                    }

            if "brief" in channels:
                try:
                    with factory() as db:
                        ok_b, detail_b = _append_routine_digest_to_brief(
                            db,
                            routine_name=snap["name"],
                            routine_id=routine_id,
                            summary_text=agent_res.output_text,
                        )
                    delivery_results["brief"] = {"ok": ok_b, "detail": detail_b}
                    await event_hub.broadcast("brief.updated", {"date": today_date_str()})
                except Exception as exc:
                    delivery_results["brief"] = {"ok": False, "detail": str(exc)[:200]}

        now_iso = utc_now_iso()
        run_status = "ok" if agent_res.ok else "error"
        summary_line = (
            agent_res.output_text.splitlines()[0][:200]
            if agent_res.output_text
            else (agent_res.error or "执行失败")[:200]
        )

        with factory() as db:
            run_row = AgentRoutineRun(
                id=new_ulid("rrn"),
                routine_id=routine_id,
                trigger_source="dry_run" if dry_run else trigger_source,
                status=run_status,
                output_text=agent_res.output_text,
                tool_calls_json=json.dumps(agent_res.tool_calls, ensure_ascii=False),
                delivery_results_json=json.dumps(delivery_results, ensure_ascii=False),
                provider_name=agent_res.provider_name,
                model=agent_res.model,
                prompt_tokens=agent_res.prompt_tokens,
                completion_tokens=agent_res.completion_tokens,
                duration_ms=agent_res.duration_ms,
                error_message=agent_res.error,
                created_at=now_iso,
            )
            db.add(run_row)

            routine_obj = db.get(AgentRoutine, routine_id)
            if routine_obj:
                if not dry_run:
                    routine_obj.last_run_at = now_iso
                    routine_obj.last_status = run_status
                    routine_obj.last_summary = summary_line
                try:
                    _, next_iso = validate_cron_and_next_run(
                        routine_obj.cron_expr, routine_obj.timezone
                    )
                    routine_obj.next_run_at = next_iso if routine_obj.enabled else None
                except ValueError:
                    pass
                routine_obj.updated_at = now_iso

            db.commit()
            db.refresh(run_row)
            run_dict = routine_run_to_dict(run_row)

        await event_hub.broadcast(
            "routines.updated",
            {"action": "executed", "routine_id": routine_id, "run_id": run_dict["id"]},
        )
        return {"ok": agent_res.ok, "run": run_dict}
    finally:
        _ACTIVE_ROUTINE_IDS.discard(routine_id)


def list_all_routines(db: Session) -> list[AgentRoutine]:
    return list(db.scalars(select(AgentRoutine).order_by(AgentRoutine.id.desc())).all())
