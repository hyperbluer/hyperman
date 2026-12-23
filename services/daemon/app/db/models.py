"""Phase 1 SQLAlchemy ORM models matching docs/02-data-model-and-obsidian.md."""

from __future__ import annotations

from sqlalchemy import (
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class InboxItem(Base):
    __tablename__ = "inbox_items"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    content_type: Mapped[str] = mapped_column(String(32), nullable=False)
    raw_content: Mapped[str] = mapped_column(Text, nullable=False)
    ai_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_suggested_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    ai_suggested_payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    converted_entity_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    converted_entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class Todo(Base):
    __tablename__ = "todos"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="todo")
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    due_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    rrule: Mapped[str | None] = mapped_column(String(255), nullable=True)
    tags: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    linked_domain: Mapped[str | None] = mapped_column(String(32), nullable=True)
    linked_entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    completed_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class Reminder(Base):
    __tablename__ = "reminders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    trigger_type: Mapped[str] = mapped_column(String(32), nullable=False, default="once")
    trigger_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cron_expr: Mapped[str | None] = mapped_column(String(128), nullable=True)
    condition_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    severity: Mapped[str] = mapped_column(String(32), nullable=False, default="normal")
    deep_link: Mapped[str | None] = mapped_column(String(255), nullable=True)
    linked_domain: Mapped[str | None] = mapped_column(String(32), nullable=True)
    linked_entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    last_fired_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class ObsidianDoc(Base):
    __tablename__ = "obsidian_docs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rel_path: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    doc_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    frontmatter_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    file_mtime: Mapped[float] = mapped_column(Float, nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class BackupLog(Base):
    __tablename__ = "backup_logs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    backup_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- Phase 2 Models (Investing + Business + Daily Brief) ---


class InvestAsset(Base):
    __tablename__ = "invest_assets"
    __table_args__ = (UniqueConstraint("market", "symbol", name="uq_invest_market_symbol"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    market: Mapped[str] = mapped_column(String(16), nullable=False, default="CN_A")
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    group_type: Mapped[str] = mapped_column(String(32), nullable=False, default="watchlist")
    sector_tags: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    core_thesis: Mapped[str | None] = mapped_column(Text, nullable=True)
    alert_rules_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class InvestEvent(Base):
    __tablename__ = "invest_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    published_at: Mapped[str] = mapped_column(String(64), nullable=False)
    matched_asset_ids: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    sentiment: Mapped[str | None] = mapped_column(String(16), nullable=True)
    relevance_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    ai_impact_analysis: Mapped[str | None] = mapped_column(Text, nullable=True)
    notified: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class InvestPlan(Base):
    __tablename__ = "invest_plans"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    asset_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("invest_assets.id", ondelete="CASCADE"), nullable=False
    )
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    entry_logic: Mapped[str] = mapped_column(Text, nullable=False)
    catalyst: Mapped[str | None] = mapped_column(Text, nullable=True)
    stop_loss_rule: Mapped[str | None] = mapped_column(Text, nullable=True)
    target_rule: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_due_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="planned")
    review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class BizProject(Base):
    __tablename__ = "biz_projects"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    stage: Mapped[str] = mapped_column(String(32), nullable=False, default="idea")
    pain_point: Mapped[str | None] = mapped_column(Text, nullable=True)
    monetization_model: Mapped[str | None] = mapped_column(Text, nullable=True)
    estimated_cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    actual_revenue: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    local_repo_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    next_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class BizContact(Base):
    __tablename__ = "biz_contacts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    role_or_company: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contact_channel: Mapped[str | None] = mapped_column(String(255), nullable=True)
    linked_project_ids: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    last_contact_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    next_followup_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class DailyBrief(Base):
    __tablename__ = "daily_briefs"

    date: Mapped[str] = mapped_column(String(16), primary_key=True)
    morning_brief_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    evening_review_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- Phase 3 Models (Dev Agent Hub + Software Catalog + Cost Ledger) ---


