"""Daily Cockpit engine: Morning Brief aggregation & 3-minute Evening Review -> Obsidian Daily/."""

from __future__ import annotations

import json
from collections import Counter
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.ids import utc_now_iso
from app.core.llm_client import backfill_chat_usage_if_empty, resolve_default_llm_config
from app.core.obsidian_sync import obsidian_sync
from app.core.study_engine import parse_subjects
from app.db.models import (
    AgentSession,
    BizContact,
    BizProject,
    ChatConversation,
    ChatMessage,
    DailyBrief,
    InboxItem,
    InvestAsset,
    InvestEvent,
    InvestPlan,
    LlmUsageLog,
    Reminder,
    SoftwareCatalog,
    StudyMaterial,
    StudyMistake,
    StudyProfile,
    StudyQuiz,
    SystemSetting,
    Todo,
)
from app.schemas import EveningReviewRequest


def today_date_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def generate_morning_brief(db: Session, target_date: str | None = None) -> DailyBrief:
    """Aggregate today's P0/P1/due todos, CRM follow-ups, invest catalysts, and active projects."""
    date_str = target_date or today_date_str()
    now = utc_now_iso()

    # 1. Todos (open P0/P1 or due today/overdue)
    open_todos = list(
        db.scalars(
            select(Todo)
            .where(Todo.status.in_(["todo", "in_progress"]))
            .order_by(Todo.priority.asc(), Todo.created_at.desc())
        ).all()
    )
    focus_todos = [
        {
            "id": t.id,
            "title": t.title,
            "priority": t.priority,
            "status": t.status,
            "due_at": t.due_at,
        }
        for t in open_todos
        if t.priority <= 1 or (t.due_at and t.due_at[:10] <= date_str)
    ][:12]

    # 2. CRM contact follow-ups due today or overdue
    contacts = list(
        db.scalars(select(BizContact).where(BizContact.next_followup_at.is_not(None))).all()
    )
    due_followups = [
        {
            "id": c.id,
            "name": c.name,
            "role_or_company": c.role_or_company,
            "next_followup_at": c.next_followup_at,
            "notes_summary": c.notes_summary,
        }
        for c in contacts
        if c.next_followup_at and c.next_followup_at[:10] <= date_str
    ]

    # 3. Investing: holdings + due trade plan reviews + high-relevance events
    assets = list(db.scalars(select(InvestAsset).order_by(InvestAsset.sort_order.asc())).all())
    asset_map = {a.id: a for a in assets}

    plans = list(
        db.scalars(select(InvestPlan).where(InvestPlan.status.in_(["planned", "executed"]))).all()
    )
    due_plans = [
        {
            "id": p.id,
            "asset_symbol": asset_map[p.asset_id].symbol if p.asset_id in asset_map else "",
            "asset_name": asset_map[p.asset_id].name if p.asset_id in asset_map else "",
            "direction": p.direction,
            "entry_logic": p.entry_logic,
            "review_due_at": p.review_due_at,
        }
        for p in plans
        if p.review_due_at and p.review_due_at[:10] <= date_str
    ]

    recent_events = list(
        db.scalars(
            select(InvestEvent)
            .order_by(InvestEvent.relevance_score.desc(), InvestEvent.published_at.desc())
            .limit(8)
        ).all()
    )
    catalysts = [
        {
            "id": e.id,
            "source": e.source,
            "title": e.title,
            "sentiment": e.sentiment,
            "relevance_score": e.relevance_score,
            "ai_impact_analysis": e.ai_impact_analysis,
            "published_at": e.published_at,
            "created_at": e.created_at,
        }
        for e in recent_events
    ]

    # 4. Active / validating business projects
    projects = list(
        db.scalars(
            select(BizProject)
            .where(BizProject.stage.in_(["validating", "active"]))
            .order_by(BizProject.updated_at.desc())
        ).all()
    )
    active_projects = [
        {
            "id": p.id,
            "title": p.title,
            "stage": p.stage,
            "next_action": p.next_action,
            "estimated_cost": p.estimated_cost,
            "actual_revenue": p.actual_revenue,
        }
        for p in projects
    ]

    pending_inbox_count = len(
        db.scalars(select(InboxItem.id).where(InboxItem.status == "pending")).all()
    )

    # 5. Phase 3: Recent agent sessions & pending approvals + active software count
    agent_sessions = list(
        db.scalars(select(AgentSession).order_by(AgentSession.updated_at.desc()).limit(6)).all()
    )
    agents_summary = [
        {
            "id": a.id,
            "provider": a.provider,
            "title": a.title,
            "status": a.status,
            "updated_at": a.updated_at,
        }
        for a in agent_sessions
    ]
    waiting_approvals = sum(1 for a in agent_sessions if a.status == "waiting_approval")
    running_agents = sum(1 for a in agent_sessions if a.status == "running")
    software_count = len(
        db.scalars(select(SoftwareCatalog.id).where(SoftwareCatalog.status == "active")).all()
    )

    # 6. Phase 4: AI Chat, Default LLM & Quota/Usage telemetry
    backfill_chat_usage_if_empty(db)
    active_llm = resolve_default_llm_config(db)
    now_utc = datetime.now(UTC)
    today_utc_prefix = now_utc.strftime("%Y-%m-%d")
    month_utc_prefix = now_utc.strftime("%Y-%m")
    usage_rows = list(
        db.scalars(
            select(LlmUsageLog).where(LlmUsageLog.created_at >= f"{month_utc_prefix}-01")
        ).all()
    )
    today_usage = [r for r in usage_rows if (r.created_at or "").startswith(today_utc_prefix)]
    ai_today_calls = len(today_usage)
    ai_today_tokens = sum(int(r.total_tokens or 0) for r in today_usage)
    ai_month_tokens = sum(int(r.total_tokens or 0) for r in usage_rows)
    ai_month_cost_usd = round(
        sum(float(r.estimated_cost_usd or 0.0) for r in usage_rows), 6
    )

    quota_cfg: dict[str, Any] = {
        "monthly_token_limit": 0,
        "monthly_budget_usd": 0.0,
        "daily_call_limit": 0,
        "alert_threshold_pct": 80,
        "usd_to_cny_rate": 7.25,
    }
    q_row = db.get(SystemSetting, "llm_quota")
    if q_row:
        try:
            parsed_q = json.loads(q_row.value)
            if isinstance(parsed_q, dict):
                quota_cfg.update(parsed_q)
        except json.JSONDecodeError:
            pass

    tok_limit = int(quota_cfg.get("monthly_token_limit") or 0)
    usd_limit = float(quota_cfg.get("monthly_budget_usd") or 0.0)
    daily_limit = int(quota_cfg.get("daily_call_limit") or 0)
    threshold = int(quota_cfg.get("alert_threshold_pct") or 80)
    tok_pct = round(ai_month_tokens / tok_limit * 100.0, 1) if tok_limit > 0 else None
    usd_pct = round(ai_month_cost_usd / usd_limit * 100.0, 1) if usd_limit > 0 else None
    day_pct = round(ai_today_calls / daily_limit * 100.0, 1) if daily_limit > 0 else None
    quota_alert = any(p is not None and p >= threshold for p in (tok_pct, usd_pct, day_pct))

    recent_convs_rows = list(
        db.scalars(
            select(ChatConversation)
            .order_by(ChatConversation.pinned.desc(), ChatConversation.updated_at.desc())
            .limit(3)
        ).all()
    )
    recent_conversations = []
    for c in recent_convs_rows:
        m_cnt = (
            db.scalar(
                select(func.count())
                .select_from(ChatMessage)
                .where(ChatMessage.conversation_id == c.id)
            )
            or 0
        )
        recent_conversations.append(
            {
                "id": c.id,
                "title": c.title,
                "model": c.model,
                "message_count": int(m_cnt),
                "updated_at": c.updated_at,
            }
        )

    ai_summary: dict[str, Any] = {
        "configured": active_llm is not None,
        "provider_name": active_llm.get("provider_name") if active_llm else None,
        "model": active_llm.get("model") if active_llm else None,
        "today_calls": ai_today_calls,
        "today_tokens": ai_today_tokens,
        "month_tokens": ai_month_tokens,
        "month_cost_usd": ai_month_cost_usd,
        "monthly_token_limit": tok_limit,
        "monthly_budget_usd": usd_limit,
        "daily_call_limit": daily_limit,
        "token_used_pct": tok_pct,
        "budget_used_pct": usd_pct,
        "daily_calls_used_pct": day_pct,
        "alert_triggered": quota_alert,
        "usd_to_cny_rate": float(quota_cfg.get("usd_to_cny_rate") or 7.25),
        "recent_conversations": recent_conversations,
    }

    # 7. Phase 5: Lightweight K12 Study Companion snapshot
    study_profile = db.scalar(
        select(StudyProfile).order_by(
            StudyProfile.is_active.desc(), StudyProfile.created_at.asc()
        )
    )
    study_summary: dict[str, Any] | None = None
    study_unmastered = 0
    study_due = 0
    if study_profile:
        mat_count = (
            db.scalar(
                select(func.count())
                .select_from(StudyMaterial)
                .where(StudyMaterial.profile_id == study_profile.id)
            )
            or 0
        )
        active_mistakes = list(
            db.scalars(
                select(StudyMistake)
                .where(
                    StudyMistake.profile_id == study_profile.id,
                    StudyMistake.mastery_status != "mastered",
                )
                .order_by(StudyMistake.next_review_at.asc(), StudyMistake.created_at.desc())
            ).all()
        )
        study_unmastered = len(active_mistakes)
        due_list = [
            m for m in active_mistakes if m.next_review_at and m.next_review_at <= now
        ]
        study_due = len(due_list)
        kp_counts = Counter((m.subject, m.knowledge_point) for m in active_mistakes)
        recent_quizzes_rows = list(
            db.scalars(
                select(StudyQuiz)
                .where(StudyQuiz.profile_id == study_profile.id)
                .order_by(StudyQuiz.id.desc())
                .limit(3)
            ).all()
        )
        study_summary = {
            "profile_id": study_profile.id,
            "profile_name": study_profile.name,
            "grade": study_profile.grade,
            "subjects": parse_subjects(study_profile.subjects_json),
            "materials_count": int(mat_count),
            "unmastered_mistakes": study_unmastered,
            "due_review_mistakes": study_due,
            "weak_points": [
                {"subject": subj, "knowledge_point": kp, "count": cnt}
                for (subj, kp), cnt in kp_counts.most_common(4)
            ],
            "due_mistakes": [
                {
                    "id": m.id,
                    "subject": m.subject,
                    "knowledge_point": m.knowledge_point,
                    "question_text": m.question_text[:90],
                    "next_review_at": m.next_review_at,
                }
                for m in (due_list or active_mistakes)[:4]
            ],
            "recent_quizzes": [
                {
                    "id": q.id,
                    "subject": q.subject,
                    "title": q.title,
                    "status": q.status,
                    "correct_count": q.correct_count,
                    "total_count": q.total_count,
                    "created_at": q.created_at,
                }
                for q in recent_quizzes_rows
            ],
        }

    # 8. Active reminders snapshot
    active_reminders_count = int(
        db.scalar(
            select(func.count()).select_from(Reminder).where(Reminder.status == "active")
        )
        or 0
    )

    brief_payload: dict[str, Any] = {
        "generated_at": now,
        "date": date_str,
        "stats": {
            "open_todos": len(open_todos),
            "focus_todos": len(focus_todos),
            "pending_inbox": pending_inbox_count,
            "due_followups": len(due_followups),
            "tracked_assets": len(assets),
            "active_projects": len(active_projects),
            "running_agents": running_agents,
            "waiting_approvals": waiting_approvals,
            "active_software": software_count,
            "active_reminders": active_reminders_count,
            "ai_today_calls": ai_today_calls,
            "ai_month_tokens": ai_month_tokens,
            "ai_quota_alert": quota_alert,
            "study_unmastered_mistakes": study_unmastered,
            "study_due_mistakes": study_due,
        },
        "focus_todos": focus_todos,
        "due_followups": due_followups,
        "due_invest_plans": due_plans,
        "invest_catalysts": catalysts,
        "active_projects": active_projects,
        "agent_sessions": agents_summary,
        "ai_summary": ai_summary,
        "study_summary": study_summary,
    }

    encoded = json.dumps(brief_payload, ensure_ascii=False)
    row = db.get(DailyBrief, date_str)
    if row:
        row.morning_brief_json = encoded
        row.updated_at = now
    else:
        row = DailyBrief(
            date=date_str,
            morning_brief_json=encoded,
            created_at=now,
            updated_at=now,
        )
        db.add(row)

    db.commit()
    db.refresh(row)
    return row


