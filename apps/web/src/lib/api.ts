import type {
  ActiveDefaultLlm,
  AgentAuditLog,
  AgentGitDiff,
  AgentProvider,
  AgentProviderInfo,
  AgentRoutine,
  AgentRoutineRun,
  AgentSession,
  AlertRule,
  BackupLogItem,
  BackupRestoreResponse,
  BackupSnapshotItem,
  BizContact,
  BizProject,
  BizStage,
  ChatBotPreset,
  ChatCompactResult,
  ChatConversation,
  ChatDocAttachment,
  ChatImageInput,
  ChatMessage,
  ChatRagSource,
  ChatToolCallRecord,
  ChatToolInfo,
  ChatToSkillResult,
  CostCategory,
  CostItem,
  CostSummary,
  DailyBriefData,
  DesktopConnectionStatus,
  EmbeddingConfig,
  HealthResponse,
  HybridSearchResponse,
  InboxItem,
  InvestAsset,
  InvestEvent,
  InvestEventPage,
  InvestPlan,
  InvestSearchItem,
  InvestThesisSuggestResult,
  LlmFailoverConfig,
  LlmFailoverStatus,
  LlmFeatureRouteItem,
  LlmFeatureRouteUpdateEntry,
  LlmModelsFetchResult,
  LlmProtocol,
  LlmProvider,
  LlmQuotaConfig,
  LlmTestResult,
  LlmUsageLogList,
  LlmUsageSummary,
  LlmVendor,
  LlmVendorPreset,
  McpServerItem,
  McpTransport,
  MemoryCategory,
  MemoryEpisode,
  MemorySyncResult,
  ModuleId,
  ObsidianDocDetail,
  ObsidianFolderResponse,
  ObsidianInitLocalResponse,
  ObsidianTreeResponse,
  PairingInfo,
  PersonalSkill,
  PushConfigResponse,
  QuoteItem,
  ReminderItem,
  RoutineChannel,
  RoutineParseResult,
  RoutineTemplateItem,
  SearchResponse,
  SettingsPayload,
  SoftwareCategory,
  SoftwareItem,
  SpeechConfig,
  SpeechTranscribeResult,
  UserMemory,
  StockProfileData,
  StudyBatchParseResult,
  StudyDifficulty,
  StudyErrorReason,
  StudyMaterial,
  StudyMistake,
  StudyOverview,
  StudyProfile,
  StudyQuiz,
  StudyQuizAutoGradeResult,
  StudyScanResult,
  StudyStage,
  StudyTutorExtractResult,
  StudyTutorMode,
  StudyTutorResult,
  TodoItem,
  ToolboxQrResult,
  ToolboxTranslateResult,
  ToolboxWeather,
  UiLocale,
  UiTheme,
  UpdateCheckResponse,
  WebSearchConfig,
  WebSearchProviderId,
  WebSearchTestResult,
  WeChatClawBotStatus,
  WeChatQrPayload,
  WorkspacePresetId,
} from "./types";

const TOKEN_STORAGE_KEY = "hyperman_auth_token";
const SERVER_URL_STORAGE_KEY = "hyperman_server_url";

declare global {
  interface Window {
    __TAURI__?: {
      event?: {
        listen?: <T = unknown>(
          event: string,
          handler: (event: { payload: T }) => void
        ) => Promise<() => void>;
      };
    };
    __TAURI_INTERNALS__?: {
      invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      transformCallback?: (callback: (payload: unknown) => void, once?: boolean) => number;
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export function getStoredServerUrl(): string {
  if (typeof window === "undefined") return "";
  return (window.localStorage.getItem(SERVER_URL_STORAGE_KEY) || "").trim().replace(/\/+$/, "");
}

export function setStoredServerUrl(url: string): void {
  if (typeof window === "undefined") return;
  const trimmed = url.trim().replace(/\/+$/, "");
  if (trimmed) {
    window.localStorage.setItem(SERVER_URL_STORAGE_KEY, trimmed);
  } else {
    window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  }
}

export function getApiBaseUrl(): string {
  if (isTauriRuntime()) {
    const custom = getStoredServerUrl();
    return custom || "http://127.0.0.1:18790";
  }
  return "";
}

export function getStoredToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_STORAGE_KEY) || "";
}

export function setStoredToken(token: string): void {
  if (typeof window === "undefined") return;
  const trimmed = token.trim();
  if (trimmed) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

/**
 * Resolve auth token in priority order:
 * 1) URL query ?token=... (used by iOS PWA pairing link & Home Screen start_url)
 * 2) Tauri native command `read_local_auth_token` (reads ~/.hyperman/auth.token)
 * 3) localStorage
 *
 * IMPORTANT for iOS Safari "Add to Home Screen":
 * iOS isolates Safari's localStorage from standalone Home Screen PWAs.
 * Therefore we ONLY strip `?token=` from the URL bar once inside standalone PWA
 * (or Tauri), keeping `?token=` intact in regular Safari so adding to Home Screen
 * preserves the token automatically.
 */
export async function bootstrapAuthToken(): Promise<string> {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get("token");
    if (urlToken) {
      setStoredToken(urlToken);
      if (isStandalonePwa() || isTauriRuntime()) {
        params.delete("token");
        const nextUrl =
          window.location.pathname +
          (params.toString() ? `?${params.toString()}` : "") +
          window.location.hash;
        window.history.replaceState({}, "", nextUrl);
      }
      return urlToken;
    }

    if (isTauriRuntime() && window.__TAURI_INTERNALS__?.invoke) {
      try {
        const conn = await window.__TAURI_INTERNALS__.invoke<DesktopConnectionStatus>(
          "get_desktop_connection_config"
        );
        if (conn) {
          if (conn.mode === "remote" && conn.remote_url) {
            setStoredServerUrl(conn.remote_url);
            if (conn.remote_token) {
              setStoredToken(conn.remote_token);
              return conn.remote_token;
            }
          } else {
            let finalBase = conn.active_base_url;
            if (!conn.daemon_running && conn.sidecar_available) {
              await window.__TAURI_INTERNALS__.invoke<boolean>("ensure_local_daemon");
              const refreshed = await window.__TAURI_INTERNALS__
                .invoke<DesktopConnectionStatus>("get_desktop_connection_config")
                .catch(() => null);
              if (refreshed?.active_base_url) {
                finalBase = refreshed.active_base_url;
              }
            }
            setStoredServerUrl(finalBase || "");
          }
        }
      } catch {
        // Fallback to direct local token read
      }

      try {
        const localToken = await window.__TAURI_INTERNALS__.invoke<string>(
          "read_local_auth_token"
        );
        if (localToken) {
          setStoredToken(localToken);
          return localToken;
        }
      } catch {
        // Fallback to stored token
      }
    }
  }
  return getStoredToken();
}

export async function invokeTauriCommand<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T | null> {
  if (!isTauriRuntime() || !window.__TAURI_INTERNALS__?.invoke) {
    return null;
  }
  return window.__TAURI_INTERNALS__.invoke<T>(cmd, args);
}

export async function listenTauriEvent<T = unknown>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (window.__TAURI__?.event?.listen) {
    return window.__TAURI__.event.listen<T>(eventName, (evt) => {
      handler(evt.payload);
    });
  }
  const internals = window.__TAURI_INTERNALS__;
  if (internals?.invoke && internals.transformCallback) {
    const callbackId = internals.transformCallback((raw: unknown) => {
      const evt = raw as { payload?: T };
      if (evt && "payload" in evt && evt.payload !== undefined) {
        handler(evt.payload);
      }
    });
    const eventId = await internals.invoke<number>("plugin:event|listen", {
      event: eventName,
      target: { kind: "Any" },
      handler: callbackId,
    });
    return () => {
      void internals
        .invoke?.("plugin:event|unlisten", { event: eventName, eventId })
        .catch(() => {});
    };
  }
  return () => {};
}

