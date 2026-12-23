"""Pydantic v2 API schemas for Hyperman Phase 1."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


# --- Health ---
class HealthResponse(BaseModel):
    status: str = "ok"
    version: str
    sqlite_status: str
    obsidian_vault_configured: bool
    obsidian_watcher_active: bool
    obsidian_doc_count: int
    obsidian_app_installed: bool = True
    obsidian_download_url: str = "https://obsidian.md/download"
    last_backup_at: str | None = None
    last_backup_status: str | None = None


class UpdateCheckResponse(BaseModel):
    current_version: str
    latest_version: str
    has_update: bool
    released_at: str = ""
    summary: dict[str, Any] | str = Field(default_factory=dict)
    website_url: str = "https://hyperman.space"
    repo_url: str = "https://github.com/hyperbluer/hyperman"
    changelog_url: str = "https://hyperman.space/meta/changelog.json"
    platform_key: str = "macos_arm64"
    download_url: str = "https://hyperman.space"
    downloads: dict[str, Any] = Field(default_factory=dict)
    checked_at: str
    online: bool = True


# --- Inbox ---
class InboxCreate(BaseModel):
    source: Literal["desktop_quick", "ios_pwa", "ios_shortcut", "clipboard"] = "desktop_quick"
    content_type: Literal["text", "url", "image", "voice_transcript"] = "text"
    raw_content: str = Field(min_length=1)
    auto_triage: bool = True
    async_triage: bool = False


class InboxUpdate(BaseModel):
    raw_content: str | None = Field(default=None, min_length=1)
    content_type: Literal["text", "url", "image", "voice_transcript"] | None = None
    ai_summary: str | None = None
    status: Literal["pending", "processed", "archived"] | None = None


class InboxResponse(BaseModel):
    id: str
    source: str
    content_type: str
    raw_content: str
    ai_summary: str | None = None
    ai_suggested_type: str | None = None
    ai_suggested_payload: dict[str, Any] | None = None
    status: str
    converted_entity_type: str | None = None
    converted_entity_id: str | None = None
    created_at: str
    updated_at: str


class InboxConvertRequest(BaseModel):
    target_type: Literal[
        "todo",
        "obsidian_clipping",
        "invest_event",
        "biz_project",
        "software",
        "archive",
    ]
    title: str | None = None
    priority: int = Field(default=2, ge=0, le=3)
    due_at: str | None = None
    tags: list[str] = Field(default_factory=list)


# --- Clipper ---
class ClipperRequest(BaseModel):
    url: str = Field(min_length=4)
    title: str | None = None
    tags: list[str] = Field(default_factory=list)


class ClipperResponse(BaseModel):
    doc_id: str
    rel_path: str
    title: str
    summary: str
    tags: list[str]


# --- Todos ---
class TodoCreate(BaseModel):
    title: str = Field(min_length=1)
    description: str | None = None
    status: Literal["todo", "in_progress", "done", "cancelled"] = "todo"
    priority: int = Field(default=2, ge=0, le=3)
    due_at: str | None = None
    remind_at: str | None = None
    enable_reminder: bool = False
    rrule: str | None = None
    tags: list[str] = Field(default_factory=list)
    linked_domain: str | None = None
    linked_entity_id: str | None = None
    obsidian_note_id: str | None = None


class TodoUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    status: Literal["todo", "in_progress", "done", "cancelled"] | None = None
    priority: int | None = Field(default=None, ge=0, le=3)
    due_at: str | None = None
    remind_at: str | None = None
    enable_reminder: bool | None = None
    rrule: str | None = None
    tags: list[str] | None = None
    linked_domain: str | None = None
    linked_entity_id: str | None = None
    obsidian_note_id: str | None = None


class TodoResponse(BaseModel):
    id: str
    title: str
    description: str | None = None
    status: str
    priority: int
    due_at: str | None = None
    remind_at: str | None = None
    rrule: str | None = None
    tags: list[str] = Field(default_factory=list)
    linked_domain: str | None = None
    linked_entity_id: str | None = None
    obsidian_note_id: str | None = None
    completed_at: str | None = None
    created_at: str
    updated_at: str


# --- Reminders ---
class ReminderCreate(BaseModel):
    title: str = Field(min_length=1)
    body: str | None = None
    trigger_type: Literal["once", "cron", "condition"] = "once"
    trigger_at: str | None = None
    cron_expr: str | None = None
    condition_json: dict[str, Any] | None = None
    severity: Literal["silent", "normal", "critical"] = "normal"
    deep_link: str | None = None
    linked_domain: str | None = None
    linked_entity_id: str | None = None


class ReminderUpdate(BaseModel):
    title: str | None = None
    body: str | None = None
    trigger_type: Literal["once", "cron", "condition"] | None = None
    trigger_at: str | None = None
    cron_expr: str | None = None
    condition_json: dict[str, Any] | None = None
    severity: Literal["silent", "normal", "critical"] | None = None
    deep_link: str | None = None
    status: Literal["active", "fired", "snoozed", "disabled"] | None = None


class ReminderResponse(BaseModel):
    id: str
    title: str
    body: str | None = None
    trigger_type: str
    trigger_at: str | None = None
    cron_expr: str | None = None
    condition_json: dict[str, Any] | None = None
    severity: str
    deep_link: str | None = None
    linked_domain: str | None = None
    linked_entity_id: str | None = None
    status: str
    last_fired_at: str | None = None
    created_at: str
    updated_at: str


class TestPushRequest(BaseModel):
    title: str = "Hyperman 测试通知"
    body: str = "通知通道验证成功（macOS + Bark）"
    severity: Literal["silent", "normal", "critical"] = "normal"
    deep_link: str = "/todos"


class PushChannelConfigItem(BaseModel):
    id: str
    name_zh: str
    name_en: str
    enabled: bool
    configured: bool
    status_text_zh: str
    status_text_en: str


class PushRuleConfigItem(BaseModel):
    id: str
    name_zh: str
    name_en: str
    cycle_zh: str
    cycle_en: str
    desc_zh: str
    desc_en: str
    enabled: bool
    channels: list[str] = Field(default_factory=list)


class PushConfigResponse(BaseModel):
    channels: list[PushChannelConfigItem]
    rules: list[PushRuleConfigItem]


class PushConfigUpdateRequest(BaseModel):
    channels: dict[str, bool] | None = None
    rules: dict[str, bool] | None = None


# --- Obsidian ---
class ObsidianDocSummary(BaseModel):
    id: str
    rel_path: str
    doc_type: str
    title: str
    tags: list[str]
    updated_at: str


class ObsidianTreeNode(BaseModel):
    name: str
    path: str
    is_dir: bool
    doc_id: str | None = None
    doc_type: str | None = None
    doc_count: int = 0
    children: list[ObsidianTreeNode] = Field(default_factory=list)


class ObsidianDocDetail(BaseModel):
    id: str
    rel_path: str
    doc_type: str
    title: str
    tags: list[str]
    frontmatter: dict[str, Any]
    body: str
    updated_at: str


class ObsidianDocCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    subdir: str = Field(default="Notes", max_length=120)
    body: str = ""
    tags: list[str] = Field(default_factory=list)


class ObsidianInitLocalRequest(BaseModel):
    path: str | None = None


class ObsidianInitLocalResponse(BaseModel):
    vault_path: str
    managed_path: str
    indexed: int
    created_welcome: bool = False


class ObsidianDocUpdate(BaseModel):
    title: str | None = None
    tags: list[str] | None = None
    frontmatter_patch: dict[str, Any] | None = None
    body: str | None = None


class ObsidianFolderCreate(BaseModel):
    path: str = Field(min_length=1, max_length=160)


class ObsidianFolderResponse(BaseModel):
    path: str
    rel_path: str
    created: bool = True


# --- Search ---
class SearchResultItem(BaseModel):
    kind: Literal[
        "todo",
        "inbox",
        "obsidian",
        "invest_asset",
        "biz_project",
        "biz_contact",
        "software",
        "agent_session",
    ]
    id: str
    title: str
    snippet: str | None = None
    meta: dict[str, Any] = Field(default_factory=dict)


class SearchResponse(BaseModel):
    query: str
    todos: list[SearchResultItem] = Field(default_factory=list)
    inbox: list[SearchResultItem] = Field(default_factory=list)
    obsidian_docs: list[SearchResultItem] = Field(default_factory=list)
    invest_assets: list[SearchResultItem] = Field(default_factory=list)
    biz_projects: list[SearchResultItem] = Field(default_factory=list)
    biz_contacts: list[SearchResultItem] = Field(default_factory=list)
    software_items: list[SearchResultItem] = Field(default_factory=list)
    agent_sessions: list[SearchResultItem] = Field(default_factory=list)


# --- Settings & Backup ---
class SettingsPayload(BaseModel):
    obsidian_vault_path: str = ""
    obsidian_managed_prefix: str = "Hyperman"
    bark_url: str = ""
    tailscale_base_url: str = ""
    backup_git_enabled: bool = False
    obsidian_vault_git_ready: bool = False
    obsidian_vault_git_remote: str | None = None
    telemetry_enabled: bool = True
    ui_locale: Literal["zh-CN", "en-US", "zh-TW"] = "zh-CN"
    ui_theme: Literal["default", "light", "scifi", "cozy"] = "default"
    workspace_preset: Literal["all", "work", "invest", "family", "dev", "custom"] = "all"
    hidden_modules: list[str] = Field(default_factory=list)


class UiPreferencesPatch(BaseModel):
    ui_locale: Literal["zh-CN", "en-US", "zh-TW"] | None = None
    ui_theme: Literal["default", "light", "scifi", "cozy"] | None = None
    workspace_preset: Literal["all", "work", "invest", "family", "dev", "custom"] | None = None
    hidden_modules: list[str] | None = None


class PairingInfoResponse(BaseModel):
    pairing_url: str
    pairing_qr_svg: str | None = None
    local_url: str
    lan_ip: str | None = None
    lan_url: str | None = None
    token_preview: str
    ios_shortcut_endpoint: str


class BackupLogResponse(BaseModel):
    id: str
    backup_type: str
    status: str
    detail: str | None = None
    created_at: str


class BackupSnapshotItem(BaseModel):
    filename: str
    size_bytes: int
    size_kb: float
    created_at: str


class BackupRestoreResponse(BaseModel):
    ok: bool = True
    restored_from: str
    pre_restore_backup: str
    detail: str


# --- Phase 2: Investing ---
InvestMarket = Literal[
    "CN_A",
    "HK",
    "US",
    "INDEX",
    "SECTOR",
    "ETF",
    "FUND",
    "GOLD",
    "FUTURES",
    "CRYPTO",
]


class AlertRule(BaseModel):
    rule_type: Literal["price_above", "price_below", "pct_change_above", "pct_change_below"]
    threshold: float
    note: str | None = None
    enabled: bool = True


class InvestAssetCreate(BaseModel):
    market: InvestMarket = "CN_A"
    symbol: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=128)
    group_type: Literal["holding", "watchlist", "sector_track"] = "watchlist"
    sector_tags: list[str] = Field(default_factory=list)
    core_thesis: str | None = None
    alert_rules: list[AlertRule] = Field(default_factory=list)
    sort_order: int = 0


class InvestAssetUpdate(BaseModel):
    name: str | None = None
    group_type: Literal["holding", "watchlist", "sector_track"] | None = None
    sector_tags: list[str] | None = None
    core_thesis: str | None = None
    alert_rules: list[AlertRule] | None = None
    obsidian_note_id: str | None = None
    sort_order: int | None = None


class InvestAssetResponse(BaseModel):
    id: str
    market: str
    symbol: str
    name: str
    group_type: str
    sector_tags: list[str] = Field(default_factory=list)
    core_thesis: str | None = None
    alert_rules: list[AlertRule] = Field(default_factory=list)
    obsidian_note_id: str | None = None
    sort_order: int
    created_at: str
    updated_at: str


class QuoteItem(BaseModel):
    asset_id: str
    market: str
    symbol: str
    name: str
    price: float | None = None
    change_pct: float | None = None
    change_amount: float | None = None
    volume: float | None = None
    currency: str | None = None
    pe_ttm: float | None = None
    pb: float | None = None
    market_cap_yi: float | None = None
    source: str = "unavailable"
    updated_at: str


class StockBusinessSegment(BaseModel):
    name: str
    revenue_yi: float | None = None
    revenue_ratio: float | None = None
    gross_margin: float | None = None


class StockShareholderPoint(BaseModel):
    end_date: str
    holder_count: int | None = None
    change_pct: float | None = None
    avg_shares: float | None = None
    avg_hold_amt: float | None = None
    concentration: str | None = None


class StockQuarterFinancial(BaseModel):
    quarter: str
    report_date: str
    revenue_yi: float | None = None
    revenue_yoy: float | None = None
    net_profit_yi: float | None = None
    net_profit_yoy: float | None = None
    eps: float | None = None
    gross_margin: float | None = None
    net_margin: float | None = None
    roe: float | None = None


class StockNewsItem(BaseModel):
    title: str
    published_at: str | None = None
    source: str
    category: str | None = None
    url: str | None = None
    sentiment: str | None = None
    summary: str | None = None


class StockBrokerForecast(BaseModel):
    org_name: str
    rating: str | None = None
    researcher: str | None = None
    publish_date: str | None = None
    target_price: float | None = None
    target_price_low: float | None = None
    eps_this_year: float | None = None
    eps_next_year: float | None = None
    title: str
    url: str | None = None


class StockForecastSummary(BaseModel):
    period_label: str | None = None
    consensus_rating: str | None = None
    org_count: int = 0
    buy_count: int = 0
    add_count: int = 0
    neutral_count: int = 0
    reduce_count: int = 0
    sell_count: int = 0
    target_price_low: float | None = None
    target_price_avg: float | None = None
    target_price_high: float | None = None
    target_price_count: int = 0
    upside_pct: float | None = None


class StockCompanyInfo(BaseModel):
    company_name: str | None = None
    company_name_en: str | None = None
    industry: str | None = None
    region: str | None = None
    listing_date: str | None = None
    chairman: str | None = None
    legal_person: str | None = None
    website: str | None = None
    profile: str | None = None
    main_business: str | None = None
    business_scope: str | None = None


class StockProfileResponse(BaseModel):
    asset_id: str
    market: str
    symbol: str
    name: str
    currency: str = "CNY"
    price: float | None = None
    change_pct: float | None = None
    change_amount: float | None = None
    day_high: float | None = None
    day_low: float | None = None
    prev_close: float | None = None
    volume: float | None = None
    turnover_rate: float | None = None
    total_market_cap_yi: float | None = None
    float_market_cap_yi: float | None = None
    pe_ttm: float | None = None
    pe_dynamic: float | None = None
    pb: float | None = None
    quote_source: str = "unavailable"
    company: StockCompanyInfo = Field(default_factory=StockCompanyInfo)
    business_segments: list[StockBusinessSegment] = Field(default_factory=list)
    shareholders: StockShareholderPoint | None = None
    shareholder_history: list[StockShareholderPoint] = Field(default_factory=list)
    quarterly_financials: list[StockQuarterFinancial] = Field(default_factory=list)
    concepts: list[str] = Field(default_factory=list)
    related_news: list[StockNewsItem] = Field(default_factory=list)
    forecast_summary: StockForecastSummary = Field(default_factory=StockForecastSummary)
    broker_forecasts: list[StockBrokerForecast] = Field(default_factory=list)
    fetched_at: str
    notes: list[str] = Field(default_factory=list)


class InvestSearchItem(BaseModel):
    market: InvestMarket
    symbol: str
    name: str
    pinyin: str | None = None
    security_type: str | None = None
    source: str = "tencent"


class InvestThesisSuggestRequest(BaseModel):
    market: InvestMarket = "CN_A"
    symbol: str = Field(min_length=1, max_length=32)
    name: str = Field(default="", max_length=128)
    sector_tags: list[str] = Field(default_factory=list)


class InvestThesisSuggestResponse(BaseModel):
    core_thesis: str
    suggested_tags: list[str] = Field(default_factory=list)
    generated_by_llm: bool = False
    model_used: str | None = None


class InvestEventCreate(BaseModel):
    source: Literal["cls_telegraph", "eastmoney", "ths_telegraph", "manual", "clipping"] = "manual"
    title: str = Field(min_length=1)
    content: str = Field(min_length=1)
    published_at: str | None = None
    external_id: str | None = None


class InvestEventResponse(BaseModel):
    id: str
    source: str
    external_id: str | None = None
    title: str
    content: str
    published_at: str
    matched_asset_ids: list[str] = Field(default_factory=list)
    sentiment: str | None = None
    relevance_score: int
    ai_impact_analysis: str | None = None
    notified: bool
    created_at: str


class InvestEventPageResponse(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[InvestEventResponse] = Field(default_factory=list)


class InvestPlanCreate(BaseModel):
    asset_id: str
    direction: Literal["buy", "add", "reduce", "sell", "observe"] = "observe"
    entry_logic: str = Field(min_length=1)
    catalyst: str | None = None
    stop_loss_rule: str | None = None
    target_rule: str | None = None
    review_due_at: str | None = None


class InvestPlanUpdate(BaseModel):
    direction: Literal["buy", "add", "reduce", "sell", "observe"] | None = None
    entry_logic: str | None = None
    catalyst: str | None = None
    stop_loss_rule: str | None = None
    target_rule: str | None = None
    review_due_at: str | None = None
    status: Literal["planned", "executed", "reviewed", "cancelled"] | None = None
    review_note: str | None = None


class InvestPlanResponse(BaseModel):
    id: str
    asset_id: str
    asset_symbol: str | None = None
    asset_name: str | None = None
    direction: str
    entry_logic: str
    catalyst: str | None = None
    stop_loss_rule: str | None = None
    target_rule: str | None = None
    review_due_at: str | None = None
    status: str
    review_note: str | None = None
    obsidian_note_id: str | None = None
    created_at: str
    updated_at: str


# --- Phase 2: Business & Light CRM ---
class BizProjectCreate(BaseModel):
    title: str = Field(min_length=1)
    stage: Literal["idea", "research", "validating", "active", "paused", "archived"] = "idea"
    pain_point: str | None = None
    monetization_model: str | None = None
    estimated_cost: float = 0.0
    actual_revenue: float = 0.0
    local_repo_path: str | None = None
    next_action: str | None = None


class BizProjectUpdate(BaseModel):
    title: str | None = None
    stage: Literal["idea", "research", "validating", "active", "paused", "archived"] | None = None
    pain_point: str | None = None
    monetization_model: str | None = None
    estimated_cost: float | None = None
    actual_revenue: float | None = None
    local_repo_path: str | None = None
    obsidian_note_id: str | None = None
    next_action: str | None = None


class BizProjectResponse(BaseModel):
    id: str
    title: str
    stage: str
    pain_point: str | None = None
    monetization_model: str | None = None
    estimated_cost: float
    actual_revenue: float
    local_repo_path: str | None = None
    obsidian_note_id: str | None = None
    next_action: str | None = None
    created_at: str
    updated_at: str


class BizContactCreate(BaseModel):
    name: str = Field(min_length=1)
    role_or_company: str | None = None
    contact_channel: str | None = None
    linked_project_ids: list[str] = Field(default_factory=list)
    last_contact_at: str | None = None
    next_followup_at: str | None = None
    notes_summary: str | None = None


class BizContactUpdate(BaseModel):
    name: str | None = None
    role_or_company: str | None = None
    contact_channel: str | None = None
    linked_project_ids: list[str] | None = None
    last_contact_at: str | None = None
    next_followup_at: str | None = None
    notes_summary: str | None = None
    obsidian_note_id: str | None = None


class BizContactResponse(BaseModel):
    id: str
    name: str
    role_or_company: str | None = None
    contact_channel: str | None = None
    linked_project_ids: list[str] = Field(default_factory=list)
    last_contact_at: str | None = None
    next_followup_at: str | None = None
    notes_summary: str | None = None
    obsidian_note_id: str | None = None
    created_at: str
    updated_at: str


# --- Phase 2: Daily Brief & Evening Review ---
class EveningReviewRequest(BaseModel):
    date: str | None = None
    biggest_win: str = Field(min_length=1)
    key_lesson_or_blocker: str = ""
    tomorrow_top_priority: str = Field(min_length=1)
    extra_notes: str = ""
    write_to_obsidian: bool = True


class DailyBriefResponse(BaseModel):
    date: str
    morning_brief: dict[str, Any] = Field(default_factory=dict)
    evening_review_md: str | None = None
    obsidian_note_id: str | None = None
    created_at: str
    updated_at: str


# --- Phase 3: Dev Agent Hub ---
class AgentPrereqItem(BaseModel):
    name: str
    installed: bool
    detail: str | None = None


class AgentProviderInfo(BaseModel):
    provider: Literal["antigravity", "codex", "codebuddy", "opencode"]
    display_name: str
    available: bool
    binary_path: str | None = None
    version: str | None = None
    mode: str
    missing_items: list[str] = Field(default_factory=list)
    prerequisites: list[AgentPrereqItem] = Field(default_factory=list)
    install_command: str = ""
    auth_command: str = ""
    check_command: str = ""
    docs_url: str = ""
    setup_steps: list[str] = Field(default_factory=list)
    notes: str = ""


class AgentSessionCreate(BaseModel):
    provider: Literal["antigravity", "codex", "codebuddy", "opencode"] = "antigravity"
    workspace_path: str = Field(min_length=1)
    git_branch: str | None = None
    title: str = Field(min_length=1)
    linked_project_id: str | None = None


class AgentSessionUpdate(BaseModel):
    title: str | None = None
    git_branch: str | None = None
    status: Literal["idle", "running", "waiting_approval", "done", "failed"] | None = None
    estimated_cost_usd: float | None = None
    linked_project_id: str | None = None


class AgentSessionResponse(BaseModel):
    id: str
    provider: str
    workspace_path: str
    git_branch: str | None = None
    title: str
    status: str
    external_session_id: str | None = None
    pending_approval: dict[str, Any] | None = None
    estimated_cost_usd: float
    linked_project_id: str | None = None
    created_at: str
    updated_at: str


class AgentPromptRequest(BaseModel):
    prompt: str = Field(min_length=1)
    require_approval: bool = False
    dry_run: bool = False


class AgentApprovalRequest(BaseModel):
    decision: Literal["allow", "deny"]
    feedback: str | None = None


class AgentAuditLogResponse(BaseModel):
    id: str
    session_id: str
    event_type: str
    summary: str
    detail: dict[str, Any] | None = None
    created_at: str


class AgentGitDiffResponse(BaseModel):
    session_id: str
    workspace_path: str
    is_git_repo: bool
    branch: str | None = None
    changed_files: list[str] = Field(default_factory=list)
    unified_diff: str = ""


class AgentCommitRequest(BaseModel):
    message: str = Field(min_length=1)


# --- Phase 3: Software Catalog ---
class SoftwareCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    slug: str | None = None
    category: Literal["dev", "ai", "productivity", "finance", "ops"] = "dev"
    platforms: list[str] = Field(default_factory=lambda: ["mac"])
    status: Literal["active", "backup", "deprecated"] = "active"
    official_url: str | None = None
    account_identifier: str | None = None
    auth_method: Literal["email", "oauth_github", "oauth_google", "wechat", "phone"] | None = None
    vault_uri: str | None = None
    billing_cycle: Literal["free", "monthly", "yearly", "one_time"] = "free"
    price_amount: float = 0.0
    price_currency: str = "CNY"
    next_renewal_at: str | None = None


class SoftwareUpdate(BaseModel):
    name: str | None = None
    category: Literal["dev", "ai", "productivity", "finance", "ops"] | None = None
    platforms: list[str] | None = None
    status: Literal["active", "backup", "deprecated"] | None = None
    official_url: str | None = None
    obsidian_note_id: str | None = None
    account_identifier: str | None = None
    auth_method: Literal["email", "oauth_github", "oauth_google", "wechat", "phone"] | None = None
    vault_uri: str | None = None
    billing_cycle: Literal["free", "monthly", "yearly", "one_time"] | None = None
    price_amount: float | None = None
    price_currency: str | None = None
    next_renewal_at: str | None = None


class SoftwareResponse(BaseModel):
    id: str
    name: str
    slug: str
    category: str
    platforms: list[str] = Field(default_factory=list)
    status: str
    official_url: str | None = None
    obsidian_note_id: str | None = None
    account_identifier: str | None = None
    auth_method: str | None = None
    vault_uri: str | None = None
    billing_cycle: str
    price_amount: float
    price_currency: str
    next_renewal_at: str | None = None
    created_at: str
    updated_at: str


# --- Phase 3: Cost Ledger ---
class CostCreate(BaseModel):
    category: Literal["software_sub", "ai_api", "business_expense", "business_revenue"]
    title: str = Field(min_length=1)
    amount: float = Field(gt=0)
    direction: Literal["out", "in"] = "out"
    currency: str = "CNY"
    occurred_at: str | None = None
    linked_entity_type: Literal["software", "biz_project", "agent"] | None = None
    linked_entity_id: str | None = None
    note: str | None = None


class CostResponse(BaseModel):
    id: str
    category: str
    title: str
    amount: float
    direction: str
    currency: str
    occurred_at: str
    linked_entity_type: str | None = None
    linked_entity_id: str | None = None
    note: str | None = None
    created_at: str


class CostSummaryResponse(BaseModel):
    currency: str = "CNY"
    monthly_recurring_software: float
    annualized_software: float
    total_out: float
    total_in: float
    net_balance: float
    by_category: dict[str, float] = Field(default_factory=dict)
    upcoming_renewals: list[dict[str, Any]] = Field(default_factory=list)


# --- Phase 4: LLM Providers & Standalone AI Chat ---
LlmVendor = Literal["deepseek", "glm", "qianwen", "chatgpt", "gemini", "claude", "custom"]
LlmProtocol = Literal["openai_compatible", "anthropic", "gemini"]


class LlmVendorPreset(BaseModel):
    vendor: LlmVendor
    name: str
    protocol: LlmProtocol
    default_base_url: str
    default_models: list[str]
    default_model: str
    api_key_placeholder: str = "sk-..."
    docs_url: str = ""


class LlmProviderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    vendor: LlmVendor = "custom"
    protocol: LlmProtocol = "openai_compatible"
    base_url: str = Field(min_length=4)
    models: list[str] = Field(default_factory=list)
    default_model: str = Field(min_length=1, max_length=128)
    api_key: str | None = None
    is_enabled: bool = True
    is_default: bool = False
    extra: dict[str, Any] | None = None


class LlmProviderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    vendor: LlmVendor | None = None
    protocol: LlmProtocol | None = None
    base_url: str | None = Field(default=None, min_length=4)
    models: list[str] | None = None
    default_model: str | None = Field(default=None, min_length=1, max_length=128)
    api_key: str | None = None
    clear_api_key: bool = False
    is_enabled: bool | None = None
    is_default: bool | None = None
    extra: dict[str, Any] | None = None


class LlmProviderResponse(BaseModel):
    id: str
    name: str
    vendor: str
    protocol: str
    base_url: str
    models: list[str] = Field(default_factory=list)
    default_model: str
    has_api_key: bool = False
    api_key_masked: str | None = None
    is_enabled: bool = False
    is_default: bool = False
    extra: dict[str, Any] | None = None
    created_at: str
    updated_at: str


class LlmTestResponse(BaseModel):
    ok: bool
    provider_id: str
    model: str
    latency_ms: int
    reply_preview: str | None = None
    error: str | None = None


class LlmModelsFetchRequest(BaseModel):
    protocol: LlmProtocol | None = None
    base_url: str | None = None
    api_key: str | None = None


class LlmStatelessModelsFetchRequest(BaseModel):
    protocol: LlmProtocol = "openai_compatible"
    base_url: str = Field(min_length=4)
    api_key: str | None = None


class LlmStatelessTestRequest(BaseModel):
    protocol: LlmProtocol = "openai_compatible"
    base_url: str = Field(min_length=4)
    api_key: str | None = None
    model: str = Field(min_length=1, max_length=160)


class LlmModelsFetchResponse(BaseModel):
    ok: bool
    models: list[str] = Field(default_factory=list)
    error: str | None = None


LlmUsageFeature = Literal[
    "chat",
    "inbox_triage",
    "clipper_summary",
    "invest_analysis",
    "study_quiz",
    "study_tutor",
    "study_vision",
    "connectivity_test",
    "internal",
]


class LlmQuotaConfig(BaseModel):
    monthly_token_limit: int = Field(default=0, ge=0)
    monthly_budget_usd: float = Field(default=0.0, ge=0.0)
    daily_call_limit: int = Field(default=0, ge=0)
    alert_threshold_pct: int = Field(default=80, ge=10, le=100)
    usd_to_cny_rate: float = Field(default=7.25, gt=0.0, le=50.0)


class LlmUsageTotals(BaseModel):
    calls: int = 0
    ok_calls: int = 0
    error_calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0


class LlmQuotaStatus(BaseModel):
    token_used_pct: float | None = None
    budget_used_pct: float | None = None
    daily_calls_used_pct: float | None = None
    alert_triggered: bool = False


class LlmFeatureUsageBreakdown(BaseModel):
    feature: str
    calls: int = 0
    ok_calls: int = 0
    error_calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    avg_latency_ms: int | None = None


class LlmProviderUsageBreakdown(BaseModel):
    provider_id: str | None = None
    provider_name: str
    vendor: str | None = None
    calls: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    month_tokens: int = 0
    month_cost_usd: float = 0.0
    quota_monthly_tokens: int = 0
    quota_monthly_usd: float = 0.0


class LlmModelUsageBreakdown(BaseModel):
    model: str
    provider_name: str
    calls: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0


class LlmDailyTrendPoint(BaseModel):
    date: str
    calls: int = 0
    chat_calls: int = 0
    internal_calls: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0


class LlmUsageSummaryResponse(BaseModel):
    period_days: int
    period_key: str = "30d"
    today: LlmUsageTotals
    yesterday: LlmUsageTotals = Field(default_factory=LlmUsageTotals)
    month: LlmUsageTotals
    period: LlmUsageTotals
    quota: LlmQuotaConfig
    quota_status: LlmQuotaStatus
    by_feature: list[LlmFeatureUsageBreakdown] = Field(default_factory=list)
    by_provider: list[LlmProviderUsageBreakdown] = Field(default_factory=list)
    by_model: list[LlmModelUsageBreakdown] = Field(default_factory=list)
    daily_trend: list[LlmDailyTrendPoint] = Field(default_factory=list)


class LlmUsageLogResponse(BaseModel):
    id: str
    feature: str
    provider_id: str | None = None
    provider_name: str | None = None
    vendor: str | None = None
    model: str | None = None
    status: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    tokens_estimated: bool = False
    estimated_cost_usd: float = 0.0
    latency_ms: int | None = None
    conversation_id: str | None = None
    source_title: str | None = None
    request_preview: str | None = None
    response_preview: str | None = None
    error_message: str | None = None
    created_at: str


class LlmUsageLogListResponse(BaseModel):
    total: int = 0
    items: list[LlmUsageLogResponse] = Field(default_factory=list)


class ActiveDefaultLlmResponse(BaseModel):
    configured: bool = False
    source: Literal["llm_provider", "env_legacy", "heuristic_only"] = "heuristic_only"
    provider_id: str | None = None
    provider_name: str | None = None
    vendor: str | None = None
    model: str | None = None


class LlmFailoverConfig(BaseModel):
    auto_failover: bool = True
    failover_in_chat: bool = True
    attempt_timeout_sec: int = Field(default=35, ge=10, le=120)
    cooldown_sec: int = Field(default=180, ge=30, le=900)


class LlmFailoverCandidate(BaseModel):
    provider_id: str | None = None
    provider_name: str
    vendor: str | None = None
    model: str
    is_default: bool = False
    is_alternate_model: bool = False
    cooled_down: bool = False
    cooldown_remaining_sec: int = 0


class LlmFailoverStatusResponse(BaseModel):
    config: LlmFailoverConfig
    candidates: list[LlmFailoverCandidate] = Field(default_factory=list)


class LlmFeatureRouteItem(BaseModel):
    feature: str
    name_zh: str
    name_en: str
    desc_zh: str
    desc_en: str
    enabled: bool = True
    provider_id: str | None = None
    model: str | None = None
    effective_mode: Literal["disabled", "pinned", "default", "unconfigured"] = "unconfigured"
    effective_provider_name: str | None = None
    effective_model: str | None = None


class LlmFeatureRouteUpdateEntry(BaseModel):
    feature: str
    enabled: bool = True
    provider_id: str | None = None
    model: str | None = None


class LlmFeatureRoutingUpdateRequest(BaseModel):
    routes: list[LlmFeatureRouteUpdateEntry] = Field(default_factory=list)


class ChatConversationCreate(BaseModel):
    title: str = "新对话"
    provider_id: str | None = None
    model: str | None = None
    system_prompt: str | None = None
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    agent_enabled: bool = True
    auto_approve_writes: bool = False


class ChatConversationUpdate(BaseModel):
    title: str | None = None
    provider_id: str | None = None
    model: str | None = None
    system_prompt: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    pinned: bool | None = None
    agent_enabled: bool | None = None
    auto_approve_writes: bool | None = None


class ChatConversationResponse(BaseModel):
    id: str
    title: str
    provider_id: str | None = None
    model: str | None = None
    system_prompt: str | None = None
    temperature: float = 0.7
    pinned: bool = False
    agent_enabled: bool = True
    auto_approve_writes: bool = False
    message_count: int = 0
    last_message_preview: str | None = None
    context_summary: str | None = None
    summary_until_msg_id: str | None = None
    estimated_context_tokens: int = 0
    created_at: str
    updated_at: str


class ChatCompactResponse(BaseModel):
    conversation_id: str
    compacted: bool = True
    compacted_messages: int = 0
    kept_recent_messages: int = 0
    context_summary: str | None = None
    summary_until_msg_id: str | None = None
    estimated_context_tokens: int = 0
    used_llm: bool = False
    model_used: str | None = None


class ChatToolCallRecord(BaseModel):
    id: str
    name: str
    label: str = ""
    mode: Literal["read", "write"] = "read"
    arguments: dict[str, Any] = Field(default_factory=dict)
    status: Literal["running", "awaiting_approval", "ok", "rejected", "error"] = "ok"
    result: dict[str, Any] | None = None
    duration_ms: int | None = None
    approval_id: str | None = None


class ChatMessageResponse(BaseModel):
    id: str
    conversation_id: str
    role: str
    content: str
    reasoning_content: str | None = None
    tool_calls: list[ChatToolCallRecord] = Field(default_factory=list)
    provider_id: str | None = None
    provider_name: str | None = None
    model: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    latency_ms: int | None = None
    created_at: str


class ChatImageInput(BaseModel):
    data_base64: str = Field(min_length=1)
    mime_type: str = Field(default="image/png", max_length=64)
    name: str | None = Field(default=None, max_length=128)


class ChatDocAttachmentInput(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    content: str = Field(min_length=1)
    char_count: int = Field(default=0, ge=0)


class ChatDocExtractResponse(BaseModel):
    filename: str
    file_ext: str
    char_count: int
    truncated: bool = False
    parser_engine: str = "plain"
    extracted_text: str


class ChatStreamRequest(BaseModel):
    content: str = Field(min_length=1)
    provider_id: str | None = None
    model: str | None = None
    system_prompt: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    regenerate: bool = False
    agent_enabled: bool | None = None
    auto_approve_writes: bool | None = None
    rag_enabled: bool = False
    images: list[ChatImageInput] = Field(default_factory=list)
    attachments: list[ChatDocAttachmentInput] = Field(default_factory=list)


class ChatToolApprovalRequest(BaseModel):
    decision: Literal["approve", "reject"]
    auto_approve_writes: bool = False


class ChatToolInfo(BaseModel):
    name: str
    label: str
    description: str
    mode: Literal["read", "write"]
    source: str = "builtin"
    enabled: bool = True


class ChatToolsConfigUpdate(BaseModel):
    disabled_tools: list[str] = Field(default_factory=list)


# --- v0.2.0: Long-Term Personal Memory ---
MemoryCategory = Literal["profile", "preference", "fact", "rule"]


class UserMemoryCreate(BaseModel):
    category: MemoryCategory = "fact"
    content: str = Field(min_length=1, max_length=2000)
    tags: list[str] = Field(default_factory=list)
    importance: int = Field(default=3, ge=1, le=5)
    pinned: bool = False
    source_conv_id: str | None = None


class UserMemoryUpdate(BaseModel):
    category: MemoryCategory | None = None
    content: str | None = Field(default=None, min_length=1, max_length=2000)
    tags: list[str] | None = None
    importance: int | None = Field(default=None, ge=1, le=5)
    pinned: bool | None = None


class UserMemoryResponse(BaseModel):
    id: str
    category: MemoryCategory
    content: str
    tags: list[str] = Field(default_factory=list)
    importance: int = 3
    pinned: bool = False
    source_conv_id: str | None = None
    access_count: int = 0
    last_accessed_at: str | None = None
    created_at: str
    updated_at: str


class MemorySyncResponse(BaseModel):
    ok: bool = True
    rel_path: str
    doc_id: str
    memory_count: int


# --- v0.2.0 Milestone 3: Episodic Memory & Hybrid Semantic Retrieval ---


class MemoryEpisodeCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(min_length=1, max_length=4000)
    decisions: list[str] = Field(default_factory=list)
    open_items: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    source_conv_id: str | None = None
    period_date: str | None = None


class MemoryEpisodeResponse(BaseModel):
    id: str
    title: str
    summary: str
    decisions: list[str] = Field(default_factory=list)
    open_items: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    source_conv_id: str | None = None
    period_date: str
    created_at: str
    updated_at: str


class EmbeddingConfigPayload(BaseModel):
    enabled: bool = False
    provider_id: str | None = None
    model: str | None = None


class EmbeddingConfigResponse(BaseModel):
    enabled: bool = False
    provider_id: str | None = None
    model: str | None = None
    indexed_vectors: int = 0


class HybridSearchResultItem(BaseModel):
    entity_type: Literal["memory", "episode", "obsidian"]
    entity_id: str
    title: str
    snippet: str
    score: float
    retrieval_mode: Literal["hybrid", "fts", "vector"] = "fts"
    meta: dict[str, Any] = Field(default_factory=dict)


class HybridSearchResponse(BaseModel):
    query: str
    used_vector: bool = False
    results: list[HybridSearchResultItem] = Field(default_factory=list)


# --- P2: Standard MCP Client ---
McpTransport = Literal["stdio", "http"]


class McpServerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    slug: str | None = Field(default=None, max_length=64)
    transport: McpTransport = "stdio"
    command: str | None = Field(default=None, max_length=255)
    args: list[str] = Field(default_factory=list)
    url: str | None = None
    env: dict[str, str] = Field(default_factory=dict)
    headers: dict[str, str] = Field(default_factory=dict)
    enabled: bool = True
    tool_mode: Literal["read", "write"] = "write"


class McpServerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    transport: McpTransport | None = None
    command: str | None = None
    args: list[str] | None = None
    url: str | None = None
    env: dict[str, str] | None = None
    headers: dict[str, str] | None = None
    enabled: bool | None = None
    tool_mode: Literal["read", "write"] | None = None


class McpToolSummary(BaseModel):
    name: str
    namespaced_name: str
    description: str = ""
    mode: Literal["read", "write"] = "write"


class McpServerResponse(BaseModel):
    id: str
    name: str
    slug: str
    transport: McpTransport
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    url: str | None = None
    has_secrets: bool = False
    secret_keys: list[str] = Field(default_factory=list)
    enabled: bool = True
    tool_mode: Literal["read", "write"] = "write"
    tools: list[McpToolSummary] = Field(default_factory=list)
    last_status: str = "idle"
    last_error: str | None = None
    created_at: str
    updated_at: str


class ChatBotPreset(BaseModel):
    id: str
    name: str
    icon: str = "bot"
    description: str = ""
    system_prompt: str
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    starter_prompts: list[str] = Field(default_factory=list)
    is_builtin: bool = True


class ChatBotPresetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    description: str | None = Field(default=None, max_length=200)
    system_prompt: str | None = Field(default=None, min_length=1)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    starter_prompts: list[str] | None = None


# --- Phase 5: Lightweight K12 Study Companion ---
StudyStage = Literal["primary", "junior"]
StudyDifficulty = Literal["basic", "standard", "challenge"]
StudyErrorReason = Literal["concept", "careless", "calculation", "reading", "method"]
StudyMasteryStatus = Literal["unmastered", "reviewing", "mastered"]
StudyTutorMode = Literal["guide", "parent"]


class StudyProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    stage: StudyStage = "primary"
    grade: str = Field(default="小学五年级", min_length=1, max_length=64)
    subjects: list[str] = Field(default_factory=lambda: ["语文", "数学", "英语"])
    materials_dir: str | None = None
    is_active: bool = True


class StudyProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    stage: StudyStage | None = None
    grade: str | None = Field(default=None, min_length=1, max_length=64)
    subjects: list[str] | None = None
    materials_dir: str | None = None
    is_active: bool | None = None


class StudyProfileResponse(BaseModel):
    id: str
    name: str
    stage: str
    grade: str
    subjects: list[str] = Field(default_factory=list)
    materials_dir: str
    is_custom_dir: bool = False
    is_active: bool = True
    created_at: str
    updated_at: str


class StudyMaterialResponse(BaseModel):
    id: str
    profile_id: str | None = None
    subject: str
    title: str
    rel_path: str
    file_ext: str
    file_size: int = 0
    page_count: int | None = None
    summary: str | None = None
    topics: list[str] = Field(default_factory=list)
    parse_status: str = "ok"
    parse_error: str | None = None
    text_length: int = 0
    extracted_text: str | None = None
    created_at: str
    updated_at: str


class StudyScanResponse(BaseModel):
    materials_dir: str
    scanned: int = 0
    added: int = 0
    updated: int = 0
    removed: int = 0
    parsed: int = 0
    pending_count: int = 0
    errors: list[str] = Field(default_factory=list)


class StudyBatchParseRequest(BaseModel):
    profile_id: str | None = None
    subject: str | None = None
    material_ids: list[str] = Field(default_factory=list)
    limit: int = Field(default=5, ge=1, le=20)
    force: bool = False


class StudyBatchParseResponse(BaseModel):
    processed: int = 0
    succeeded: int = 0
    empty_scanned: int = 0
    failed: int = 0
    remaining_pending: int = 0
    items: list[StudyMaterialResponse] = Field(default_factory=list)


class StudyQuizQuestion(BaseModel):
    index: int
    type: str = "解答题"
    stem: str
    options: list[str] = Field(default_factory=list)
    answer: str = ""
    explanation: str = ""
    source_ref: str = ""
    knowledge_point: str = "综合考点"
    diagram_svg: str | None = None
    source_material_id: str | None = None
    source_page: int | None = None
    user_result: Literal["unanswered", "correct", "wrong"] = "unanswered"
    error_reason: StudyErrorReason | None = None
    student_answer: str | None = None


class StudyQuizGenerateRequest(BaseModel):
    profile_id: str | None = None
    subject: str = Field(min_length=1, max_length=64)
    material_ids: list[str] = Field(default_factory=list)
    question_count: int = Field(default=5, ge=1, le=15)
    difficulty: StudyDifficulty = "standard"
    include_mistakes: bool = True
    focus_note: str | None = None


class StudyQuizGradeItem(BaseModel):
    index: int
    user_result: Literal["unanswered", "correct", "wrong"]
    error_reason: StudyErrorReason | None = None
    student_answer: str | None = None


class StudyQuizGradeRequest(BaseModel):
    results: list[StudyQuizGradeItem]
    auto_record_mistakes: bool = True
    create_review_reminder: bool = False


class StudyQuizAutoGradeAnswer(BaseModel):
    index: int
    student_answer: str = ""


class StudyQuizAutoGradeRequest(BaseModel):
    answers: list[StudyQuizAutoGradeAnswer]


class StudyQuizAutoGradeItem(BaseModel):
    index: int
    user_result: Literal["unanswered", "correct", "wrong"]
    error_reason: StudyErrorReason | None = None
    feedback: str | None = None


class StudyQuizAutoGradeResponse(BaseModel):
    items: list[StudyQuizAutoGradeItem] = Field(default_factory=list)
    graded_by_llm: bool = False
    model_used: str | None = None


class StudyQuizResponse(BaseModel):
    id: str
    profile_id: str
    subject: str
    title: str
    difficulty: str
    used_mistakes: bool = True
    source_material_ids: list[str] = Field(default_factory=list)
    source_titles: list[str] = Field(default_factory=list)
    questions: list[StudyQuizQuestion] = Field(default_factory=list)
    total_count: int = 0
    correct_count: int = 0
    wrong_count: int = 0
    status: str = "draft"
    obsidian_note_id: str | None = None
    generated_by_llm: bool = True
    created_at: str
    updated_at: str


class StudyMistakeCreate(BaseModel):
    profile_id: str | None = None
    subject: str = Field(min_length=1, max_length=64)
    knowledge_point: str = Field(default="综合考点", max_length=128)
    error_reason: StudyErrorReason = "concept"
    question_text: str = Field(min_length=1)
    student_answer: str | None = None
    correct_answer: str | None = None
    analysis: str | None = None
    source_ref: str | None = None
    create_reminder: bool = False


class StudyMistakeUpdate(BaseModel):
    subject: str | None = None
    knowledge_point: str | None = None
    error_reason: StudyErrorReason | None = None
    question_text: str | None = None
    student_answer: str | None = None
    correct_answer: str | None = None
    analysis: str | None = None
    source_ref: str | None = None
    mastery_status: StudyMasteryStatus | None = None


class StudyMistakeReviewRequest(BaseModel):
    passed: bool
    create_reminder: bool = False


class StudyMistakeResponse(BaseModel):
    id: str
    profile_id: str
    subject: str
    knowledge_point: str
    error_reason: str
    question_text: str
    student_answer: str | None = None
    correct_answer: str | None = None
    analysis: str | None = None
    source_ref: str | None = None
    mastery_status: str
    review_count: int = 0
    next_review_at: str | None = None
    reminder_id: str | None = None
    created_at: str
    updated_at: str


class StudyTutorRequest(BaseModel):
    profile_id: str | None = None
    subject: str = Field(default="数学", min_length=1, max_length=64)
    mode: StudyTutorMode = "guide"
    question: str = Field(min_length=1)
    student_attempt: str | None = None
    material_ids: list[str] = Field(default_factory=list)


class StudyTutorResponse(BaseModel):
    mode: StudyTutorMode
    subject: str
    grade: str
    answer_summary: str
    guidance_steps: list[str] = Field(default_factory=list)
    guiding_question: str | None = None
    parent_teaching_tip: str | None = None
    knowledge_point: str = "综合考点"
    suggested_error_reason: StudyErrorReason = "concept"
    referenced_materials: list[str] = Field(default_factory=list)
    generated_by_llm: bool = True
    model_used: str | None = None
    failover_note: str | None = None


class StudyTutorExtractResponse(BaseModel):
    filename: str
    file_ext: str
    ocr_engine: str
    extracted_text: str
    warning: str | None = None


class StudyOverviewResponse(BaseModel):
    active_profile: StudyProfileResponse
    materials_count: int = 0
    materials_by_subject: dict[str, int] = Field(default_factory=dict)
    quizzes_count: int = 0
    unmastered_mistakes: int = 0
    due_review_mistakes: int = 0
    weak_points: list[dict[str, Any]] = Field(default_factory=list)


# --- v0.3.0 Web Search & Reading (P0-2) ---


class WebSearchProviderStatus(BaseModel):
    id: str
    label: str
    description: str
    requires_key: bool = False
    configured: bool = False
    key_preview: str | None = None


class WebSearchConfigResponse(BaseModel):
    provider: str = "auto"
    searxng_url: str = ""
    max_results: int = 5
    fetch_timeout_s: float = 15.0
    max_page_chars: int = 10000
    providers: list[WebSearchProviderStatus] = Field(default_factory=list)


class WebSearchConfigUpdate(BaseModel):
    provider: Literal[
        "auto",
        "baidu",
        "bocha",
        "zhipu",
        "tavily",
        "brave",
        "searxng",
        "bing_cn",
        "bing_rss",
        "duckduckgo",
    ] | None = None
    searxng_url: str | None = None
    max_results: int | None = Field(default=None, ge=1, le=10)
    fetch_timeout_s: float | None = Field(default=None, ge=5.0, le=45.0)
    max_page_chars: int | None = Field(default=None, ge=1500, le=30000)
    api_keys: dict[str, str | None] | None = None


class WebSearchTestRequest(BaseModel):
    query: str = Field(default="Hyperman AI workbench", min_length=1, max_length=200)
    max_results: int = Field(default=3, ge=1, le=10)
    provider: str | None = None


# --- v0.3.0 Personal Routines / Scheduled AI Automations (P0-1) ---


class RoutineCreate(BaseModel):
    kind: Literal["ai_agent", "system_morning_brief"] = "ai_agent"
    name: str = Field(min_length=1, max_length=160)
    description: str | None = None
    prompt: str = Field(min_length=1)
    cron_expr: str = Field(min_length=9, max_length=128)
    timezone: str | None = None
    enabled: bool = True
    allow_write_tools: bool = False
    allowed_write_tools: list[str] = Field(default_factory=list)
    channels: list[str] = Field(default_factory=lambda: ["desktop"])
    obsidian_subdir: str = Field(default="Routines", max_length=100)
    provider_id: str | None = None
    model: str | None = None
    max_steps: int = Field(default=5, ge=1, le=8)


class RoutineUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = None
    prompt: str | None = Field(default=None, min_length=1)
    cron_expr: str | None = Field(default=None, min_length=9, max_length=128)
    timezone: str | None = None
    enabled: bool | None = None
    allow_write_tools: bool | None = None
    allowed_write_tools: list[str] | None = None
    channels: list[str] | None = None
    obsidian_subdir: str | None = Field(default=None, max_length=100)
    provider_id: str | None = None
    model: str | None = None
    max_steps: int | None = Field(default=None, ge=1, le=8)


class RoutineResponse(BaseModel):
    id: str
    kind: Literal["ai_agent", "system_morning_brief"] = "ai_agent"
    name: str
    description: str | None = None
    prompt: str
    cron_expr: str
    timezone: str
    enabled: bool
    allow_write_tools: bool = False
    allowed_write_tools: list[str] = Field(default_factory=list)
    channels: list[str] = Field(default_factory=list)
    obsidian_subdir: str = "Routines"
    provider_id: str | None = None
    model: str | None = None
    max_steps: int = 5
    last_run_at: str | None = None
    last_status: str | None = None
    last_summary: str | None = None
    next_run_at: str | None = None
    created_at: str
    updated_at: str


class RoutineRunRequest(BaseModel):
    dry_run: bool = True


class RoutineRunResponse(BaseModel):
    id: str
    routine_id: str
    trigger_source: str
    status: str
    output_text: str = ""
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    delivery_results: dict[str, Any] = Field(default_factory=dict)
    provider_name: str | None = None
    model: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    duration_ms: int | None = None
    error_message: str | None = None
    created_at: str


class RoutineParseRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=1000)


class RoutineParseResponse(BaseModel):
    name: str
    description: str
    prompt: str
    cron_expr: str
    timezone: str
    channels: list[str] = Field(default_factory=list)
    obsidian_subdir: str = "Routines"
    allow_write_tools: bool = False
    allowed_write_tools: list[str] = Field(default_factory=list)
    parsed_by_llm: bool = False


class RoutineTemplateItem(BaseModel):
    id: str
    name: str
    description: str
    prompt: str
    cron_expr: str
    channels: list[str] = Field(default_factory=list)
    obsidian_subdir: str = "Routines"
    allow_write_tools: bool = False
    allowed_write_tools: list[str] = Field(default_factory=list)


# --- v0.3.0 P1-2: Personal Skills / Slash Commands ---


class PersonalSkillCreate(BaseModel):
    slug: str | None = Field(default=None, max_length=80)
    name: str = Field(min_length=1, max_length=128)
    description: str | None = None
    category: str = Field(default="general", max_length=32)
    prompt_template: str = Field(min_length=1)
    recommended_tools: list[str] = Field(default_factory=list)
    enabled: bool = True


class PersonalSkillUpdate(BaseModel):
    slug: str | None = Field(default=None, max_length=80)
    name: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = None
    category: str | None = Field(default=None, max_length=32)
    prompt_template: str | None = Field(default=None, min_length=1)
    recommended_tools: list[str] | None = None
    enabled: bool | None = None


class PersonalSkillResponse(BaseModel):
    id: str
    slug: str
    name: str
    description: str | None = None
    category: str = "general"
    prompt_template: str
    recommended_tools: list[str] = Field(default_factory=list)
    is_builtin: bool = False
    enabled: bool = True
    obsidian_note_id: str | None = None
    created_at: str
    updated_at: str


class ChatToSkillRequest(BaseModel):
    save: bool = False


class ChatToSkillDraft(BaseModel):
    name: str
    slug: str
    description: str | None = None
    category: str = "general"
    prompt_template: str
    recommended_tools: list[str] = Field(default_factory=list)


class ChatToSkillResponse(BaseModel):
    saved: bool = False
    generated_by_llm: bool = False
    draft: ChatToSkillDraft
    skill: PersonalSkillResponse | None = None


# --- v0.3.0 P1-4: Speech-to-Text (STT) ---


class SpeechConfigResponse(BaseModel):
    mode: Literal["auto", "openai_whisper", "local_whisper"] = "auto"
    provider_id: str | None = None
    api_base: str = ""
    model: str = "whisper-1"
    language: str = "zh"
    has_api_key: bool = False
    key_preview: str | None = None
    whisper_api_ready: bool = False
    local_whisper_available: bool = False
    local_whisper_engine: str | None = None
    ffmpeg_available: bool = False


class SpeechConfigUpdate(BaseModel):
    mode: Literal["auto", "openai_whisper", "local_whisper"] | None = None
    provider_id: str | None = None
    api_base: str | None = None
    model: str | None = None
    language: str | None = None
    api_key: str | None = None


class SpeechTranscribeResponse(BaseModel):
    ok: bool
    text: str = ""
    engine: str = "none"
    model: str | None = None
    duration_ms: int = 0
    error: str | None = None
