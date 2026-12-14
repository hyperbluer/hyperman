import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  MessageSquare,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  XCircle,
} from "lucide-react";
import { FEATURE_META, formatTokens } from "@/features/llm/LlmUsagePanel";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ChatConversation, ChatMessage, LlmUsageLogItem } from "@/lib/types";

interface Props {
  refreshSignal: number;
  initialFeatureFilter?: string;
  onOpenChat: (conversationId?: string) => void;
}

const FEATURE_FILTERS: Array<{ id: string; zh: string; en: string }> = [
  { id: "all", zh: "全部调用", en: "All Calls" },
  { id: "chat", zh: "AI 对话", en: "AI Chat" },
  { id: "chat_compact", zh: "上下文压缩", en: "Chat Compact" },
  { id: "internal_all", zh: "全部内部 AI", en: "All Internal AI" },
  { id: "inbox_triage", zh: "收件箱分诊", en: "Inbox Triage" },
  { id: "clipper_summary", zh: "网页剪藏", en: "Web Clipper" },
  { id: "invest_analysis", zh: "投研分析", en: "Investing" },
  { id: "study_quiz", zh: "K12 出题", en: "K12 Quiz" },
  { id: "study_tutor", zh: "K12 讲题", en: "K12 Tutor" },
  { id: "study_vision", zh: "K12 视觉识题", en: "K12 Vision" },
  { id: "toolbox_translate", zh: "工具箱翻译", en: "Translate" },
  { id: "connectivity_test", zh: "连通测试", en: "Conn Test" },
];