def submit_evening_review(db: Session, payload: EveningReviewRequest) -> DailyBrief:
    """Compile 3-minute evening review + today's auto-summary and write to Obsidian Daily/."""
    date_str = payload.date or today_date_str()
    now = utc_now_iso()

    # Ensure morning brief row exists
    row = db.get(DailyBrief, date_str)
    if row is None:
        row = generate_morning_brief(db, target_date=date_str)

    # Auto-collect today's completed todos & new inbox items
    done_today = list(
        db.scalars(
            select(Todo).where(
                Todo.status == "done",
                Todo.completed_at.is_not(None),
            )
        ).all()
    )
    done_today = [t for t in done_today if t.completed_at and t.completed_at.startswith(date_str)]

    recent_plans = list(
        db.scalars(select(InvestPlan).order_by(InvestPlan.updated_at.desc()).limit(5)).all()
    )
    active_projects = list(
        db.scalars(select(BizProject).where(BizProject.stage.in_(["validating", "active"]))).all()
    )

    done_md = (
        "\n".join(f"- [x] {t.title}" for t in done_today)
        if done_today
        else "- （今日暂无标记完成的 Todo）"
    )
    proj_md = (
        "\n".join(
            f"- **{p.title}** (`{p.stage}`): {p.next_action or '无下一步记录'}"
            for p in active_projects
        )
        if active_projects
        else "- （暂无活跃商业项目）"
    )
    plan_md = (
        "\n".join(f"- [{p.direction.upper()}] {p.entry_logic} (`{p.status}`)" for p in recent_plans)
        if recent_plans
        else "- （暂无交易计划记录）"
    )

    today_quizzes = [
        q
        for q in db.scalars(select(StudyQuiz).order_by(StudyQuiz.id.desc()).limit(10)).all()
        if q.created_at and q.created_at.startswith(date_str)
    ]
    today_ai_logs = [
        r
        for r in db.scalars(select(LlmUsageLog).order_by(LlmUsageLog.id.desc()).limit(200)).all()
        if r.created_at and r.created_at.startswith(date_str)
    ]
    study_ai_lines: list[str] = []
    if today_quizzes:
        q_summary = "、".join(
            (
                f"{q.subject}({q.correct_count}/{q.total_count}对)"
                if q.status == "completed"
                else q.title
            )
            for q in today_quizzes
        )
        study_ai_lines.append(f"- K12 伴学今日练习：{q_summary}")
    if today_ai_logs:
        tok_sum = sum(int(r.total_tokens or 0) for r in today_ai_logs)
        study_ai_lines.append(f"- 今日 AI 调用：{len(today_ai_logs)} 次（累计 {tok_sum} tokens）")
    study_ai_block = (
        "\n### K12 伴学与 AI 消耗快照\n" + "\n".join(study_ai_lines) + "\n"
        if study_ai_lines
        else ""
    )

    review_md = (
        f"## 晚间 3 分钟复盘（{date_str}）\n\n"
        f"### 1. 今日最大进展\n{payload.biggest_win.strip()}\n\n"
        f"### 2. 关键教训 / 阻塞点\n"
        f"{payload.key_lesson_or_blocker.strip() or '无'}\n\n"
        f"### 3. 明日最核心 1 件事\n{payload.tomorrow_top_priority.strip()}\n\n"
        + (
            f"### 补充随笔\n{payload.extra_notes.strip()}\n\n"
            if payload.extra_notes.strip()
            else ""
        )
        + f"### 自动汇总：今日完成 Todo ({len(done_today)})\n{done_md}\n\n"
        f"### 商业项目推进\n{proj_md}\n\n"
        f"### 交易计划快照\n{plan_md}\n"
        + study_ai_block
    )

    row.evening_review_md = review_md
    row.updated_at = now

    if payload.write_to_obsidian and obsidian_sync.vault_root:
        doc = obsidian_sync.create_or_append_structured_note(
            db,
            subdir="Daily",
            filename=f"{date_str}.md",
            doc_type="daily",
            title=f"Daily Note {date_str}",
            body=review_md,
            tags=["daily", "review"],
            append_if_exists=True,
        )
        row.obsidian_note_id = doc.id

    db.commit()
    db.refresh(row)
    return row