class AgentSession(Base):
    __tablename__ = "agent_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    workspace_path: Mapped[str] = mapped_column(Text, nullable=False)
    git_branch: Mapped[str | None] = mapped_column(String(128), nullable=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="idle")
    external_session_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    pending_approval_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    linked_project_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class AgentAuditLog(Base):
    __tablename__ = "agent_audit_logs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agent_sessions.id", ondelete="CASCADE"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    detail_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class SoftwareCatalog(Base):
    __tablename__ = "software_catalog"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    slug: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    platforms: Mapped[str] = mapped_column(Text, nullable=False, default='["mac"]')
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    official_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Strictly desensitized account & subscription metadata (never plaintext secrets)
    account_identifier: Mapped[str | None] = mapped_column(String(255), nullable=True)
    auth_method: Mapped[str | None] = mapped_column(String(32), nullable=True)
    vault_uri: Mapped[str | None] = mapped_column(Text, nullable=True)
    billing_cycle: Mapped[str] = mapped_column(String(32), nullable=False, default="free")
    price_amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    price_currency: Mapped[str] = mapped_column(String(16), nullable=False, default="CNY")
    next_renewal_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class CostLedger(Base):
    __tablename__ = "cost_ledger"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    direction: Mapped[str] = mapped_column(String(8), nullable=False, default="out")
    currency: Mapped[str] = mapped_column(String(16), nullable=False, default="CNY")
    occurred_at: Mapped[str] = mapped_column(String(64), nullable=False)
    linked_entity_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    linked_entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- Phase 4 Models (Multi-Provider LLM Config + Standalone AI Chat) ---