export function safeHttpUrl(url: string | null | undefined): string | null {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith("mailto:")) {
    const addr = trimmed.slice(7).trim();
    if (addr && !/[\s"'`<>|^]/.test(addr) && addr.includes("@")) {
      return `mailto:${addr}`;
    }
    return null;
  }
  return safeHttpUrl(trimmed);
}

export async function openExternalUrl(url: string): Promise<void> {
  const safe = safeExternalUrl(url);
  if (!safe) return;
  if (isTauriRuntime()) {
    try {
      await invokeTauriCommand("open_external_url", { url: safe });
      return;
    } catch {
      // Fallback to browser open only for already-validated URL
    }
  }
  if (safe.startsWith("mailto:")) {
    window.location.href = safe;
    return;
  }
  window.open(safe, "_blank", "noopener,noreferrer");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const signal =
    init.signal ?? (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(45_000) : undefined);

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
    signal,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthResponse>("/api/v1/health"),
  checkUpdates: (force = false) =>
    request<UpdateCheckResponse>(`/api/v1/system/update-check${force ? "?force=true" : ""}`),

  search: (q: string, scope = "all") =>
    request<SearchResponse>(
      `/api/v1/search?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(scope)}`
    ),

  // Inbox
  listInbox: (status = "pending") =>
    request<InboxItem[]>(`/api/v1/inbox?status=${encodeURIComponent(status)}`),
  createInbox: (payload: {
    source?: InboxItem["source"];
    content_type?: InboxItem["content_type"];
    raw_content: string;
    auto_triage?: boolean;
    async_triage?: boolean;
  }) =>
    request<InboxItem>("/api/v1/inbox", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateInbox: (
    id: string,
    payload: Partial<Pick<InboxItem, "raw_content" | "content_type" | "ai_summary" | "status">>
  ) =>
    request<InboxItem>(`/api/v1/inbox/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  convertInbox: (
    id: string,
    payload: {
      target_type:
        | "todo"
        | "obsidian_clipping"
        | "invest_event"
        | "biz_project"
        | "software"
        | "archive";
      title?: string;
      priority?: number;
      tags?: string[];
    }
  ) =>
    request<InboxItem>(`/api/v1/inbox/${id}/convert`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteInbox: (id: string) =>
    request<void>(`/api/v1/inbox/${id}`, { method: "DELETE" }),

  // Clipper
  clipUrl: (payload: { url: string; title?: string; tags?: string[] }) =>
    request<{ doc_id: string; rel_path: string; title: string; summary: string }>(
      "/api/v1/clipper",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  // Todos
  listTodos: (status = "all") =>
    request<TodoItem[]>(`/api/v1/todos?status=${encodeURIComponent(status)}`),
  createTodo: (payload: {
    title: string;
    description?: string;
    priority?: number;
    due_at?: string | null;
    remind_at?: string | null;
    enable_reminder?: boolean;
    rrule?: string | null;
    tags?: string[];
  }) =>
    request<TodoItem>("/api/v1/todos", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTodo: (
    id: string,
    payload: Partial<
      Pick<
        TodoItem,
        "title" | "description" | "status" | "priority" | "due_at" | "remind_at" | "rrule" | "tags"
      >
    > & { enable_reminder?: boolean }
  ) =>
    request<TodoItem>(`/api/v1/todos/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteTodo: (id: string) =>
    request<void>(`/api/v1/todos/${id}`, { method: "DELETE" }),

  // Reminders
  listReminders: () => request<ReminderItem[]>("/api/v1/reminders"),
  createReminder: (payload: {
    title: string;
    body?: string;
    trigger_type?: "once" | "cron" | "condition";
    trigger_at?: string | null;
    severity?: "silent" | "normal" | "critical";
    deep_link?: string;
  }) =>
    request<ReminderItem>("/api/v1/reminders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateReminder: (id: string, payload: Partial<ReminderItem>) =>
    request<ReminderItem>(`/api/v1/reminders/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteReminder: (id: string) =>
    request<void>(`/api/v1/reminders/${id}`, { method: "DELETE" }),
  getPushConfig: () => request<PushConfigResponse>("/api/v1/reminders/push-config"),
  updatePushConfig: (payload: {
    channels?: Record<string, boolean>;
    rules?: Record<string, boolean>;
  }) =>
    request<PushConfigResponse>("/api/v1/reminders/push-config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testPush: (payload?: { title?: string; body?: string; severity?: "normal" | "critical" }) =>
    request<{ status: string; channels: Record<string, { ok: boolean; detail: string }> }>(
      "/api/v1/reminders/test-push",
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      }
    ),

  // Obsidian / Local Markdown Vault
  obsidianTree: () => request<ObsidianTreeResponse>("/api/v1/obsidian/tree"),
  initLocalObsidianVault: (path?: string) =>
    request<ObsidianInitLocalResponse>("/api/v1/obsidian/init-local", {
      method: "POST",
      body: JSON.stringify(path ? { path } : {}),
    }),
  createObsidianDoc: (payload: {
    title: string;
    subdir?: string;
    body?: string;
    tags?: string[];
  }) =>
    request<ObsidianDocDetail>("/api/v1/obsidian/docs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  obsidianDoc: (id: string) => request<ObsidianDocDetail>(`/api/v1/obsidian/docs/${id}`),
  updateObsidianDoc: (
    id: string,
    payload: { title?: string; tags?: string[]; body?: string }
  ) =>
    request<ObsidianDocDetail>(`/api/v1/obsidian/docs/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteObsidianDoc: (id: string) =>
    request<void>(`/api/v1/obsidian/docs/${id}`, { method: "DELETE" }),
  createObsidianFolder: (path: string) =>
    request<ObsidianFolderResponse>("/api/v1/obsidian/folders", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  deleteObsidianFolder: (path: string, recursive = false) =>
    request<{ ok: boolean; path: string; rel_path: string; deleted_docs: number }>(
      `/api/v1/obsidian/folders?path=${encodeURIComponent(path)}&recursive=${recursive ? "true" : "false"}`,
      { method: "DELETE" }
    ),
  importObsidianDoc: async (
    file: File,
    opts?: { subdir?: string; title?: string; tags?: string }
  ): Promise<ObsidianDocDetail> => {
    const fd = new FormData();
    fd.append("file", file);
    if (opts?.subdir) fd.append("subdir", opts.subdir);
    if (opts?.title) fd.append("title", opts.title);
    if (opts?.tags) fd.append("tags", opts.tags);
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(`${getApiBaseUrl()}/api/v1/obsidian/docs/import`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return res.json() as Promise<ObsidianDocDetail>;
  },
  reindexObsidian: () =>
    request<{ status: string; indexed: number; removed: number }>(
      "/api/v1/obsidian/reindex",
      { method: "POST" }
    ),

  // Settings & Backup
  getSettings: () => request<SettingsPayload>("/api/v1/settings"),
  updateSettings: (payload: SettingsPayload) =>
    request<SettingsPayload>("/api/v1/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  patchUiPreferences: (payload: {
    ui_locale?: UiLocale;
    ui_theme?: UiTheme;
    workspace_preset?: WorkspacePresetId;
    hidden_modules?: ModuleId[];
  }) =>
    request<SettingsPayload>("/api/v1/settings/preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getPairingInfo: () => request<PairingInfo>("/api/v1/settings/pairing"),
  runBackup: () => request<BackupLogItem[]>("/api/v1/backup/run", { method: "POST" }),
  listBackupLogs: () => request<BackupLogItem[]>("/api/v1/backup/logs"),
  listBackupSnapshots: () => request<BackupSnapshotItem[]>("/api/v1/backup/snapshots"),
  downloadBackupSnapshotBlob: async (filename: string): Promise<Blob> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(
      `${getApiBaseUrl()}/api/v1/backup/snapshots/${encodeURIComponent(filename)}`,
      { headers }
    );
    if (!res.ok) {
      throw new Error(`下载快照失败 (HTTP ${res.status})`);
    }
    return res.blob();
  },
  restoreBackupSnapshot: (filename: string) =>
    request<BackupRestoreResponse>(
      `/api/v1/backup/restore/${encodeURIComponent(filename)}`,
      { method: "POST" }
    ),
  importBackupFile: async (file: File): Promise<BackupRestoreResponse> => {
    const fd = new FormData();
    fd.append("file", file);
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(`${getApiBaseUrl()}/api/v1/backup/import`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return res.json() as Promise<BackupRestoreResponse>;
  },

  // --- Phase 2: Daily Brief ---
  getTodayBrief: (refresh = true) =>
    request<DailyBriefData>(`/api/v1/brief/today?refresh=${refresh ? "true" : "false"}`, {
      cache: "no-store",
    }),
  refreshMorningBrief: () =>
    request<DailyBriefData>("/api/v1/brief/morning/refresh", { method: "POST" }),
  submitEveningReview: (payload: {
    biggest_win: string;
    key_lesson_or_blocker?: string;
    tomorrow_top_priority: string;
    extra_notes?: string;
    write_to_obsidian?: boolean;
  }) =>
    request<DailyBriefData>("/api/v1/brief/evening", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // --- Phase 2: Investing ---
  listInvestAssets: (groupType = "all", market = "all") =>
    request<InvestAsset[]>(
      `/api/v1/investing/assets?group_type=${encodeURIComponent(groupType)}&market=${encodeURIComponent(market)}`
    ),
  createInvestAsset: (payload: {
    market: InvestAsset["market"];
    symbol: string;
    name: string;
    group_type: InvestAsset["group_type"];
    sector_tags?: string[];
    core_thesis?: string;
    alert_rules?: AlertRule[];
  }) =>
    request<InvestAsset>("/api/v1/investing/assets", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateInvestAsset: (
    id: string,
    payload: Partial<
      Pick<InvestAsset, "name" | "group_type" | "sector_tags" | "core_thesis" | "alert_rules">
    >
  ) =>
    request<InvestAsset>(`/api/v1/investing/assets/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteInvestAsset: (id: string) =>
    request<void>(`/api/v1/investing/assets/${id}`, { method: "DELETE" }),
  getLiveQuotes: (checkAlerts = false) =>
    request<QuoteItem[]>(`/api/v1/investing/quotes?check_alerts=${checkAlerts ? "true" : "false"}`),
  getInvestAssetProfile: (id: string, refresh = false) =>
    request<StockProfileData>(
      `/api/v1/investing/assets/${id}/profile?refresh=${refresh ? "true" : "false"}`
    ),
  searchInvestSymbols: (q: string, market?: string) => {
    const qs = new URLSearchParams({ q });
    if (market && market !== "all") qs.set("market", market);
    return request<InvestSearchItem[]>(`/api/v1/investing/search?${qs.toString()}`);
  },
  suggestInvestThesis: (payload: {
    market: InvestAsset["market"];
    symbol: string;
    name?: string;
    sector_tags?: string[];
  }) =>
    request<InvestThesisSuggestResult>("/api/v1/investing/assets/suggest-thesis", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createAssetNote: (id: string) =>
    request<{ doc_id: string; rel_path: string }>(`/api/v1/investing/assets/${id}/note`, {
      method: "POST",
    }),

  listInvestEvents: (minScore = 0) =>
    request<InvestEvent[]>(`/api/v1/investing/events?min_score=${minScore}`),
  listInvestEventsPaged: (params?: {
    min_score?: number;
    source?: string;
    q?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.min_score) qs.set("min_score", String(params.min_score));
    if (params?.source && params.source !== "all") qs.set("source", params.source);
    if (params?.q && params.q.trim()) qs.set("q", params.q.trim());
    if (params?.page) qs.set("page", String(params.page));
    if (params?.page_size) qs.set("page_size", String(params.page_size));
    const query = qs.toString();
    return request<InvestEventPage>(
      `/api/v1/investing/events/paged${query ? `?${query}` : ""}`
    );
  },
  createInvestEvent: (payload: { title: string; content: string; source?: string }) =>
    request<InvestEvent>("/api/v1/investing/events", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncClsTelegraph: (sources = ["cls", "eastmoney", "ths"]) =>
    request<{
      fetched: number;
      created: number;
      high_relevance: number;
      by_source?: Record<string, { fetched: number; created: number; high_relevance: number }>;
    }>(
      `/api/v1/investing/events/sync?sources=${encodeURIComponent(sources.join(","))}`,
      { method: "POST" }
    ),

  listInvestPlans: (status = "all") =>
    request<InvestPlan[]>(`/api/v1/investing/plans?status=${encodeURIComponent(status)}`),
  createInvestPlan: (payload: {
    asset_id: string;
    direction: InvestPlan["direction"];
    entry_logic: string;
    catalyst?: string;
    stop_loss_rule?: string;
    target_rule?: string;
    review_due_at?: string | null;
  }) =>
    request<InvestPlan>("/api/v1/investing/plans", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateInvestPlan: (
    id: string,
    payload: Partial<
      Pick<
        InvestPlan,
        | "direction"
        | "status"
        | "review_note"
        | "review_due_at"
        | "entry_logic"
        | "catalyst"
        | "stop_loss_rule"
        | "target_rule"
      >
    >
  ) =>
    request<InvestPlan>(`/api/v1/investing/plans/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteInvestPlan: (id: string) =>
    request<void>(`/api/v1/investing/plans/${id}`, { method: "DELETE" }),
  archivePlanNote: (id: string) =>
    request<{ doc_id: string; rel_path: string }>(`/api/v1/investing/plans/${id}/archive-note`, {
      method: "POST",
    }),

  // --- Phase 2: Business & CRM ---
  listBizProjects: (stage = "all") =>
    request<BizProject[]>(`/api/v1/business/projects?stage=${encodeURIComponent(stage)}`),
  createBizProject: (payload: {
    title: string;
    stage?: BizStage;
    pain_point?: string;
    monetization_model?: string;
    estimated_cost?: number;
    actual_revenue?: number;
    local_repo_path?: string;
    next_action?: string;
  }) =>
    request<BizProject>("/api/v1/business/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateBizProject: (id: string, payload: Partial<BizProject>) =>
    request<BizProject>(`/api/v1/business/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteBizProject: (id: string) =>
    request<void>(`/api/v1/business/projects/${id}`, { method: "DELETE" }),
  createProjectNote: (id: string) =>
    request<{ doc_id: string; rel_path: string }>(`/api/v1/business/projects/${id}/note`, {
      method: "POST",
    }),

  listBizContacts: () => request<BizContact[]>("/api/v1/business/contacts"),
  createBizContact: (payload: {
    name: string;
    role_or_company?: string;
    contact_channel?: string;
    next_followup_at?: string | null;
    notes_summary?: string;
  }) =>
    request<BizContact>("/api/v1/business/contacts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateBizContact: (id: string, payload: Partial<BizContact>) =>
    request<BizContact>(`/api/v1/business/contacts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  markContactFollowupDone: (
    id: string,
    payload: { note_append?: string; next_followup_at?: string | null }
  ) =>
    request<BizContact>(`/api/v1/business/contacts/${id}/followup-done`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteBizContact: (id: string) =>
    request<void>(`/api/v1/business/contacts/${id}`, { method: "DELETE" }),

  // --- Phase 3: Dev Agent Hub ---
  listAgentProviders: () => request<AgentProviderInfo[]>("/api/v1/agents/providers"),
  listAgentSessions: () => request<AgentSession[]>("/api/v1/agents/sessions"),
  createAgentSession: (payload: {
    provider: AgentProvider;
    workspace_path: string;
    git_branch?: string;
    title: string;
    linked_project_id?: string;
  }) =>
    request<AgentSession>("/api/v1/agents/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteAgentSession: (id: string) =>
    request<void>(`/api/v1/agents/sessions/${id}`, { method: "DELETE" }),
  sendAgentPrompt: (
    id: string,
    payload: { prompt: string; require_approval?: boolean; dry_run?: boolean }
  ) =>
    request<AgentSession>(`/api/v1/agents/sessions/${id}/prompt`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  approveAgentSession: (id: string, payload: { decision: "allow" | "deny"; feedback?: string }) =>
    request<AgentSession>(`/api/v1/agents/sessions/${id}/approve`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  stopAgentSession: (id: string) =>
    request<AgentSession>(`/api/v1/agents/sessions/${id}/stop`, { method: "POST" }),
  listAgentLogs: (id: string) =>
    request<AgentAuditLog[]>(`/api/v1/agents/sessions/${id}/logs`),
  getAgentDiff: (id: string) => request<AgentGitDiff>(`/api/v1/agents/sessions/${id}/diff`),
  commitAgentDiff: (id: string, message: string) =>
    request<{ status: string; output: string }>(`/api/v1/agents/sessions/${id}/commit`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  exportAgentNote: (id: string) =>
    request<{ doc_id: string; rel_path: string }>(`/api/v1/agents/sessions/${id}/export-note`, {
      method: "POST",
    }),

  // --- Phase 3: Software Catalog ---
  listSoftware: (category = "all") =>
    request<SoftwareItem[]>(`/api/v1/software?category=${encodeURIComponent(category)}`),
  createSoftware: (payload: {
    name: string;
    category: SoftwareCategory;
    platforms?: string[];
    status?: SoftwareItem["status"];
    official_url?: string;
    account_identifier?: string;
    auth_method?: string;
    vault_uri?: string;
    billing_cycle?: SoftwareItem["billing_cycle"];
    price_amount?: number;
    price_currency?: string;
    next_renewal_at?: string | null;
  }) =>
    request<SoftwareItem>("/api/v1/software", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSoftware: (id: string, payload: Partial<SoftwareItem>) =>
    request<SoftwareItem>(`/api/v1/software/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSoftware: (id: string) =>
    request<void>(`/api/v1/software/${id}`, { method: "DELETE" }),
  createSoftwareNote: (id: string) =>
    request<{
      doc_id: string;
      rel_path: string;
      generated_by_llm?: boolean;
      model_used?: string | null;
    }>(`/api/v1/software/${id}/note`, {
      method: "POST",
    }),
  dispatchSoftwareInstall: (id: string, provider: AgentProvider = "antigravity") =>
    request<{ session_id: string; status: string; title: string }>(
      `/api/v1/software/${id}/dispatch-install?provider=${encodeURIComponent(provider)}`,
      { method: "POST" }
    ),

  // --- Phase 3: Cost Ledger ---
  listCosts: (category = "all") =>
    request<CostItem[]>(`/api/v1/costs?category=${encodeURIComponent(category)}`),
  createCost: (payload: {
    category: CostCategory;
    title: string;
    amount: number;
    direction?: "out" | "in";
    currency?: string;
    occurred_at?: string;
    note?: string;
  }) =>
    request<CostItem>("/api/v1/costs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteCost: (id: string) => request<void>(`/api/v1/costs/${id}`, { method: "DELETE" }),
  getCostSummary: (currency: "CNY" | "USD" | "HKD" = "CNY") =>
    request<CostSummary>(`/api/v1/costs/summary?currency=${encodeURIComponent(currency)}`),

  // --- WeChat ClawBot ---
  getWeChatStatus: () => request<WeChatClawBotStatus>("/api/v1/wechat/status"),
  requestWeChatQr: () => request<WeChatQrPayload>("/api/v1/wechat/login/qr", { method: "POST" }),
  pollWeChatQr: (qrcode: string) =>
    request<{ scan_status: string; bot_status: WeChatClawBotStatus }>(
      `/api/v1/wechat/login/poll?qrcode=${encodeURIComponent(qrcode)}`
    ),
  updateWeChatConfig: (payload: { enabled?: boolean; desensitized_push?: boolean }) =>
    request<WeChatClawBotStatus>("/api/v1/wechat/config", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  testWeChatPush: () =>
    request<{ ok: boolean; detail: string }>("/api/v1/wechat/test", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  disconnectWeChat: () =>
    request<WeChatClawBotStatus>("/api/v1/wechat/disconnect", { method: "POST" }),

  // --- Phase 4: LLM Providers ---
  listLlmPresets: () => request<LlmVendorPreset[]>("/api/v1/llm/presets"),
  getActiveDefaultLlm: () => request<ActiveDefaultLlm>("/api/v1/llm/active-default"),
  listLlmProviders: () => request<LlmProvider[]>("/api/v1/llm/providers"),
  createLlmProvider: (payload: {
    name: string;
    vendor: LlmVendor;
    protocol: LlmProtocol;
    base_url: string;
    models: string[];
    default_model: string;
    api_key?: string;
    is_enabled?: boolean;
    is_default?: boolean;
    extra?: Record<string, unknown>;
  }) =>
    request<LlmProvider>("/api/v1/llm/providers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateLlmProvider: (
    id: string,
    payload: {
      name?: string;
      vendor?: LlmVendor;
      protocol?: LlmProtocol;
      base_url?: string;
      models?: string[];
      default_model?: string;
      api_key?: string;
      clear_api_key?: boolean;
      is_enabled?: boolean;
      is_default?: boolean;
      extra?: Record<string, unknown>;
    }
  ) =>
    request<LlmProvider>(`/api/v1/llm/providers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteLlmProvider: (id: string) =>
    request<void>(`/api/v1/llm/providers/${id}`, { method: "DELETE" }),
  testLlmProvider: (id: string, model?: string) =>
    request<LlmTestResult>(
      `/api/v1/llm/providers/${id}/test${model ? `?model=${encodeURIComponent(model)}` : ""}`,
      { method: "POST" }
    ),
  testLlmConnectionStateless: (payload: {
    protocol: LlmProtocol;
    base_url: string;
    api_key?: string;
    model: string;
  }) =>
    request<LlmTestResult>("/api/v1/llm/test-connection", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  fetchLlmModels: (
    id: string,
    overrides?: { protocol?: LlmProtocol; base_url?: string; api_key?: string }
  ) =>
    request<LlmModelsFetchResult>(`/api/v1/llm/providers/${id}/fetch-models`, {
      method: "POST",
      body: overrides ? JSON.stringify(overrides) : undefined,
    }),
  fetchLlmModelsStateless: (payload: {
    protocol: LlmProtocol;
    base_url: string;
    api_key?: string;
  }) =>
    request<LlmModelsFetchResult>("/api/v1/llm/fetch-models", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getLlmQuota: () => request<LlmQuotaConfig>("/api/v1/llm/quota"),
  updateLlmQuota: (payload: LlmQuotaConfig) =>
    request<LlmQuotaConfig>("/api/v1/llm/quota", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getLlmFailover: () => request<LlmFailoverStatus>("/api/v1/llm/failover"),
  updateLlmFailover: (payload: LlmFailoverConfig) =>
    request<LlmFailoverStatus>("/api/v1/llm/failover", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  resetLlmFailoverCooldown: () =>
    request<LlmFailoverStatus>("/api/v1/llm/failover/reset-cooldown", {
      method: "POST",
    }),
  getLlmFeatureRouting: () => request<LlmFeatureRouteItem[]>("/api/v1/llm/feature-routing"),
  updateLlmFeatureRouting: (routes: LlmFeatureRouteUpdateEntry[]) =>
    request<LlmFeatureRouteItem[]>("/api/v1/llm/feature-routing", {
      method: "PUT",
      body: JSON.stringify({ routes }),
    }),
  getLlmUsageSummary: (period: "today" | "yesterday" | "7d" | "30d" | "90d" | number = "30d") => {
    const qs =
      typeof period === "number"
        ? `days=${period}`
        : `period=${encodeURIComponent(period)}`;
    return request<LlmUsageSummary>(`/api/v1/llm/usage/summary?${qs}`, { cache: "no-store" });
  },
  listLlmUsageLogs: (params?: {
    feature?: string;
    provider_id?: string;
    status?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.feature) qs.set("feature", params.feature);
    if (params?.provider_id) qs.set("provider_id", params.provider_id);
    if (params?.status) qs.set("status", params.status);
    if (params?.q) qs.set("q", params.q);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    const query = qs.toString();
    return request<LlmUsageLogList>(`/api/v1/llm/usage/logs${query ? `?${query}` : ""}`);
  },
  clearLlmUsageLogs: (olderThanDays?: number) =>
    request<{ deleted: number }>(
      `/api/v1/llm/usage/logs${olderThanDays ? `?older_than_days=${olderThanDays}` : ""}`,
      { method: "DELETE" }
    ),

  // --- Phase 4: Standalone AI Chat ---
  listChatBots: () => request<ChatBotPreset[]>("/api/v1/chat/bots"),
  updateChatBot: (
    botId: string,
    payload: Partial<
      Pick<ChatBotPreset, "name" | "description" | "system_prompt" | "temperature" | "starter_prompts">
    >
  ) =>
    request<ChatBotPreset>(`/api/v1/chat/bots/${encodeURIComponent(botId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  resetChatBot: (botId: string) =>
    request<ChatBotPreset>(`/api/v1/chat/bots/${encodeURIComponent(botId)}/reset`, {
      method: "POST",
    }),
  listChatTools: () => request<ChatToolInfo[]>("/api/v1/chat/tools"),
  updateChatToolsConfig: (disabledTools: string[]) =>
    request<{ ok: boolean; disabled_tools: string[] }>("/api/v1/chat/tools/config", {
      method: "PUT",
      body: JSON.stringify({ disabled_tools: disabledTools }),
    }),
  listMcpServers: () => request<McpServerItem[]>("/api/v1/mcp/servers"),
  createMcpServer: (payload: {
    name: string;
    transport: McpTransport;
    command?: string | null;
    args?: string[];
    url?: string | null;
    env?: Record<string, string>;
    headers?: Record<string, string>;
    enabled?: boolean;
    tool_mode?: "read" | "write";
  }) =>
    request<McpServerItem>("/api/v1/mcp/servers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMcpServer: (
    id: string,
    payload: Partial<{
      name: string;
      enabled: boolean;
      tool_mode: "read" | "write";
      command: string | null;
      args: string[];
      url: string | null;
    }>
  ) =>
    request<McpServerItem>(`/api/v1/mcp/servers/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteMcpServer: (id: string) =>
    request<void>(`/api/v1/mcp/servers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  discoverMcpServer: (id: string) =>
    request<McpServerItem>(`/api/v1/mcp/servers/${encodeURIComponent(id)}/discover`, {
      method: "POST",
    }),
  resolveChatToolApproval: (
    convId: string,
    approvalId: string,
    payload: { decision: "approve" | "reject"; auto_approve_writes?: boolean }
  ) =>
    request<{
      ok: boolean;
      approval_id: string;
      decision: string;
      auto_approve_writes: boolean;
    }>(
      `/api/v1/chat/conversations/${encodeURIComponent(convId)}/tool-approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  listChatConversations: () => request<ChatConversation[]>("/api/v1/chat/conversations"),
  createChatConversation: (payload?: {
    title?: string;
    provider_id?: string | null;
    model?: string | null;
    system_prompt?: string | null;
    temperature?: number;
    agent_enabled?: boolean;
    auto_approve_writes?: boolean;
  }) =>
    request<ChatConversation>("/api/v1/chat/conversations", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  updateChatConversation: (
    id: string,
    payload: Partial<
      Pick<
        ChatConversation,
        | "title"
        | "provider_id"
        | "model"
        | "system_prompt"
        | "temperature"
        | "pinned"
        | "agent_enabled"
        | "auto_approve_writes"
      >
    >
  ) =>
    request<ChatConversation>(`/api/v1/chat/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  truncateChatMessagesFrom: (convId: string, msgId: string) =>
    request<{ deleted: number }>(
      `/api/v1/chat/conversations/${encodeURIComponent(convId)}/messages/from/${encodeURIComponent(msgId)}`,
      { method: "DELETE" }
    ),
  deleteChatConversation: (id: string) =>
    request<void>(`/api/v1/chat/conversations/${id}`, { method: "DELETE" }),
  listChatMessages: (id: string) =>
    request<ChatMessage[]>(`/api/v1/chat/conversations/${id}/messages`),
  clearChatMessages: (id: string) =>
    request<void>(`/api/v1/chat/conversations/${id}/messages`, { method: "DELETE" }),
  compactChatConversation: (id: string) =>
    request<ChatCompactResult>(`/api/v1/chat/conversations/${id}/compact`, { method: "POST" }),
  exportChatNote: (id: string) =>
    request<{ doc_id: string; rel_path: string }>(`/api/v1/chat/conversations/${id}/export-note`, {
      method: "POST",
    }),
  convertChatToSkill: (id: string, save = false) =>
    request<ChatToSkillResult>(
      `/api/v1/chat/conversations/${encodeURIComponent(id)}/to-skill`,
      {
        method: "POST",
        body: JSON.stringify({ save }),
      }
    ),

  // --- v0.2.0: Long-Term Personal Memory ---
  listMemories: (params?: { category?: string; q?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== "all") qs.set("category", params.category);
    if (params?.q?.trim()) qs.set("q", params.q.trim());
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<UserMemory[]>(`/api/v1/memories${suffix}`);
  },
  createMemory: (payload: {
    category: MemoryCategory;
    content: string;
    tags?: string[];
    importance?: number;
    pinned?: boolean;
  }) =>
    request<UserMemory>("/api/v1/memories", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMemory: (
    id: string,
    payload: Partial<Pick<UserMemory, "category" | "content" | "tags" | "importance" | "pinned">>
  ) =>
    request<UserMemory>(`/api/v1/memories/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: string) =>
    request<void>(`/api/v1/memories/${encodeURIComponent(id)}`, { method: "DELETE" }),
  syncMemoriesObsidian: () =>
    request<MemorySyncResult>("/api/v1/memories/sync-obsidian", { method: "POST" }),
  listMemoryEpisodes: (q?: string) =>
    request<MemoryEpisode[]>(
      `/api/v1/memories/episodes${q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`
    ),
  deleteMemoryEpisode: (id: string) =>
    request<void>(`/api/v1/memories/episodes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  hybridSearchMemories: (q: string, limit = 12) =>
    request<HybridSearchResponse>(
      `/api/v1/memories/hybrid-search?q=${encodeURIComponent(q)}&limit=${limit}`
    ),
  getEmbeddingConfig: () => request<EmbeddingConfig>("/api/v1/memories/embedding-config"),
  updateEmbeddingConfig: (payload: {
    enabled: boolean;
    provider_id?: string | null;
    model?: string | null;
  }) =>
    request<EmbeddingConfig>("/api/v1/memories/embedding-config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  reindexMemoryVectors: () =>
    request<{ indexed: number }>("/api/v1/memories/reindex-vectors", { method: "POST" }),

  // --- Phase 5: Lightweight K12 Study Companion ---
  getStudyOverview: (profileId?: string) =>
    request<StudyOverview>(
      `/api/v1/study/overview${profileId ? `?profile_id=${encodeURIComponent(profileId)}` : ""}`
    ),
  listStudyProfiles: () => request<StudyProfile[]>("/api/v1/study/profiles"),
  createStudyProfile: (payload: {
    name: string;
    stage: StudyStage;
    grade: string;
    subjects: string[];
    materials_dir?: string | null;
    is_active?: boolean;
  }) =>
    request<StudyProfile>("/api/v1/study/profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateStudyProfile: (
    id: string,
    payload: Partial<{
      name: string;
      stage: StudyStage;
      grade: string;
      subjects: string[];
      materials_dir: string | null;
      is_active: boolean;
    }>
  ) =>
    request<StudyProfile>(`/api/v1/study/profiles/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteStudyProfile: (id: string) =>
    request<void>(`/api/v1/study/profiles/${id}`, { method: "DELETE" }),

  listStudyMaterials: (params?: { profile_id?: string; subject?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.profile_id) qs.set("profile_id", params.profile_id);
    if (params?.subject && params.subject !== "all") qs.set("subject", params.subject);
    if (params?.q) qs.set("q", params.q);
    const query = qs.toString();
    return request<StudyMaterial[]>(`/api/v1/study/materials${query ? `?${query}` : ""}`);
  },
  getStudyMaterial: (id: string) => request<StudyMaterial>(`/api/v1/study/materials/${id}`),
  getStudyMaterialPreviewHtml: (id: string) =>
    request<{ html: string; title: string; file_ext: string }>(
      `/api/v1/study/materials/${id}/preview-html`
    ),
  fetchStudyMaterialBlob: async (id: string): Promise<Blob> => {
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${getApiBaseUrl()}/api/v1/study/materials/${id}/file`, {
      headers,
    });
    if (!res.ok) {
      throw new Error(`加载原文件失败 (HTTP ${res.status})`);
    }
    return await res.blob();
  },
  aiVisionParseStudyMaterial: (id: string, maxPages = 8) =>
    request<StudyMaterial>(
      `/api/v1/study/materials/${id}/ai-vision?max_pages=${maxPages}`,
      { method: "POST" }
    ),
  scanStudyMaterials: (
    profileId?: string,
    opts?: { indexOnly?: boolean; parseLimit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (profileId) qs.set("profile_id", profileId);
    if (opts?.indexOnly !== undefined) qs.set("index_only", opts.indexOnly ? "true" : "false");
    if (opts?.parseLimit !== undefined) qs.set("parse_limit", String(opts.parseLimit));
    const query = qs.toString();
    return request<StudyScanResult>(
      `/api/v1/study/materials/scan${query ? `?${query}` : ""}`,
      { method: "POST" }
    );
  },
  parseStudyMaterialsBatch: (payload: {
    profile_id?: string;
    subject?: string;
    material_ids?: string[];
    limit?: number;
    force?: boolean;
  }) =>
    request<StudyBatchParseResult>("/api/v1/study/materials/parse-batch", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  parseSingleStudyMaterial: (id: string) =>
    request<StudyMaterial>(`/api/v1/study/materials/${id}/parse`, { method: "POST" }),
  uploadStudyMaterial: async (file: File, subject: string, profileId?: string): Promise<StudyMaterial> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("subject", subject);
    if (profileId) fd.append("profile_id", profileId);
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${getApiBaseUrl()}/api/v1/study/materials/upload`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return (await res.json()) as StudyMaterial;
  },
  deleteStudyMaterial: (id: string, deleteFile = false) =>
    request<void>(`/api/v1/study/materials/${id}?delete_file=${deleteFile ? "true" : "false"}`, {
      method: "DELETE",
    }),

  listStudyQuizzes: (profileId?: string, subject?: string) => {
    const qs = new URLSearchParams();
    if (profileId) qs.set("profile_id", profileId);
    if (subject && subject !== "all") qs.set("subject", subject);
    const query = qs.toString();
    return request<StudyQuiz[]>(`/api/v1/study/quizzes${query ? `?${query}` : ""}`);
  },
  generateStudyQuiz: (payload: {
    profile_id?: string;
    subject: string;
    material_ids?: string[];
    question_count?: number;
    difficulty?: StudyDifficulty;
    include_mistakes?: boolean;
    focus_note?: string;
  }) =>
    request<StudyQuiz>("/api/v1/study/quizzes/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  gradeStudyQuiz: (
    id: string,
    payload: {
      results: Array<{
        index: number;
        user_result: "unanswered" | "correct" | "wrong";
        error_reason?: StudyErrorReason | null;
        student_answer?: string | null;
      }>;
      auto_record_mistakes?: boolean;
      create_review_reminder?: boolean;
    }
  ) =>
    request<StudyQuiz>(`/api/v1/study/quizzes/${id}/grade`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  autoGradeStudyQuiz: (
    id: string,
    answers: Array<{ index: number; student_answer: string }>
  ) =>
    request<StudyQuizAutoGradeResult>(`/api/v1/study/quizzes/${id}/auto-grade`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    }),
  getStudyQuizPdfUrl: (id: string, includeAnswers = false, download = false): string => {
    const qs = new URLSearchParams({
      include_answers: includeAnswers ? "true" : "false",
    });
    if (download) qs.set("download", "true");
    const token = getStoredToken();
    if (token) qs.set("token", token);
    return `${getApiBaseUrl()}/api/v1/study/quizzes/${id}/pdf?${qs.toString()}`;
  },
  fetchStudyQuizPdfBlob: async (id: string, includeAnswers = false): Promise<Blob> => {
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(
      `${getApiBaseUrl()}/api/v1/study/quizzes/${id}/pdf?include_answers=${includeAnswers ? "true" : "false"}`,
      { headers }
    );
    if (!res.ok) {
      throw new Error(`生成 PDF 失败 (HTTP ${res.status})`);
    }
    return await res.blob();
  },
  saveStudyQuizPdf: (id: string, includeAnswers = false, openApp = true) =>
    request<{ path: string; filename: string; opened: boolean; size_bytes: number }>(
      `/api/v1/study/quizzes/${id}/save-pdf?include_answers=${includeAnswers ? "true" : "false"}&open_app=${openApp ? "true" : "false"}`,
      { method: "POST" }
    ),
  getStudyMaterialPageImageUrl: (materialId: string, page = 1): string => {
    const qs = new URLSearchParams({ page: String(Math.max(1, page)) });
    const token = getStoredToken();
    if (token) qs.set("token", token);
    return `${getApiBaseUrl()}/api/v1/study/materials/${materialId}/page-image?${qs.toString()}`;
  },
  exportStudyQuizNote: (id: string, includeAnswers = true) =>
    request<{ doc_id: string; rel_path: string }>(
      `/api/v1/study/quizzes/${id}/export-note?include_answers=${includeAnswers ? "true" : "false"}`,
      { method: "POST" }
    ),
  deleteStudyQuiz: (id: string) =>
    request<void>(`/api/v1/study/quizzes/${id}`, { method: "DELETE" }),

  listStudyMistakes: (params?: { profile_id?: string; subject?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.profile_id) qs.set("profile_id", params.profile_id);
    if (params?.subject && params.subject !== "all") qs.set("subject", params.subject);
    if (params?.status && params.status !== "all") qs.set("status", params.status);
    const query = qs.toString();
    return request<StudyMistake[]>(`/api/v1/study/mistakes${query ? `?${query}` : ""}`);
  },
  createStudyMistake: (payload: {
    profile_id?: string;
    subject: string;
    knowledge_point?: string;
    error_reason?: StudyErrorReason;
    question_text: string;
    student_answer?: string;
    correct_answer?: string;
    analysis?: string;
    source_ref?: string;
    create_reminder?: boolean;
  }) =>
    request<StudyMistake>("/api/v1/study/mistakes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reviewStudyMistake: (id: string, passed: boolean, createReminder = false) =>
    request<StudyMistake>(`/api/v1/study/mistakes/${id}/review`, {
      method: "POST",
      body: JSON.stringify({ passed, create_reminder: createReminder }),
    }),
  deleteStudyMistake: (id: string) =>
    request<void>(`/api/v1/study/mistakes/${id}`, { method: "DELETE" }),

  askStudyTutor: (payload: {
    profile_id?: string;
    subject: string;
    mode: StudyTutorMode;
    question: string;
    student_attempt?: string;
    material_ids?: string[];
  }) =>
    request<StudyTutorResult>("/api/v1/study/tutor", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  extractTutorQuestion: async (
    file: File,
    subject: string,
    preferAiVision = false
  ): Promise<StudyTutorExtractResult> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("subject", subject);
    fd.append("prefer_ai_vision", preferAiVision ? "true" : "false");
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${getApiBaseUrl()}/api/v1/study/tutor/extract-question`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return (await res.json()) as StudyTutorExtractResult;
  },

  // --- Toolbox Utilities ---
  getToolboxWeather: (city: string, refresh = false) =>
    request<ToolboxWeather>(
      `/api/v1/toolbox/weather?city=${encodeURIComponent(city)}${refresh ? "&refresh=true" : ""}`
    ),
  generateToolboxQrCode: (payload: {
    text: string;
    scale?: number;
    dark?: string;
    light?: string;
  }) =>
    request<ToolboxQrResult>("/api/v1/toolbox/qrcode", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  translateToolboxText: (payload: {
    text: string;
    source_lang?: string;
    target_lang?: string;
  }) =>
    request<ToolboxTranslateResult>("/api/v1/toolbox/translate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // --- v0.3.0: Web Search & Reading ---
  getWebSearchConfig: () => request<WebSearchConfig>("/api/v1/web-search/config"),
  updateWebSearchConfig: (payload: {
    provider?: WebSearchProviderId;
    searxng_url?: string;
    max_results?: number;
    fetch_timeout_s?: number;
    max_page_chars?: number;
    api_keys?: Record<string, string | null>;
  }) =>
    request<WebSearchConfig>("/api/v1/web-search/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testWebSearch: (payload: { query?: string; max_results?: number; provider?: string }) =>
    request<WebSearchTestResult>("/api/v1/web-search/test", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // --- v0.3.0: Personal Routines / Scheduled AI Automations ---
  listRoutines: () => request<AgentRoutine[]>("/api/v1/routines"),
  listRoutineTemplates: () => request<RoutineTemplateItem[]>("/api/v1/routines/templates"),
  parseRoutineInstruction: (instruction: string) =>
    request<RoutineParseResult>("/api/v1/routines/parse", {
      method: "POST",
      body: JSON.stringify({ instruction }),
    }),
  createRoutine: (payload: {
    name: string;
    description?: string | null;
    prompt: string;
    cron_expr: string;
    timezone?: string | null;
    enabled?: boolean;
    allow_write_tools?: boolean;
    allowed_write_tools?: string[];
    channels?: RoutineChannel[];
    obsidian_subdir?: string;
    provider_id?: string | null;
    model?: string | null;
    max_steps?: number;
  }) =>
    request<AgentRoutine>("/api/v1/routines", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateRoutine: (
    id: string,
    payload: Partial<{
      name: string;
      description: string | null;
      prompt: string;
      cron_expr: string;
      timezone: string | null;
      enabled: boolean;
      allow_write_tools: boolean;
      allowed_write_tools: string[];
      channels: RoutineChannel[];
      obsidian_subdir: string;
      provider_id: string | null;
      model: string | null;
      max_steps: number;
    }>
  ) =>
    request<AgentRoutine>(`/api/v1/routines/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteRoutine: (id: string) =>
    request<void>(`/api/v1/routines/${encodeURIComponent(id)}`, { method: "DELETE" }),
  runRoutineNow: (id: string, dryRun = true) =>
    request<{ ok: boolean; run?: AgentRoutineRun; error?: string }>(
      `/api/v1/routines/${encodeURIComponent(id)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ dry_run: dryRun }),
      }
    ),
  listRoutineRuns: (id: string, limit = 20) =>
    request<AgentRoutineRun[]>(
      `/api/v1/routines/${encodeURIComponent(id)}/runs?limit=${limit}`
    ),

  // --- v0.3.0 P1-1: Chat Document Extraction & Knowledge Notes Semantic RAG ---
  extractChatDocument: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${getApiBaseUrl()}/api/v1/chat/extract-document`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return (await res.json()) as {
      filename: string;
      file_ext: string;
      char_count: number;
      truncated: boolean;
      parser_engine: string;
      extracted_text: string;
    };
  },
  semanticSearchObsidian: (q: string, limit = 8) =>
    request<HybridSearchResponse>(
      `/api/v1/obsidian/semantic-search?q=${encodeURIComponent(q)}&limit=${limit}`
    ),
  reindexObsidianVectors: () =>
    request<{ ok: boolean; indexed: number }>("/api/v1/obsidian/reindex-vectors", {
      method: "POST",
    }),

  // --- v0.3.0 P1-2: Personal Skills / Slash Commands ---
  listSkills: (enabledOnly = false) =>
    request<PersonalSkill[]>(`/api/v1/skills${enabledOnly ? "?enabled_only=true" : ""}`),
  createSkill: (payload: {
    slug?: string;
    name: string;
    description?: string | null;
    category?: string;
    prompt_template: string;
    recommended_tools?: string[];
    enabled?: boolean;
  }) =>
    request<PersonalSkill>("/api/v1/skills", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSkill: (
    id: string,
    payload: Partial<{
      slug: string;
      name: string;
      description: string | null;
      category: string;
      prompt_template: string;
      recommended_tools: string[];
      enabled: boolean;
    }>
  ) =>
    request<PersonalSkill>(`/api/v1/skills/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSkill: (id: string) =>
    request<void>(`/api/v1/skills/${encodeURIComponent(id)}`, { method: "DELETE" }),
  syncSkillsObsidian: () =>
    request<{ ok: boolean; synced: number; subdir: string }>("/api/v1/skills/sync-obsidian", {
      method: "POST",
    }),

  // --- v0.3.0 P1-4: Speech-to-Text (Whisper API / Local CLI) ---
  getSpeechConfig: () => request<SpeechConfig>("/api/v1/speech/config"),
  updateSpeechConfig: (payload: {
    mode?: "auto" | "openai_whisper" | "local_whisper";
    provider_id?: string | null;
    api_base?: string;
    model?: string;
    language?: string;
    api_key?: string | null;
  }) =>
    request<SpeechConfig>("/api/v1/speech/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  transcribeSpeech: async (blob: Blob, filename = "voice.webm", language?: string) => {
    const fd = new FormData();
    fd.append("file", blob, filename);
    if (language) fd.append("language", language);
    const token = getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${getApiBaseUrl()}/api/v1/speech/transcribe`, {
      method: "POST",
      headers,
      body: fd,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) detail = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return (await res.json()) as SpeechTranscribeResult;
  },
};

export interface ChatStreamCallbacks {
  onMeta?: (data: {
    conversation_id: string;
    conversation_title: string;
    user_message: ChatMessage | null;
    assistant_message_id: string;
    provider_id: string;
    provider_name: string;
    model: string;
    agent_enabled?: boolean;
    auto_approve_writes?: boolean;
    tools_fallback?: boolean;
    tools_fallback_reason?: string | null;
    failover_from?: string | null;
    failover_reason?: string | null;
    auto_compacted?: boolean;
    estimated_context_tokens?: number;
    context_summary?: string | null;
    rag_sources?: ChatRagSource[];
  }) => void;
  onReasoning?: (text: string) => void;
  onDelta?: (text: string) => void;
  onToolCall?: (tc: ChatToolCallRecord) => void;
  onToolApprovalRequired?: (tc: ChatToolCallRecord & { approval_id: string }) => void;
  onToolResult?: (tc: ChatToolCallRecord) => void;
  onHeartbeat?: (elapsedSec: number) => void;
  onDone?: (message: ChatMessage) => void;
  onError?: (message: string) => void;
}

export async function streamChatTurn(
  convId: string,
  payload: {
    content: string;
    provider_id?: string | null;
    model?: string | null;
    system_prompt?: string | null;
    temperature?: number;
    regenerate?: boolean;
    agent_enabled?: boolean;
    auto_approve_writes?: boolean;
    rag_enabled?: boolean;
    images?: ChatImageInput[];
    attachments?: ChatDocAttachment[];
  },
  callbacks: ChatStreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${getApiBaseUrl()}/api/v1/chat/conversations/${convId}/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore non-JSON
    }
    throw new Error(detail);
  }

  if (!res.body) {
    throw new Error("Empty stream response");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let currentEvent = "message";

  const dispatchBlock = (block: string) => {
    const lines = block.split("\n");
    let evt = currentEvent;
    const dataLines: string[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.startsWith("event:")) {
        evt = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!dataLines.length) return;
    const rawData = dataLines.join("\n");
    try {
      const parsed = JSON.parse(rawData);
      if (evt === "meta") callbacks.onMeta?.(parsed);
      else if (evt === "reasoning") callbacks.onReasoning?.(String(parsed.text || ""));
      else if (evt === "delta") callbacks.onDelta?.(String(parsed.text || ""));
      else if (evt === "tool_call") callbacks.onToolCall?.(parsed);
      else if (evt === "tool_approval_required") callbacks.onToolApprovalRequired?.(parsed);
      else if (evt === "tool_result") callbacks.onToolResult?.(parsed);
      else if (evt === "heartbeat") callbacks.onHeartbeat?.(Number(parsed.elapsed_s || 0));
      else if (evt === "done" && parsed.message) callbacks.onDone?.(parsed.message);
      else if (evt === "error") callbacks.onError?.(String(parsed.message || "Stream error"));
    } catch {
      // ignore malformed JSON chunk
    }
    currentEvent = "message";
  };

  // Guard against dead mobile connections that silently stop delivering bytes (backend heartbeats every 10s)
  const IDLE_TIMEOUT_MS = 95_000;
  try {
    while (true) {
      let idleTimer: number | undefined;
      const readPromise = reader.read();
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        idleTimer = window.setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(new Error("响应连接长时间无数据，已自动断开，请点击重试或刷新查看已保存进度。"));
        }, IDLE_TIMEOUT_MS);
      });
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await Promise.race([readPromise, timeoutPromise]);
      } finally {
        if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, "\n");
      let sepIndex = buffer.indexOf("\n\n");
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex).trim();
        buffer = buffer.slice(sepIndex + 2);
        if (block) dispatchBlock(block);
        sepIndex = buffer.indexOf("\n\n");
      }
    }
    if (buffer.trim()) {
      dispatchBlock(buffer.trim());
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}
