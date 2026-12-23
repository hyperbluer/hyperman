export type ModuleId =
  | "today"
  | "chat"
  | "plugins"
  | "llm"
  | "study"
  | "inbox"
  | "todos"
  | "reminders"
  | "investing"
  | "business"
  | "agents"
  | "software"
  | "toolbox"
  | "costs"
  | "obsidian"
  | "settings"
  | "about";

export type UiLocale = "zh-CN" | "en-US" | "zh-TW";
export type UiTheme = "default" | "light" | "scifi" | "cozy";
export type WorkspacePresetId = "all" | "work" | "invest" | "family" | "dev" | "custom";

export interface HealthResponse {
  status: string;
  version: string;
  sqlite_status: string;
  obsidian_vault_configured: boolean;
  obsidian_watcher_active: boolean;
  obsidian_doc_count: number;
  obsidian_app_installed?: boolean;
  obsidian_download_url?: string;
  last_backup_at: string | null;
  last_backup_status: string | null;
}

export interface ReleaseDownloadInfo {
  available: boolean;
  label: string;
  filename: string;
  size?: string | null;
  url: string;
  mirror_url?: string | null;
}

export interface UpdateCheckResponse {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  released_at: string;
  summary: Partial<Record<UiLocale, string>> | string;
  website_url: string;
  repo_url: string;
  changelog_url: string;
  platform_key: "macos_arm64" | "macos_x64" | "windows_x64" | string;
  download_url: string;
  downloads: Partial<Record<"macos_arm64" | "macos_x64" | "windows_x64", ReleaseDownloadInfo>>;
  checked_at: string;
  online: boolean;
}