export function LlmHistoryPanel({
  refreshSignal,
  initialFeatureFilter = "all",
  onOpenChat,
}: Props) {
  const { tx } = useI18n();
  const [subTab, setSubTab] = useState<"logs" | "conversations">("logs");

  // Call logs state
  const [featureFilter, setFeatureFilter] = useState<string>(initialFeatureFilter);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [logs, setLogs] = useState<LlmUsageLogItem[]>([]);
  const [totalLogs, setTotalLogs] = useState(0);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Chat conversations state
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [convSearch, setConvSearch] = useState("");
  const [expandedConvId, setExpandedConvId] = useState<string | null>(null);
  const [convMessages, setConvMessages] = useState<Record<string, ChatMessage[]>>({});
  const [loadingConvId, setLoadingConvId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setFeatureFilter(initialFeatureFilter);
  }, [initialFeatureFilter]);

  const loadLogs = useCallback(
    async (append = false) => {
      setLoadingLogs(true);
      try {
        const offset = append ? logs.length : 0;
        const res = await api.listLlmUsageLogs({
          feature: featureFilter,
          status: statusFilter,
          q: search.trim() || undefined,
          limit: 40,
          offset,
        });
        setTotalLogs(res.total);
        setLogs((prev) => (append ? [...prev, ...res.items] : res.items));
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingLogs(false);
      }
    },
    [featureFilter, statusFilter, search, logs.length]
  );

  const loadConversations = useCallback(async () => {
    try {
      const list = await api.listChatConversations();
      setConversations(list);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadLogs(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featureFilter, statusFilter, refreshSignal]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations, refreshSignal]);

  const toggleConversationDetail = async (convId: string) => {
    if (expandedConvId === convId) {
      setExpandedConvId(null);
      return;
    }
    setExpandedConvId(convId);
    if (!convMessages[convId]) {
      setLoadingConvId(convId);
      try {
        const msgs = await api.listChatMessages(convId);
        setConvMessages((prev) => ({ ...prev, [convId]: msgs }));
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingConvId(null);
      }
    }
  };

  const handleClearOldLogs = async () => {
    if (
      !window.confirm(
        tx(
          "确定清空 30 天前的调用明细记录吗？（不会删除你的 AI 对话历史）",
          "Clear call logs older than 30 days? (Your AI chat conversations will NOT be deleted)"
        )
      )
    ) {
      return;
    }
    try {
      const res = await api.clearLlmUsageLogs(30);
      setNotice(tx(`已清理 ${res.deleted} 条 30 天前记录`, `Cleared ${res.deleted} older logs`));
      await loadLogs(false);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const filteredConversations = conversations.filter((c) => {
    const q = convSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      (c.model || "").toLowerCase().includes(q) ||
      (c.last_message_preview || "").toLowerCase().includes(q)
    );
  });

  const formatTime = (iso: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 19).replace("T", " ");
    return d.toLocaleString([], {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  return (
    <div className="space-y-4">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/70 p-1 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("logs")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              subTab === "logs"
                ? "bg-indigo-600 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            {tx(`全部调用明细 (${totalLogs})`, `All AI Call Logs (${totalLogs})`)}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("conversations")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              subTab === "conversations"
                ? "bg-indigo-600 text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {tx(`历史对话总览 (${conversations.length})`, `Chat History (${conversations.length})`)}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {subTab === "logs" && (
            <button
              type="button"
              onClick={() => void handleClearOldLogs()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              {tx("清理 30 天前日志", "Prune >30d Logs")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (subTab === "logs") void loadLogs(false);
              else void loadConversations();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? "animate-spin" : ""}`} />
            {tx("刷新", "Refresh")}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* Sub-tab 1: Unified Call Logs (AI Chat + Internal AI) */}
      {subTab === "logs" && (
        <div className="space-y-3">
          {/* Filter Bar */}
          <div className="hm-surface-card space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="flex flex-wrap gap-1.5">
              {FEATURE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFeatureFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    featureFilter === f.id
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {tx(f.zh, f.en)}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadLogs(false);
                  }}
                  placeholder={tx(
                    "搜索标题、模型、输入/输出内容（回车检索）",
                    "Search title, model, prompt or response (Enter)..."
                  )}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 py-1.5 pl-8 pr-3 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
              >
                <option value="all">{tx("全部状态", "All Status")}</option>
                <option value="ok">{tx("仅成功", "Success only")}</option>
                <option value="error">{tx("仅失败", "Error only")}</option>
              </select>
              <button
                type="button"
                onClick={() => void loadLogs(false)}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                {tx("搜索", "Search")}
              </button>
            </div>
          </div>

          {/* Log Rows */}
          {logs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center text-xs text-slate-500">
              {tx("暂无符合条件的调用明细记录", "No matching LLM call records")}
            </div>
          ) : (
            <div className="space-y-2">
              {logs.map((item) => {
                const meta = FEATURE_META[item.feature] ?? FEATURE_META.internal;
                const isOpen = expandedLogId === item.id;
                return (
                  <div
                    key={item.id}
                    className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 transition hover:border-slate-700"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedLogId(isOpen ? null : item.id)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        )}
                        {item.status === "ok" ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}
                        >
                          {tx(meta.zh, meta.en)}
                        </span>
                        <span className="truncate font-medium text-slate-100">
                          {item.source_title || item.request_preview?.slice(0, 60) || item.model}
                        </span>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2.5 font-mono text-[11px] text-slate-400">
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
                          {item.provider_name || "LLM"} · {item.model || "-"}
                        </span>
                        <span className="text-slate-200">
                          {formatTokens(item.total_tokens)} tok
                          {item.tokens_estimated && (
                            <span className="ml-0.5 text-[9px] text-slate-500">
                              ({tx("估", "est")})
                            </span>
                          )}
                        </span>
                        {item.latency_ms != null && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-500">
                            <Clock className="h-2.5 w-2.5" />
                            {item.latency_ms}ms
                          </span>
                        )}
                        <span className="text-[10px] text-slate-500">
                          {formatTime(item.created_at)}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-2.5 border-t border-slate-800/90 px-4 py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <div className="flex flex-wrap gap-3 font-mono">
                            <span>Prompt: {item.prompt_tokens}</span>
                            <span>Completion: {item.completion_tokens}</span>
                            <span>Total: {item.total_tokens}</span>
                            <span>Est. Cost: ${item.estimated_cost_usd.toFixed(6)}</span>
                          </div>
                          {item.conversation_id && (
                            <button
                              type="button"
                              onClick={() => onOpenChat(item.conversation_id || undefined)}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/20 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-600/30"
                            >
                              {tx("在 AI 对话中查看", "Open in AI Chat")}
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {item.request_preview && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                              {tx("输入内容预览 (Request)", "Request Preview")}
                            </div>
                            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 font-mono text-[11px] text-slate-300">
                              {item.request_preview}
                            </pre>
                          </div>
                        )}

                        {item.response_preview && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                              {tx("返回结果预览 (Response)", "Response Preview")}
                            </div>
                            <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 font-mono text-[11px] text-emerald-200/90">
                              {item.response_preview}
                            </pre>
                          </div>
                        )}

                        {item.error_message && (
                          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 font-mono text-[11px] text-rose-300">
                            {item.error_message}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {logs.length < totalLogs && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={loadingLogs}
                    onClick={() => void loadLogs(true)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-1.5 text-xs text-slate-300 hover:border-indigo-500/50 disabled:opacity-50"
                  >
                    {tx(
                      `加载更多（已显示 ${logs.length} / ${totalLogs}）`,
                      `Load More (${logs.length} / ${totalLogs})`
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: AI Chat Conversation History */}
      {subTab === "conversations" && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              placeholder={tx("搜索历史对话标题、模型或内容预览...", "Search chat history...")}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 pl-9 pr-3 text-xs text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          {filteredConversations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center text-xs text-slate-500">
              {tx("暂无历史 AI 对话", "No AI conversations yet")}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredConversations.map((c) => {
                const isOpen = expandedConvId === c.id;
                const msgs = convMessages[c.id] || [];
                const totalConvTokens = msgs.reduce(
                  (sum, m) => sum + (m.prompt_tokens || 0) + (m.completion_tokens || 0),
                  0
                );
                return (
                  <div
                    key={c.id}
                    className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 transition hover:border-slate-700"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void toggleConversationDetail(c.id)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        {isOpen ? (
                          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                        ) : (
                          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-100">
                            {c.pinned && <Pin className="h-3 w-3 text-amber-400" />}
                            <span className="truncate">{c.title}</span>
                            {c.model && (
                              <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-normal text-indigo-300">
                                {c.model}
                              </span>
                            )}
                          </div>
                          {c.last_message_preview && (
                            <p className="truncate text-[11px] text-slate-400">
                              {c.last_message_preview}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-slate-400">
                        <span>
                          {c.message_count} {tx("条消息", "msgs")}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatTime(c.updated_at)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenChat(c.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/20 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-600/30"
                        >
                          {tx("继续对话", "Continue")}
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="space-y-2 border-t border-slate-800/90 px-4 py-3">
                        {loadingConvId === c.id ? (
                          <div className="py-4 text-center text-xs text-slate-500">
                            {tx("正在加载对话记录...", "Loading transcript...")}
                          </div>
                        ) : msgs.length === 0 ? (
                          <div className="py-4 text-center text-xs text-slate-500">
                            {tx("该会话暂无消息", "Empty conversation")}
                          </div>
                        ) : (
                          <>
                            {totalConvTokens > 0 && (
                              <div className="flex items-center gap-2 text-[10px] text-slate-400">
                                <Sparkles className="h-3 w-3 text-indigo-400" />
                                <span>
                                  {tx(
                                    `本对话累计记录 Token：${formatTokens(totalConvTokens)}`,
                                    `Recorded tokens in conversation: ${formatTokens(totalConvTokens)}`
                                  )}
                                </span>
                              </div>
                            )}
                            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                              {msgs.map((m) => (
                                <div
                                  key={m.id}
                                  className={`rounded-lg border p-2.5 text-xs ${
                                    m.role === "user"
                                      ? "border-slate-800 bg-slate-950/70"
                                      : "border-indigo-500/25 bg-indigo-950/20"
                                  }`}
                                >
                                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                                    <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                                      {m.role === "user" ? (
                                        <User className="h-3 w-3 text-slate-400" />
                                      ) : (
                                        <Bot className="h-3 w-3 text-indigo-400" />
                                      )}
                                      {m.role === "user"
                                        ? tx("我", "User")
                                        : `${m.provider_name || "AI"} · ${m.model || ""}`}
                                    </span>
                                    <span className="font-mono text-slate-500">
                                      {m.role === "assistant" &&
                                        (m.prompt_tokens > 0 || m.completion_tokens > 0) && (
                                          <span className="mr-2">
                                            {m.prompt_tokens + m.completion_tokens} tok
                                          </span>
                                        )}
                                      {m.latency_ms != null && (
                                        <span className="mr-2">{m.latency_ms}ms</span>
                                      )}
                                      {formatTime(m.created_at)}
                                    </span>
                                  </div>
                                  <div className="whitespace-pre-wrap break-words leading-relaxed text-slate-200">
                                    {m.content}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