class LlmProvider(Base):
    """LLM API provider config (API keys stored in ~/.hyperman/llm_secrets.json)."""

    __tablename__ = "llm_providers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    vendor: Mapped[str] = mapped_column(String(32), nullable=False)
    protocol: Mapped[str] = mapped_column(String(32), nullable=False, default="openai_compatible")
    base_url: Mapped[str] = mapped_column(Text, nullable=False)
    models_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    default_model: Mapped[str] = mapped_column(String(128), nullable=False)
    is_enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_default: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extra_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class ChatConversation(Base):
    __tablename__ = "chat_conversations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False, default="新对话")
    provider_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    system_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    temperature: Mapped[float] = mapped_column(Float, nullable=False, default=0.7)
    pinned: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    agent_enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    auto_approve_writes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    context_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_until_msg_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    reasoning_content: Mapped[str | None] = mapped_column(Text, nullable=True)
    tool_calls_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    provider_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    provider_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class LlmUsageLog(Base):
    """Unified usage & call history across AI Chat and all internal integrated AI features."""

    __tablename__ = "llm_usage_logs"
    __table_args__ = (
        Index("ix_llm_usage_logs_created_at", "created_at"),
        Index("ix_llm_usage_logs_feature", "feature"),
        Index("ix_llm_usage_logs_provider_id", "provider_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    feature: Mapped[str] = mapped_column(String(32), nullable=False)
    provider_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    provider_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    vendor: Mapped[str | None] = mapped_column(String(32), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ok")
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_estimated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    conversation_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    request_preview: Mapped[str | None] = mapped_column(Text, nullable=True)
    response_preview: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- Phase 5 Models (Lightweight K12 Study Companion) ---


class StudyProfile(Base):
    """Child learning profile (grade, subjects, local school material folder)."""

    __tablename__ = "study_profiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False, default="小朋友")
    stage: Mapped[str] = mapped_column(String(32), nullable=False, default="primary")
    grade: Mapped[str] = mapped_column(String(64), nullable=False, default="小学五年级")
    subjects_json: Mapped[str] = mapped_column(
        Text, nullable=False, default='["语文", "数学", "英语"]'
    )
    materials_dir: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class StudyMaterial(Base):
    """Indexed local PDF/Word/Markdown/text worksheet sent by school/teachers."""

    __tablename__ = "study_materials"
    __table_args__ = (
        Index("ix_study_materials_subject", "subject"),
        Index("ix_study_materials_rel_path", "rel_path"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    profile_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    subject: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    rel_path: Mapped[str] = mapped_column(Text, nullable=False)
    file_ext: Mapped[str] = mapped_column(String(16), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    extracted_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    page_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    topics_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    parse_status: Mapped[str] = mapped_column(String(32), nullable=False, default="ok")
    parse_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class StudyQuiz(Base):
    """Targeted practice paper grounded in local materials + optional mistakes."""

    __tablename__ = "study_quizzes"
    __table_args__ = (Index("ix_study_quizzes_profile_subject", "profile_id", "subject"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    profile_id: Mapped[str] = mapped_column(String(64), nullable=False)
    subject: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(32), nullable=False, default="standard")
    used_mistakes: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    source_material_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    source_titles_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    questions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    total_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    correct_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    wrong_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft")
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class StudyMistake(Base):
    """Lightweight K12 mistake notebook with spaced review reminders."""

    __tablename__ = "study_mistakes"
    __table_args__ = (Index("ix_study_mistakes_profile_subject", "profile_id", "subject"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    profile_id: Mapped[str] = mapped_column(String(64), nullable=False)
    subject: Mapped[str] = mapped_column(String(64), nullable=False)
    knowledge_point: Mapped[str] = mapped_column(String(128), nullable=False, default="综合考点")
    error_reason: Mapped[str] = mapped_column(String(32), nullable=False, default="concept")
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    student_answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    correct_answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    analysis: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mastery_status: Mapped[str] = mapped_column(String(32), nullable=False, default="unmastered")
    review_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_review_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reminder_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- v0.2.0 Models (Personal Assistant Agent Long-Term & Episodic Memory) ---


class UserMemory(Base):
    """Long-term personal memory (profile, preference, fact, rule) synced with Obsidian."""

    __tablename__ = "user_memories"
    __table_args__ = (
        Index("ix_user_memories_category", "category"),
        Index("ix_user_memories_pinned_importance", "pinned", "importance"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False, default="fact")
    content: Mapped[str] = mapped_column(Text, nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    importance: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    pinned: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_conv_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    access_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_accessed_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class MemoryEpisode(Base):
    """Medium-term episodic memory summarizing decisions & context across sessions."""

    __tablename__ = "memory_episodes"
    __table_args__ = (
        Index("ix_memory_episodes_period_date", "period_date"),
        Index("ix_memory_episodes_source_conv", "source_conv_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    decisions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    open_items_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    tags_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    source_conv_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    period_date: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class MemoryVector(Base):
    """Lightweight float32 embedding store for hybrid FTS5 + semantic retrieval."""

    __tablename__ = "memory_vectors"
    __table_args__ = (
        UniqueConstraint("entity_type", "entity_id", "model", name="uq_memory_vec_entity_model"),
        Index("ix_memory_vectors_entity_type", "entity_type"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    dim: Mapped[int] = mapped_column(Integer, nullable=False)
    vector_blob: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class McpServer(Base):
    """External Model Context Protocol (MCP) server registration (stdio or HTTP)."""

    __tablename__ = "mcp_servers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    slug: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    transport: Mapped[str] = mapped_column(String(16), nullable=False, default="stdio")
    command: Mapped[str | None] = mapped_column(String(255), nullable=True)
    args_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    url: Mapped[str | None] = mapped_column(Text, nullable=True)
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    tool_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="write")
    cached_tools_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    last_status: Mapped[str] = mapped_column(String(32), nullable=False, default="idle")
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- v0.3.0 Models (Personal Routines / Scheduled AI Automations) ---


class AgentRoutine(Base):
    """Scheduled natural-language personal assistant routine executed via APScheduler."""

    __tablename__ = "agent_routines"
    __table_args__ = (Index("ix_agent_routines_enabled", "enabled"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="ai_agent")
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    cron_expr: Mapped[str] = mapped_column(String(128), nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Shanghai")
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    allow_write_tools: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    allowed_write_tools_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    channels_json: Mapped[str] = mapped_column(Text, nullable=False, default='["desktop"]')
    obsidian_subdir: Mapped[str] = mapped_column(String(120), nullable=False, default="Routines")
    provider_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    max_steps: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    last_run_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_run_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class AgentRoutineRun(Base):
    """Execution history log for AgentRoutine (ordered chronologically by monotonic ULID)."""

    __tablename__ = "agent_routine_runs"
    __table_args__ = (Index("ix_agent_routine_runs_routine_id", "routine_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    routine_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agent_routines.id", ondelete="CASCADE"), nullable=False
    )
    trigger_source: Mapped[str] = mapped_column(String(32), nullable=False, default="schedule")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="ok")
    output_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tool_calls_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    delivery_results_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    provider_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


# --- v0.3.0 P1 Models (Personal Skills / Slash Prompt Library) ---


class PersonalSkill(Base):
    """Reusable personal prompt/workflow skill invocable via `/` in Chat & Routines."""

    __tablename__ = "personal_skills"
    __table_args__ = (Index("ix_personal_skills_category", "category"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False, default="general")
    prompt_template: Mapped[str] = mapped_column(Text, nullable=False)
    recommended_tools_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    is_builtin: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    obsidian_note_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)