export interface InboxItem {
  id: string;
  source: "desktop_quick" | "ios_pwa" | "ios_shortcut" | "clipboard";
  content_type: "text" | "url" | "image" | "voice_transcript";
  raw_content: string;
  ai_summary: string | null;
  ai_suggested_type: string | null;
  ai_suggested_payload: Record<string, unknown> | null;
  status: "pending" | "processed" | "archived";
  converted_entity_type: string | null;
  converted_entity_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TodoItem {
  id: string;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "done" | "cancelled";
  priority: number;
  due_at: string | null;
  remind_at: string | null;
  rrule: string | null;
  tags: string[];
  linked_domain: string | null;
  linked_entity_id: string | null;
  obsidian_note_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PushChannelConfigItem {
  id: string;
  name_zh: string;
  name_en: string;
  enabled: boolean;
  configured: boolean;
  status_text_zh: string;
  status_text_en: string;
}

export interface PushRuleConfigItem {
  id: string;
  name_zh: string;
  name_en: string;
  cycle_zh: string;
  cycle_en: string;
  desc_zh: string;
  desc_en: string;
  enabled: boolean;
  channels: string[];
}

export interface PushConfigResponse {
  channels: PushChannelConfigItem[];
  rules: PushRuleConfigItem[];
}

export interface ReminderItem {
  id: string;
  title: string;
  body: string | null;
  trigger_type: "once" | "cron" | "condition";
  trigger_at: string | null;
  cron_expr: string | null;
  severity: "silent" | "normal" | "critical";
  deep_link: string | null;
  status: "active" | "fired" | "snoozed" | "disabled";
  last_fired_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ObsidianTreeNode {
  name: string;
  path: string;
  is_dir: boolean;
  doc_id: string | null;
  doc_type: string | null;
  doc_count: number;
  children: ObsidianTreeNode[];
}

export interface ObsidianTreeResponse {
  vault_configured: boolean;
  vault_path?: string;
  managed_prefix?: string;
  folders?: string[];
  total_docs: number;
  tree: ObsidianTreeNode[];
}

export interface ObsidianFolderResponse {
  path: string;
  rel_path: string;
  created: boolean;
}

export interface ObsidianInitLocalResponse {
  vault_path: string;
  managed_path: string;
  indexed: number;
  created_welcome: boolean;
}

export interface ObsidianDocDetail {
  id: string;
  rel_path: string;
  doc_type: string;
  title: string;
  tags: string[];
  frontmatter: Record<string, unknown>;
  body: string;
  updated_at: string;
}

export interface SearchResultItem {
  kind:
    | "todo"
    | "inbox"
    | "obsidian"
    | "invest_asset"
    | "biz_project"
    | "biz_contact"
    | "software"
    | "agent_session";
  id: string;
  title: string;
  snippet: string | null;
  meta: Record<string, unknown>;
}

export interface SearchResponse {
  query: string;
  todos: SearchResultItem[];
  inbox: SearchResultItem[];
  obsidian_docs: SearchResultItem[];
  invest_assets: SearchResultItem[];
  biz_projects: SearchResultItem[];
  biz_contacts: SearchResultItem[];
  software_items: SearchResultItem[];
  agent_sessions: SearchResultItem[];
}

export interface SettingsPayload {
  obsidian_vault_path: string;
  obsidian_managed_prefix: string;
  bark_url: string;
  tailscale_base_url: string;
  backup_git_enabled: boolean;
  obsidian_vault_git_ready?: boolean;
  obsidian_vault_git_remote?: string | null;
  telemetry_enabled?: boolean;
  ui_locale?: UiLocale;
  ui_theme?: UiTheme;
  workspace_preset?: WorkspacePresetId;
  hidden_modules?: ModuleId[];
}

export interface PairingInfo {
  pairing_url: string;
  pairing_qr_svg?: string | null;
  local_url: string;
  lan_ip: string | null;
  lan_url: string | null;
  token_preview: string;
  ios_shortcut_endpoint: string;
}

export interface WeChatClawBotStatus {
  status: "disconnected" | "connected" | "expired";
  enabled: boolean;
  desensitized_push: boolean;
  ilink_bot_id: string | null;
  ilink_user_id: string | null;
  has_context_token: boolean;
  polling_active: boolean;
  last_user_msg_at: string | null;
  last_error: string | null;
}

export interface WeChatQrPayload {
  qrcode: string;
  qrcode_url: string;
  qrcode_svg: string;
}

export interface BackupLogItem {
  id: string;
  backup_type: string;
  status: string;
  detail: string | null;
  created_at: string;
}

export interface BackupSnapshotItem {
  filename: string;
  size_bytes: number;
  size_kb: number;
  created_at: string;
}

export interface BackupRestoreResponse {
  ok: boolean;
  restored_from: string;
  pre_restore_backup: string;
  detail: string;
}

// --- Phase 2: Investing ---
export type InvestMarket =
  | "CN_A"
  | "HK"
  | "US"
  | "INDEX"
  | "SECTOR"
  | "ETF"
  | "FUND"
  | "GOLD"
  | "FUTURES"
  | "CRYPTO";

export interface AlertRule {
  rule_type: "price_above" | "price_below" | "pct_change_above" | "pct_change_below";
  threshold: number;
  note?: string | null;
  enabled: boolean;
}

export interface InvestAsset {
  id: string;
  market: InvestMarket;
  symbol: string;
  name: string;
  group_type: "holding" | "watchlist" | "sector_track";
  sector_tags: string[];
  core_thesis: string | null;
  alert_rules: AlertRule[];
  obsidian_note_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface QuoteItem {
  asset_id: string;
  market: string;
  symbol: string;
  name: string;
  price: number | null;
  change_pct: number | null;
  change_amount: number | null;
  volume: number | null;
  currency?: string | null;
  pe_ttm?: number | null;
  pb?: number | null;
  market_cap_yi?: number | null;
  source: string;
  updated_at: string;
}

export interface StockBusinessSegment {
  name: string;
  revenue_yi: number | null;
  revenue_ratio: number | null;
  gross_margin: number | null;
}

export interface StockShareholderPoint {
  end_date: string;
  holder_count: number | null;
  change_pct: number | null;
  avg_shares: number | null;
  avg_hold_amt: number | null;
  concentration: string | null;
}

export interface StockQuarterFinancial {
  quarter: string;
  report_date: string;
  revenue_yi: number | null;
  revenue_yoy: number | null;
  net_profit_yi: number | null;
  net_profit_yoy: number | null;
  eps: number | null;
  gross_margin: number | null;
  net_margin: number | null;
  roe: number | null;
}

export interface StockNewsItem {
  title: string;
  published_at: string | null;
  source: string;
  category: string | null;
  url: string | null;
  sentiment: string | null;
  summary: string | null;
}

export interface StockBrokerForecast {
  org_name: string;
  rating: string | null;
  researcher: string | null;
  publish_date: string | null;
  target_price: number | null;
  target_price_low: number | null;
  eps_this_year: number | null;
  eps_next_year: number | null;
  title: string;
  url: string | null;
}

export interface StockForecastSummary {
  period_label: string | null;
  consensus_rating: string | null;
  org_count: number;
  buy_count: number;
  add_count: number;
  neutral_count: number;
  reduce_count: number;
  sell_count: number;
  target_price_low: number | null;
  target_price_avg: number | null;
  target_price_high: number | null;
  target_price_count: number;
  upside_pct: number | null;
}

export interface StockCompanyInfo {
  company_name: string | null;
  company_name_en: string | null;
  industry: string | null;
  region: string | null;
  listing_date: string | null;
  chairman: string | null;
  legal_person: string | null;
  website: string | null;
  profile: string | null;
  main_business: string | null;
  business_scope: string | null;
}

export interface StockProfileData {
  asset_id: string;
  market: string;
  symbol: string;
  name: string;
  currency: string;
  price: number | null;
  change_pct: number | null;
  change_amount: number | null;
  day_high: number | null;
  day_low: number | null;
  prev_close: number | null;
  volume: number | null;
  turnover_rate: number | null;
  total_market_cap_yi: number | null;
  float_market_cap_yi: number | null;
  pe_ttm: number | null;
  pe_dynamic: number | null;
  pb: number | null;
  quote_source: string;
  company: StockCompanyInfo;
  business_segments: StockBusinessSegment[];
  shareholders: StockShareholderPoint | null;
  shareholder_history: StockShareholderPoint[];
  quarterly_financials: StockQuarterFinancial[];
  concepts: string[];
  related_news: StockNewsItem[];
  forecast_summary: StockForecastSummary;
  broker_forecasts: StockBrokerForecast[];
  fetched_at: string;
  notes: string[];
}

export interface InvestSearchItem {
  market: InvestMarket;
  symbol: string;
  name: string;
  pinyin: string | null;
  security_type: string | null;
  source: string;
}

export interface InvestThesisSuggestResult {
  core_thesis: string;
  suggested_tags: string[];
  generated_by_llm: boolean;
  model_used: string | null;
}

export interface InvestEvent {
  id: string;
  source: string;
  external_id: string | null;
  title: string;
  content: string;
  published_at: string;
  matched_asset_ids: string[];
  sentiment: "bullish" | "bearish" | "neutral" | null;
  relevance_score: number;
  ai_impact_analysis: string | null;
  notified: boolean;
  created_at: string;
}

export interface InvestEventPage {
  total: number;
  page: number;
  page_size: number;
  items: InvestEvent[];
}

export interface InvestPlan {
  id: string;
  asset_id: string;
  asset_symbol: string | null;
  asset_name: string | null;
  direction: "buy" | "add" | "reduce" | "sell" | "observe";
  entry_logic: string;
  catalyst: string | null;
  stop_loss_rule: string | null;
  target_rule: string | null;
  review_due_at: string | null;
  status: "planned" | "executed" | "reviewed" | "cancelled";
  review_note: string | null;
  obsidian_note_id: string | null;
  created_at: string;
  updated_at: string;
}

// --- Phase 2: Business & CRM ---
export type BizStage = "idea" | "research" | "validating" | "active" | "paused" | "archived";

export interface BizProject {
  id: string;
  title: string;
  stage: BizStage;
  pain_point: string | null;
  monetization_model: string | null;
  estimated_cost: number;
  actual_revenue: number;
  local_repo_path: string | null;
  obsidian_note_id: string | null;
  next_action: string | null;
  created_at: string;
  updated_at: string;
}

export interface BizContact {
  id: string;
  name: string;
  role_or_company: string | null;
  contact_channel: string | null;
  linked_project_ids: string[];
  last_contact_at: string | null;
  next_followup_at: string | null;
  notes_summary: string | null;
  obsidian_note_id: string | null;
  created_at: string;
  updated_at: string;
}

// --- Phase 2: Daily Brief ---
export interface DailyBriefData {
  date: string;
  morning_brief: {
    generated_at?: string;
    stats?: {
      open_todos: number;
      focus_todos: number;
      pending_inbox: number;
      due_followups: number;
      tracked_assets: number;
      active_projects: number;
      running_agents?: number;
      waiting_approvals?: number;
      active_software?: number;
      active_reminders?: number;
      ai_today_calls?: number;
      ai_month_tokens?: number;
      ai_quota_alert?: boolean;
      study_unmastered_mistakes?: number;
      study_due_mistakes?: number;
    };
    focus_todos?: Array<{
      id: string;
      title: string;
      priority: number;
      status: string;
      due_at: string | null;
    }>;
    due_followups?: Array<{
      id: string;
      name: string;
      role_or_company: string | null;
      next_followup_at: string | null;
      notes_summary: string | null;
    }>;
    due_invest_plans?: Array<{
      id: string;
      asset_symbol: string;
      asset_name: string;
      direction: string;
      entry_logic: string;
      review_due_at: string | null;
    }>;
    invest_catalysts?: Array<{
      id: string;
      source?: string;
      title: string;
      sentiment: string | null;
      relevance_score: number;
      ai_impact_analysis: string | null;
      published_at: string;
      created_at?: string;
    }>;
    active_projects?: Array<{
      id: string;
      title: string;
      stage: string;
      next_action: string | null;
      estimated_cost: number;
      actual_revenue: number;
    }>;
    agent_sessions?: Array<{
      id: string;
      provider: string;
      title: string;
      status: string;
      updated_at: string;
    }>;
    ai_summary?: {
      configured: boolean;
      provider_name: string | null;
      model: string | null;
      today_calls: number;
      today_tokens: number;
      month_tokens: number;
      month_cost_usd: number;
      monthly_token_limit: number;
      monthly_budget_usd: number;
      daily_call_limit: number;
      token_used_pct: number | null;
      budget_used_pct: number | null;
      daily_calls_used_pct: number | null;
      alert_triggered: boolean;
      usd_to_cny_rate: number;
      recent_conversations: Array<{
        id: string;
        title: string;
        model: string | null;
        message_count: number;
        updated_at: string;
      }>;
    };
    study_summary?: {
      profile_id: string;
      profile_name: string;
      grade: string;
      subjects: string[];
      materials_count: number;
      unmastered_mistakes: number;
      due_review_mistakes: number;
      weak_points: Array<{ subject: string; knowledge_point: string; count: number }>;
      due_mistakes: Array<{
        id: string;
        subject: string;
        knowledge_point: string;
        question_text: string;
        next_review_at: string | null;
      }>;
      recent_quizzes: Array<{
        id: string;
        subject: string;
        title: string;
        status: string;
        correct_count: number;
        total_count: number;
        created_at: string;
      }>;
    } | null;
  };
  evening_review_md: string | null;
  obsidian_note_id: string | null;
  created_at: string;
  updated_at: string;
}

// --- Phase 3: Dev Agent Hub ---
export type AgentProvider = "antigravity" | "codex" | "codebuddy" | "opencode";
export type AgentStatus = "idle" | "running" | "waiting_approval" | "done" | "failed";

export interface AgentPrereqItem {
  name: string;
  installed: boolean;
  detail: string | null;
}

export interface AgentProviderInfo {
  provider: AgentProvider;
  display_name: string;
  available: boolean;
  binary_path: string | null;
  version?: string | null;
  mode: string;
  missing_items?: string[];
  prerequisites?: AgentPrereqItem[];
  install_command?: string;
  auth_command?: string;
  check_command?: string;
  docs_url?: string;
  setup_steps?: string[];
  notes?: string;
}

export interface AgentSession {
  id: string;
  provider: AgentProvider;
  workspace_path: string;
  git_branch: string | null;
  title: string;
  status: AgentStatus;
  external_session_id: string | null;
  pending_approval: {
    prompt?: string;
    risk_flags?: string[];
    requested_at?: string;
  } | null;
  estimated_cost_usd: number;
  linked_project_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentAuditLog {
  id: string;
  session_id: string;
  event_type: string;
  summary: string;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface AgentGitDiff {
  session_id: string;
  workspace_path: string;
  is_git_repo: boolean;
  branch: string | null;
  changed_files: string[];
  unified_diff: string;
}

// --- Phase 3: Software Catalog ---
export type SoftwareCategory = "dev" | "ai" | "productivity" | "finance" | "ops";

export interface SoftwareItem {
  id: string;
  name: string;
  slug: string;
  category: SoftwareCategory;
  platforms: string[];
  status: "active" | "backup" | "deprecated";
  official_url: string | null;
  obsidian_note_id: string | null;
  account_identifier: string | null;
  auth_method: string | null;
  vault_uri: string | null;
  billing_cycle: "free" | "monthly" | "yearly" | "one_time";
  price_amount: number;
  price_currency: string;
  next_renewal_at: string | null;
  created_at: string;
  updated_at: string;
}

// --- Phase 3: Cost Ledger ---
export type CostCategory =
  | "software_sub"
  | "ai_api"
  | "business_expense"
  | "business_revenue";

export interface CostItem {
  id: string;
  category: CostCategory;
  title: string;
  amount: number;
  direction: "out" | "in";
  currency: string;
  occurred_at: string;
  linked_entity_type: string | null;
  linked_entity_id: string | null;
  note: string | null;
  created_at: string;
}

export interface CostSummary {
  currency: string;
  monthly_recurring_software: number;
  annualized_software: number;
  total_out: number;
  total_in: number;
  net_balance: number;
  by_category: Record<string, number>;
  upcoming_renewals: Array<{
    id: string;
    name: string;
    next_renewal_at: string;
    price_amount: number;
    price_currency: string;
    days_left: number;
  }>;
}

// --- Phase 4: Multi-Vendor LLM Config & Standalone AI Chat ---
export type LlmVendor =
  | "deepseek"
  | "glm"
  | "qianwen"
  | "chatgpt"
  | "gemini"
  | "claude"
  | "custom";

export type LlmProtocol = "openai_compatible" | "anthropic" | "gemini";

export interface LlmVendorPreset {
  vendor: LlmVendor;
  name: string;
  protocol: LlmProtocol;
  default_base_url: string;
  default_models: string[];
  default_model: string;
  api_key_placeholder: string;
  docs_url: string;
}

export interface LlmProvider {
  id: string;
  name: string;
  vendor: LlmVendor;
  protocol: LlmProtocol;
  base_url: string;
  models: string[];
  default_model: string;
  has_api_key: boolean;
  api_key_masked: string | null;
  is_enabled: boolean;
  is_default: boolean;
  extra: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface LlmTestResult {
  ok: boolean;
  provider_id: string;
  model: string;
  latency_ms: number;
  reply_preview: string | null;
  error: string | null;
}

export interface LlmModelsFetchResult {
  ok: boolean;
  models: string[];
  error: string | null;
}

export type LlmUsageFeature =
  | "chat"
  | "chat_compact"
  | "inbox_triage"
  | "clipper_summary"
  | "invest_analysis"
  | "study_quiz"
  | "study_tutor"
  | "study_vision"
  | "toolbox_translate"
  | "connectivity_test"
  | "internal";

export interface LlmQuotaConfig {
  monthly_token_limit: number;
  monthly_budget_usd: number;
  daily_call_limit: number;
  alert_threshold_pct: number;
  usd_to_cny_rate: number;
}

export interface LlmUsageTotals {
  calls: number;
  ok_calls: number;
  error_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface LlmQuotaStatus {
  token_used_pct: number | null;
  budget_used_pct: number | null;
  daily_calls_used_pct: number | null;
  alert_triggered: boolean;
}

export interface LlmFeatureUsageBreakdown {
  feature: string;
  calls: number;
  ok_calls: number;
  error_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  avg_latency_ms: number | null;
}

export interface LlmProviderUsageBreakdown {
  provider_id: string | null;
  provider_name: string;
  vendor: string | null;
  calls: number;
  total_tokens: number;
  estimated_cost_usd: number;
  month_tokens: number;
  month_cost_usd: number;
  quota_monthly_tokens: number;
  quota_monthly_usd: number;
}

export interface LlmModelUsageBreakdown {
  model: string;
  provider_name: string;
  calls: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface LlmDailyTrendPoint {
  date: string;
  calls: number;
  chat_calls: number;
  internal_calls: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export type LlmUsagePeriod = "today" | "yesterday" | "7d" | "30d" | "90d";

export interface LlmUsageSummary {
  period_days: number;
  period_key?: string;
  today: LlmUsageTotals;
  yesterday?: LlmUsageTotals;
  month: LlmUsageTotals;
  period: LlmUsageTotals;
  quota: LlmQuotaConfig;
  quota_status: LlmQuotaStatus;
  by_feature: LlmFeatureUsageBreakdown[];
  by_provider: LlmProviderUsageBreakdown[];
  by_model: LlmModelUsageBreakdown[];
  daily_trend: LlmDailyTrendPoint[];
}

export interface LlmUsageLogItem {
  id: string;
  feature: string;
  provider_id: string | null;
  provider_name: string | null;
  vendor: string | null;
  model: string | null;
  status: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  tokens_estimated: boolean;
  estimated_cost_usd: number;
  latency_ms: number | null;
  conversation_id: string | null;
  source_title: string | null;
  request_preview: string | null;
  response_preview: string | null;
  error_message: string | null;
  created_at: string;
}

export interface LlmUsageLogList {
  total: number;
  items: LlmUsageLogItem[];
}

export interface ActiveDefaultLlm {
  configured: boolean;
  source: "llm_provider" | "env_legacy" | "heuristic_only";
  provider_id: string | null;
  provider_name: string | null;
  vendor: string | null;
  model: string | null;
}

export interface LlmFailoverConfig {
  auto_failover: boolean;
  failover_in_chat: boolean;
  attempt_timeout_sec: number;
  cooldown_sec: number;
}

export interface LlmFailoverCandidate {
  provider_id: string | null;
  provider_name: string;
  vendor: string | null;
  model: string;
  is_default: boolean;
  is_alternate_model: boolean;
  cooled_down: boolean;
  cooldown_remaining_sec: number;
}

export interface LlmFailoverStatus {
  config: LlmFailoverConfig;
  candidates: LlmFailoverCandidate[];
}

export interface LlmFeatureRouteItem {
  feature: string;
  name_zh: string;
  name_en: string;
  desc_zh: string;
  desc_en: string;
  enabled: boolean;
  provider_id: string | null;
  model: string | null;
  effective_mode: "disabled" | "pinned" | "default" | "unconfigured";
  effective_provider_name: string | null;
  effective_model: string | null;
}

export interface LlmFeatureRouteUpdateEntry {
  feature: string;
  enabled: boolean;
  provider_id: string | null;
  model: string | null;
}

export interface DesktopConnectionStatus {
  mode: "local" | "remote";
  local_port: number;
  remote_url: string;
  remote_token: string;
  active_base_url: string;
  sidecar_available: boolean;
  sidecar_path: string | null;
  launchd_installed: boolean;
  daemon_running: boolean;
}

export interface ServerTestResult {
  ok: boolean;
  health_ok: boolean;
  auth_ok: boolean;
  version: string | null;
  detail: string;
}

export interface ChatConversation {
  id: string;
  title: string;
  provider_id: string | null;
  model: string | null;
  system_prompt: string | null;
  temperature: number;
  pinned: boolean;
  agent_enabled?: boolean;
  auto_approve_writes?: boolean;
  message_count: number;
  last_message_preview: string | null;
  context_summary?: string | null;
  summary_until_msg_id?: string | null;
  estimated_context_tokens?: number;
  created_at: string;
  updated_at: string;
}

export interface ChatToolCallRecord {
  id: string;
  name: string;
  label?: string;
  mode: "read" | "write";
  arguments: Record<string, unknown>;
  status: "running" | "awaiting_approval" | "ok" | "rejected" | "error";
  result?: Record<string, unknown> | null;
  duration_ms?: number | null;
  approval_id?: string | null;
}

export interface ChatImageInput {
  data_base64: string;
  mime_type: string;
  name?: string;
}

export interface ChatToolInfo {
  name: string;
  label: string;
  description: string;
  mode: "read" | "write";
  source?: string;
  enabled?: boolean;
}

export type McpTransport = "stdio" | "http";

export interface McpToolSummary {
  name: string;
  namespaced_name: string;
  description: string;
  mode: "read" | "write";
}

export interface McpServerItem {
  id: string;
  name: string;
  slug: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  url: string | null;
  has_secrets: boolean;
  secret_keys: string[];
  enabled: boolean;
  tool_mode: "read" | "write";
  tools: McpToolSummary[];
  last_status: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export type MemoryCategory = "profile" | "preference" | "rule" | "fact";

export interface UserMemory {
  id: string;
  category: MemoryCategory;
  content: string;
  tags: string[];
  importance: number;
  pinned: boolean;
  source_conv_id: string | null;
  access_count: number;
  last_accessed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemorySyncResult {
  ok: boolean;
  rel_path: string;
  doc_id: string;
  memory_count: number;
}

export interface MemoryEpisode {
  id: string;
  title: string;
  summary: string;
  decisions: string[];
  open_items: string[];
  tags: string[];
  source_conv_id: string | null;
  period_date: string;
  created_at: string;
  updated_at: string;
}

export interface HybridSearchResultItem {
  entity_type: "memory" | "episode" | "obsidian";
  entity_id: string;
  title: string;
  snippet: string;
  score: number;
  retrieval_mode: "hybrid" | "fts" | "vector";
  meta: Record<string, unknown>;
}

export interface HybridSearchResponse {
  query: string;
  used_vector: boolean;
  results: HybridSearchResultItem[];
}

export interface EmbeddingConfig {
  enabled: boolean;
  provider_id: string | null;
  model: string | null;
  indexed_vectors: number;
}

export interface ChatCompactResult {
  conversation_id: string;
  compacted: boolean;
  compacted_messages: number;
  kept_recent_messages: number;
  context_summary: string | null;
  summary_until_msg_id: string | null;
  estimated_context_tokens: number;
  used_llm: boolean;
  model_used: string | null;
}

export interface ChatBotPreset {
  id: string;
  name: string;
  icon: "graduation" | "trending" | "heart" | "bot" | string;
  description: string;
  system_prompt: string;
  temperature: number;
  starter_prompts: string[];
  is_builtin: boolean;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "system" | "user" | "assistant";
  content: string;
  reasoning_content: string | null;
  tool_calls?: ChatToolCallRecord[];
  provider_id: string | null;
  provider_name: string | null;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number | null;
  created_at: string;
}

// --- Phase 5: Lightweight K12 Study Companion ---
export type StudyStage = "primary" | "junior";
export type StudyDifficulty = "basic" | "standard" | "challenge";
export type StudyErrorReason = "concept" | "careless" | "calculation" | "reading" | "method";
export type StudyMasteryStatus = "unmastered" | "reviewing" | "mastered";
export type StudyTutorMode = "guide" | "parent";

export interface StudyProfile {
  id: string;
  name: string;
  stage: StudyStage;
  grade: string;
  subjects: string[];
  materials_dir: string;
  is_custom_dir: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface StudyMaterial {
  id: string;
  profile_id: string | null;
  subject: string;
  title: string;
  rel_path: string;
  file_ext: string;
  file_size: number;
  page_count: number | null;
  summary: string | null;
  topics: string[];
  parse_status: string;
  parse_error: string | null;
  text_length: number;
  extracted_text: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudyScanResult {
  materials_dir: string;
  scanned: number;
  added: number;
  updated: number;
  removed: number;
  parsed: number;
  pending_count: number;
  errors: string[];
}

export interface StudyBatchParseResult {
  processed: number;
  succeeded: number;
  empty_scanned: number;
  failed: number;
  remaining_pending: number;
  items: StudyMaterial[];
}

export interface StudyQuizQuestion {
  index: number;
  type: string;
  stem: string;
  options: string[];
  answer: string;
  explanation: string;
  source_ref: string;
  knowledge_point: string;
  diagram_svg?: string | null;
  source_material_id?: string | null;
  source_page?: number | null;
  user_result: "unanswered" | "correct" | "wrong";
  error_reason: StudyErrorReason | null;
  student_answer: string | null;
}

export interface StudyQuiz {
  id: string;
  profile_id: string;
  subject: string;
  title: string;
  difficulty: StudyDifficulty;
  used_mistakes: boolean;
  source_material_ids: string[];
  source_titles: string[];
  questions: StudyQuizQuestion[];
  total_count: number;
  correct_count: number;
  wrong_count: number;
  status: string;
  obsidian_note_id: string | null;
  generated_by_llm: boolean;
  created_at: string;
  updated_at: string;
}

export interface StudyQuizAutoGradeResult {
  items: Array<{
    index: number;
    user_result: "unanswered" | "correct" | "wrong";
    error_reason: StudyErrorReason | null;
    feedback: string | null;
  }>;
  graded_by_llm: boolean;
  model_used: string | null;
}

export interface StudyMistake {
  id: string;
  profile_id: string;
  subject: string;
  knowledge_point: string;
  error_reason: StudyErrorReason;
  question_text: string;
  student_answer: string | null;
  correct_answer: string | null;
  analysis: string | null;
  source_ref: string | null;
  mastery_status: StudyMasteryStatus;
  review_count: number;
  next_review_at: string | null;
  reminder_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudyTutorResult {
  mode: StudyTutorMode;
  subject: string;
  grade: string;
  answer_summary: string;
  guidance_steps: string[];
  guiding_question: string | null;
  parent_teaching_tip: string | null;
  knowledge_point: string;
  suggested_error_reason: StudyErrorReason;
  referenced_materials: string[];
  generated_by_llm: boolean;
  model_used?: string | null;
  failover_note?: string | null;
}

export interface StudyTutorExtractResult {
  filename: string;
  file_ext: string;
  ocr_engine: string;
  extracted_text: string;
  warning: string | null;
}

export interface StudyOverview {
  active_profile: StudyProfile;
  materials_count: number;
  materials_by_subject: Record<string, number>;
  quizzes_count: number;
  unmastered_mistakes: number;
  due_review_mistakes: number;
  weak_points: Array<{ subject: string; knowledge_point: string; count: number }>;
}

// --- Toolbox Utilities ---
export interface ToolboxWeatherDaily {
  date: string;
  temp_min: number;
  temp_max: number;
  weather_code: number;
  condition_zh: string;
  condition_en: string;
  icon: string;
}

export interface ToolboxWeather {
  city: string;
  country: string;
  temperature_c: number;
  apparent_temperature_c: number;
  humidity_pct: number;
  wind_kmh: number;
  weather_code: number;
  condition_zh: string;
  condition_en: string;
  icon: string;
  daily: ToolboxWeatherDaily[];
  updated_at: string;
}

export interface ToolboxQrResult {
  svg_data_uri: string;
  text_length: number;
}

export interface ToolboxTranslateResult {
  translated_text: string;
  detected_source_lang: string;
  target_lang: string;
  engine: string;
  model: string | null;
}

// --- v0.3.0 Web Search & Reading ---
export type WebSearchProviderId =
  | "auto"
  | "baidu"
  | "bocha"
  | "zhipu"
  | "tavily"
  | "brave"
  | "searxng"
  | "bing_cn"
  | "bing_rss"
  | "duckduckgo";

export interface WebSearchProviderStatus {
  id: string;
  label: string;
  description: string;
  requires_key: boolean;
  configured: boolean;
  key_preview: string | null;
}

export interface WebSearchConfig {
  provider: WebSearchProviderId;
  searxng_url: string;
  max_results: number;
  fetch_timeout_s: number;
  max_page_chars: number;
  providers: WebSearchProviderStatus[];
}

export interface WebSearchSourceItem {
  index?: number;
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
  published_at?: string | null;
}

export interface WebSearchTestResult {
  ok: boolean;
  query: string;
  provider: string;
  latency_ms: number;
  count: number;
  results: WebSearchSourceItem[];
  sources: WebSearchSourceItem[];
  error?: string;
}

// --- v0.3.0 Personal Routines / Scheduled AI Automations ---
export type RoutineChannel = "desktop" | "wechat" | "bark" | "obsidian" | "brief";

export interface AgentRoutine {
  id: string;
  kind?: "ai_agent" | "system_morning_brief";
  name: string;
  description: string | null;
  prompt: string;
  cron_expr: string;
  timezone: string;
  enabled: boolean;
  allow_write_tools: boolean;
  allowed_write_tools: string[];
  channels: RoutineChannel[];
  obsidian_subdir: string;
  provider_id: string | null;
  model: string | null;
  max_steps: number;
  last_run_at: string | null;
  last_status: string | null;
  last_summary: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentRoutineRun {
  id: string;
  routine_id: string;
  trigger_source: "schedule" | "manual" | "dry_run" | string;
  status: "ok" | "error" | string;
  output_text: string;
  tool_calls: Array<{
    name: string;
    label?: string;
    mode?: string;
    arguments?: Record<string, unknown>;
    status?: string;
    duration_ms?: number;
    sources?: WebSearchSourceItem[];
  }>;
  delivery_results: Record<string, { ok?: boolean; detail?: string; doc_id?: string }>;
  provider_name: string | null;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  duration_ms: number | null;
  error_message: string | null;
  created_at: string;
}

export interface RoutineParseResult {
  name: string;
  description: string;
  prompt: string;
  cron_expr: string;
  timezone: string;
  channels: RoutineChannel[];
  obsidian_subdir: string;
  allow_write_tools: boolean;
  allowed_write_tools: string[];
  parsed_by_llm: boolean;
}

export interface RoutineTemplateItem {
  id: string;
  name: string;
  description: string;
  prompt: string;
  cron_expr: string;
  channels: RoutineChannel[];
  obsidian_subdir: string;
  allow_write_tools: boolean;
  allowed_write_tools: string[];
}

// --- v0.3.0 P1: Chat Docs, Knowledge RAG, Personal Skills, Speech STT, Global Quick Ask ---
export interface ChatDocAttachment {
  filename: string;
  content: string;
  char_count: number;
  truncated?: boolean;
  parser_engine?: string;
}

export interface ChatRagSource {
  index: number;
  doc_id: string;
  title: string;
  rel_path: string;
  retrieval_mode?: string;
}

export interface PersonalSkill {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string;
  prompt_template: string;
  recommended_tools: string[];
  is_builtin: boolean;
  enabled: boolean;
  obsidian_note_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatToSkillDraft {
  name: string;
  slug: string;
  description: string | null;
  category: string;
  prompt_template: string;
  recommended_tools: string[];
}

export interface ChatToSkillResult {
  saved: boolean;
  generated_by_llm: boolean;
  draft: ChatToSkillDraft;
  skill: PersonalSkill | null;
}

export interface SpeechConfig {
  mode: "auto" | "openai_whisper" | "local_whisper";
  provider_id: string | null;
  api_base: string;
  model: string;
  language: string;
  has_api_key: boolean;
  key_preview: string | null;
  whisper_api_ready: boolean;
  local_whisper_available: boolean;
  local_whisper_engine: string | null;
  ffmpeg_available: boolean;
}

export interface SpeechTranscribeResult {
  ok: boolean;
  text: string;
  engine: string;
  model?: string | null;
  duration_ms: number;
  error?: string | null;
}

export interface QuickAskEventPayload {
  id: number;
  mode: "selection" | "screenshot" | "voice";
  text?: string | null;
  image_base64?: string | null;
  mime_type?: string | null;
  hint?: string | null;
}
