import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Bot,
  Briefcase,
  CheckCircle2,
  Circle,
  Cpu,
  Eye,
  EyeOff,
  GraduationCap,
  GripVertical,
  Inbox,
  LayoutGrid,
  MessageSquare,
  Moon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Sun,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { formatTokens } from "@/features/llm/LlmUsagePanel";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { DailyBriefData, ModuleId } from "@/lib/types";
import { isModuleVisible } from "@/lib/workspace";

interface Props {
  refreshSignal: number;
  hiddenModules?: ModuleId[];
  onNavigate: (module: ModuleId, extra?: { docId?: string; conversationId?: string }) => void;
  onSelectInspect?: (summary: { title: string; body: string }) => void;
}

const INVEST_SOURCE_LABELS: Record<string, { zh: string; en: string }> = {
  cls: { zh: "财联社", en: "CLS" },
  cls_telegraph: { zh: "财联社", en: "CLS" },
  eastmoney: { zh: "东方财富", en: "Eastmoney" },
  eastmoney_telegraph: { zh: "东方财富", en: "Eastmoney" },
  eastmoney_news: { zh: "东方财富", en: "Eastmoney" },
  ths: { zh: "同花顺", en: "10jqka" },
  ths_telegraph: { zh: "同花顺", en: "10jqka" },
  ths_news: { zh: "同花顺", en: "10jqka" },
  manual: { zh: "手动录入", en: "Manual" },
  clipping: { zh: "网页剪藏", en: "Clipping" },
};

type DashboardCardId =
  | "todos"
  | "study"
  | "ai_engine"
  | "investing"
  | "crm_plans"
  | "business";

const DEFAULT_CARD_ORDER: DashboardCardId[] = [
  "todos",
  "study",
  "ai_engine",
  "investing",
  "crm_plans",
  "business",
];

const CARD_LAYOUT_STORAGE_KEY = "hm_today_cards_layout_v1";

interface DashboardCardLayout {
  order: DashboardCardId[];
  hidden: DashboardCardId[];
}

function loadCardLayout(): DashboardCardLayout {
  try {
    const raw = localStorage.getItem(CARD_LAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DashboardCardLayout>;
      const validSet = new Set<DashboardCardId>(DEFAULT_CARD_ORDER);
      const rawOrder = Array.isArray(parsed.order)
        ? parsed.order.filter((id): id is DashboardCardId =>
            validSet.has(id as DashboardCardId)
          )
        : [];
      const order: DashboardCardId[] = [
        ...rawOrder,
        ...DEFAULT_CARD_ORDER.filter((id) => !rawOrder.includes(id)),
      ];
      const hidden = Array.isArray(parsed.hidden)
        ? parsed.hidden.filter((id): id is DashboardCardId =>
            validSet.has(id as DashboardCardId)
          )
        : [];
      return { order, hidden };
    }
  } catch {
    // ignore storage errors
  }
  return { order: [...DEFAULT_CARD_ORDER], hidden: [] };
}

function saveCardLayout(layout: DashboardCardLayout): void {
  try {
    localStorage.setItem(CARD_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage errors
  }
}

function formatLocalShortTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.replace("T", " ").slice(5, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function DashboardView({
  refreshSignal,
  hiddenModules = [],
  onNavigate,
  onSelectInspect,
}: Props) {
  const { tx } = useI18n();
  const showTodos = isModuleVisible("todos", hiddenModules);
  const showInbox = isModuleVisible("inbox", hiddenModules);
  const showStudy = isModuleVisible("study", hiddenModules);
  const showInvesting = isModuleVisible("investing", hiddenModules);
  const showBusiness = isModuleVisible("business", hiddenModules);
  const showAgents = isModuleVisible("agents", hiddenModules);
  const showReminders = isModuleVisible("reminders", hiddenModules);
  const [brief, setBrief] = useState<DailyBriefData | null>(null);
  const [loading, setLoading] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [biggestWin, setBiggestWin] = useState("");
  const [lesson, setLesson] = useState("");
  const [tomorrowTop, setTomorrowTop] = useState("");
  const [extraNotes, setExtraNotes] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [cardLayout, setCardLayout] = useState<DashboardCardLayout>(() => loadCardLayout());
  const [layoutPanelOpen, setLayoutPanelOpen] = useState(false);
  const [dragCardId, setDragCardId] = useState<DashboardCardId | null>(null);
  const [dragOverCardId, setDragOverCardId] = useState<DashboardCardId | null>(null);

  const updateCardLayout = (updater: (prev: DashboardCardLayout) => DashboardCardLayout) => {
    setCardLayout((prev) => {
      const next = updater(prev);
      saveCardLayout(next);
      return next;
    });
  };

  const toggleCardHidden = (id: DashboardCardId) => {
    updateCardLayout((prev) => ({
      ...prev,
      hidden: prev.hidden.includes(id)
        ? prev.hidden.filter((x) => x !== id)
        : [...prev.hidden, id],
    }));
  };

  const moveCardByOffset = (id: DashboardCardId, delta: -1 | 1) => {
    updateCardLayout((prev) => {
      const idx = prev.order.indexOf(id);
      if (idx < 0) return prev;
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.order.length) return prev;
      const nextOrder = [...prev.order];
      [nextOrder[idx], nextOrder[targetIdx]] = [nextOrder[targetIdx], nextOrder[idx]];
      return { ...prev, order: nextOrder };
    });
  };

  const reorderCardToTarget = (sourceId: DashboardCardId, targetId: DashboardCardId) => {
    if (sourceId === targetId) return;
    updateCardLayout((prev) => {
      const nextOrder = prev.order.filter((x) => x !== sourceId);
      const targetIdx = nextOrder.indexOf(targetId);
      if (targetIdx < 0) return prev;
      nextOrder.splice(targetIdx, 0, sourceId);
      return { ...prev, order: nextOrder };
    });
  };

  const resetCardLayout = () => {
    const fresh: DashboardCardLayout = { order: [...DEFAULT_CARD_ORDER], hidden: [] };
    setCardLayout(fresh);
    saveCardLayout(fresh);
  };

  const load = async (forceRefresh = true, manualClick = false) => {
    setLoading(true);
    if (manualClick) setNotice(null);
    try {
      const data = manualClick
        ? await api.refreshMorningBrief()
        : await api.getTodayBrief(forceRefresh);
      setBrief(data);
      const ts = new Date().toLocaleTimeString();
      setLastRefreshedAt(ts);
      if (manualClick) {
        setNotice(tx(`驾驶舱数据已刷新（${ts}）`, `Cockpit refreshed (${ts})`));
        window.setTimeout(() => {
          setNotice((prev) => (prev && prev.includes(ts) ? null : prev));
        }, 3000);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(true);
  }, [refreshSignal]);

  const handleToggleTodo = async (id: string, currentStatus: string) => {
    await api.updateTodo(id, { status: currentStatus === "done" ? "todo" : "done" });
    await load(true);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!biggestWin.trim() || !tomorrowTop.trim()) return;
    setLoading(true);
    try {
      const updated = await api.submitEveningReview({
        biggest_win: biggestWin.trim(),
        key_lesson_or_blocker: lesson.trim(),
        tomorrow_top_priority: tomorrowTop.trim(),
        extra_notes: extraNotes.trim(),
        write_to_obsidian: true,
      });
      setBrief(updated);
      setReviewOpen(false);
      setNotice(
        updated.obsidian_note_id
          ? tx(
              `晚间复盘已保存并写入 Obsidian Daily/${updated.date}.md`,
              `Evening review saved to Obsidian Daily/${updated.date}.md`
            )
          : tx(
              "晚间复盘已保存（配置 Obsidian Vault 后将自动同步 Daily Note）",
              "Evening review saved (configure Obsidian Vault to sync Daily Note)"
            )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const m = brief?.morning_brief;
  const stats = m?.stats;
  const ai = m?.ai_summary;
  const study = m?.study_summary;
  const agents = m?.agent_sessions ?? [];
  const quotaPct = ai?.token_used_pct ?? ai?.budget_used_pct ?? ai?.daily_calls_used_pct ?? null;

  const cardMeta: Record<DashboardCardId, { label: string; moduleVisible: boolean }> = {
    todos: {
      label: tx("今日高优 / 到期 Todo", "Priority & Due Todos"),
      moduleVisible: showTodos,
    },
    study: {
      label: tx("K12 学习助手 · 今日伴学", "K12 Study · Today's Snapshot"),
      moduleVisible: showStudy,
    },
    ai_engine: {
      label: tx("AI 引擎 · 近期对话 & Agent 动态", "AI Engine · Chats & Dev Agents"),
      moduleVisible: true,
    },
    investing: {
      label: tx("投研降噪催化（高相关优先）", "Investing Catalysts (High Relevance)"),
      moduleVisible: showInvesting,
    },
    crm_plans: {
      label: tx("今日人脉跟进 & 待复盘交易计划", "CRM Follow-ups & Due Trade Plans"),
      moduleVisible: showBusiness || showInvesting,
    },
    business: {
      label: tx("推进中的商业项目", "Active Business Projects"),
      moduleVisible: showBusiness,
    },
  };

  const renderCardWrapper = (id: DashboardCardId, inner: ReactNode) => {
    const isDragging = dragCardId === id;
    const isDragOver = dragOverCardId === id && dragCardId !== id;
    const orderIdx = cardLayout.order.indexOf(id);
    return (
      <section
        key={id}
        draggable={layoutPanelOpen}
        onDragStart={(e) => {
          if (!layoutPanelOpen) return;
          setDragCardId(id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        }}
        onDragOver={(e) => {
          if (!layoutPanelOpen || !dragCardId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (dragOverCardId !== id) setDragOverCardId(id);
        }}
        onDragLeave={() => {
          if (dragOverCardId === id) setDragOverCardId(null);
        }}
        onDrop={(e) => {
          if (!layoutPanelOpen) return;
          e.preventDefault();
          const source = (e.dataTransfer.getData("text/plain") as DashboardCardId) || dragCardId;
          if (source) reorderCardToTarget(source, id);
          setDragCardId(null);
          setDragOverCardId(null);
        }}
        onDragEnd={() => {
          setDragCardId(null);
          setDragOverCardId(null);
        }}
        className={`hm-surface-card space-y-2.5 rounded-xl border bg-slate-900/55 p-4 transition ${
          isDragOver
            ? "border-indigo-400 ring-2 ring-indigo-500/40"
            : layoutPanelOpen
              ? "border-indigo-500/35"
              : "border-slate-800"
        } ${isDragging ? "opacity-55" : ""}`}
      >
        {layoutPanelOpen && (
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2 text-[11px] text-slate-400">
            <span className="inline-flex cursor-grab items-center gap-1 text-indigo-300 active:cursor-grabbing">
              <GripVertical className="h-3.5 w-3.5" />
              {tx("拖动换位", "Drag to reorder")}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={orderIdx <= 0}
                onClick={() => moveCardByOffset(id, -1)}
                title={tx("前移", "Move earlier")}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={orderIdx < 0 || orderIdx >= cardLayout.order.length - 1}
                onClick={() => moveCardByOffset(id, 1)}
                title={tx("后移", "Move later")}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => toggleCardHidden(id)}
                title={tx("隐藏此板块", "Hide this card")}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-rose-500/20 hover:text-rose-300"
              >
                <EyeOff className="h-3 w-3" />
                {tx("隐藏", "Hide")}
              </button>
            </div>
          </div>
        )}
        {inner}
      </section>
    );
  };

  const renderCardContent = (id: DashboardCardId): ReactNode => {
    switch (id) {
      case "todos":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                {tx("今日高优 / 到期 Todo", "Priority & Due Todos")}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("todos")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("全部待办 →", "All Todos →")}
              </button>
            </div>
            {!m?.focus_todos?.length ? (
              <p className="py-4 text-xs text-slate-500">
                {tx("暂无 P0/P1 或今日到期任务", "No P0/P1 or due tasks today")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {m.focus_todos.slice(0, 6).map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center gap-2.5 rounded-lg bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => void handleToggleTodo(t.id, t.status)}
                      className="text-slate-400 hover:text-emerald-400"
                    >
                      {t.status === "done" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                    <span className="flex-1 truncate text-slate-200">{t.title}</span>
                    {t.due_at && (
                      <span className="font-mono text-[10px] text-slate-500">
                        {t.due_at.slice(5, 10)}
                      </span>
                    )}
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      P{t.priority}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        );

      case "study":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <GraduationCap className="h-3.5 w-3.5 text-teal-400" />
                {tx("K12 学习助手 · 今日伴学", "K12 Study · Today's Snapshot")}
                {study && (
                  <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-normal text-teal-300">
                    {study.profile_name} · {study.grade}
                  </span>
                )}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("study")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("学习辅导 →", "K12 Study →")}
              </button>
            </div>

            {!study ? (
              <div className="space-y-2 py-3 text-xs text-slate-400">
                <p>
                  {tx(
                    "尚未初始化孩子学习档案。放入学校 PDF/Word 试卷后即可一键针对性出题。",
                    "No child study profile initialized yet."
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate("study")}
                  className="rounded-lg bg-indigo-600/20 px-3 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-600/30"
                >
                  {tx("前往配置语数英资料库 →", "Set Up Study Folder →")}
                </button>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs">
                {study.weak_points.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-slate-500">
                      {tx("薄弱考点:", "Weak points:")}
                    </span>
                    {study.weak_points.map((wp) => (
                      <span
                        key={`${wp.subject}-${wp.knowledge_point}`}
                        className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                      >
                        {wp.subject}·{wp.knowledge_point} ({wp.count})
                      </span>
                    ))}
                  </div>
                )}

                {study.due_mistakes.length > 0 ? (
                  <div className="space-y-1.5">
                    {study.due_mistakes.slice(0, 3).map((mk) => (
                      <div
                        key={mk.id}
                        onClick={() => onNavigate("study")}
                        className="cursor-pointer rounded-lg bg-slate-950/70 px-3 py-2 transition hover:bg-slate-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-teal-300">
                            {mk.subject} · {mk.knowledge_point}
                          </span>
                          {mk.next_review_at && (
                            <span className="font-mono text-[10px] text-amber-300">
                              {tx("复盘", "Review")} {mk.next_review_at.slice(5, 10)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {mk.question_text}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : study.recent_quizzes.length > 0 ? (
                  <div className="space-y-1.5">
                    {study.recent_quizzes.slice(0, 3).map((qz) => (
                      <div
                        key={qz.id}
                        onClick={() => onNavigate("study")}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2 transition hover:bg-slate-900"
                      >
                        <span className="truncate text-slate-200">{qz.title}</span>
                        <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                          {qz.status === "completed"
                            ? `${qz.correct_count}/${qz.total_count} ${tx("对", "ok")}`
                            : `${qz.total_count} ${tx("题待批改", "pending")}`}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-2 text-slate-500">
                    {tx(
                      `已索引 ${study.materials_count} 份校内资料，暂无待复盘错题，随时可生成同步练习卷。`,
                      `${study.materials_count} materials indexed, 0 active mistakes.`
                    )}
                  </p>
                )}
              </div>
            )}
          </>
        );

      case "ai_engine":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                {tx("AI 引擎 · 近期对话 & Agent 动态", "AI Engine · Chats & Dev Agents")}
              </h2>
              <div className="flex items-center gap-2.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onNavigate("llm")}
                  className="text-slate-400 hover:text-indigo-300"
                >
                  {tx("额度明细", "Quota")}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate("chat")}
                  className="text-indigo-400 hover:underline"
                >
                  {tx("AI 对话 →", "AI Chat →")}
                </button>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              {ai && (
                <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-200">
                      {ai.configured
                        ? `${ai.provider_name} · ${ai.model}`
                        : tx("未配置默认大模型", "No default LLM configured")}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {tx("本月", "Month")} {formatTokens(ai.month_tokens)} tok · ¥
                      {(ai.month_cost_usd * (ai.usd_to_cny_rate || 7.25)).toFixed(2)}
                    </span>
                  </div>
                  {quotaPct !== null && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${
                          ai.alert_triggered ? "bg-amber-500" : "bg-indigo-500"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, quotaPct))}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {ai && ai.recent_conversations.length > 0 && (
                <div className="space-y-1">
                  {ai.recent_conversations.map((conv) => (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => onNavigate("chat", { conversationId: conv.id })}
                      className="flex w-full items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-3 py-1.5 text-left transition hover:bg-slate-900"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                        <span className="truncate text-slate-200">{conv.title}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-slate-500">
                        {conv.model && <span className="hidden sm:inline">{conv.model}</span>}
                        <span>{conv.message_count}</span>
                        <ArrowUpRight className="h-3 w-3 text-indigo-400" />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {agents.length > 0 && (
                <div className="space-y-1 border-t border-slate-800/70 pt-2">
                  {agents.slice(0, 2).map((ag) => (
                    <button
                      key={ag.id}
                      type="button"
                      onClick={() => onNavigate("agents")}
                      className="flex w-full items-center justify-between gap-2 rounded-lg bg-slate-950/60 px-3 py-1.5 text-left transition hover:bg-slate-900"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Bot className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate text-slate-200">{ag.title}</span>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                          ag.status === "waiting_approval"
                            ? "bg-amber-500/20 text-amber-300"
                            : ag.status === "running"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {ag.provider} · {ag.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {(!ai || ai.recent_conversations.length === 0) && agents.length === 0 && (
                <p className="py-2 text-slate-500">
                  {tx("暂无近期 AI 对话或 AI 编程会话。", "No recent AI chats or coding sessions.")}
                </p>
              )}
            </div>
          </>
        );

      case "investing":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <TrendingUp className="h-3.5 w-3.5 text-rose-400" />
                {tx("投研降噪催化（高相关优先）", "Investing Catalysts (High Relevance)")}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("investing")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("投资助手 →", "Investing →")}
              </button>
            </div>
            {!m?.invest_catalysts?.length ? (
              <p className="py-4 text-xs text-slate-500">
                {tx(
                  "暂无催化事件，可在「投资助手」同步财联社/东财/同花顺快讯或录入情报",
                  "No catalysts yet. Sync market news feeds in Investing."
                )}
              </p>
            ) : (
              <div className="space-y-2">
                {m.invest_catalysts.slice(0, 3).map((evt) => {
                  const srcMeta = evt.source ? INVEST_SOURCE_LABELS[evt.source] : undefined;
                  const sourceLabel = srcMeta
                    ? tx(srcMeta.zh, srcMeta.en)
                    : evt.source || tx("快讯", "Feed");
                  const collectedStr = formatLocalShortTime(evt.created_at || evt.published_at);
                  return (
                    <div
                      key={evt.id}
                      onClick={() =>
                        onSelectInspect?.({
                          title: evt.title,
                          body: `[${sourceLabel}${collectedStr ? ` · ${collectedStr}` : ""}]\n\n${evt.ai_impact_analysis || evt.title}`,
                        })
                      }
                      className="cursor-pointer rounded-lg bg-slate-950/70 p-2.5 text-xs hover:bg-slate-900"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            evt.sentiment === "bullish"
                              ? "bg-rose-500/20 text-rose-300"
                              : evt.sentiment === "bearish"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          {evt.sentiment === "bullish"
                            ? tx("利好", "Bullish")
                            : evt.sentiment === "bearish"
                              ? tx("利空", "Bearish")
                              : tx("中性", "Neutral")}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-amber-300">
                          {evt.relevance_score}
                          {tx("分", " pts")}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-100">
                          {evt.title}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                        <span className="rounded border border-slate-800 bg-slate-900/90 px-1.5 py-0.5 text-slate-300">
                          {tx("来源", "Src")}: {sourceLabel}
                        </span>
                        {collectedStr && (
                          <span className="font-mono">
                            {tx("采集于", "Collected")} {collectedStr}
                          </span>
                        )}
                      </div>
                      {evt.ai_impact_analysis && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                          {evt.ai_impact_analysis}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        );

      case "crm_plans":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <Users className="h-3.5 w-3.5 text-cyan-400" />
                {tx("今日人脉跟进 & 待复盘交易计划", "CRM Follow-ups & Due Trade Plans")}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("business")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("人脉 CRM →", "CRM →")}
              </button>
            </div>
            {!m?.due_followups?.length && !m?.due_invest_plans?.length ? (
              <p className="py-4 text-xs text-slate-500">
                {tx("今日无到期跟进或交易复盘提醒", "No due follow-ups or trade reviews today")}
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {m?.due_followups?.map((c) => (
                  <div key={c.id} className="rounded-lg bg-slate-950/70 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-cyan-300">
                        {c.name} {c.role_or_company ? `· ${c.role_or_company}` : ""}
                      </span>
                      <span className="text-[10px] text-amber-300">
                        {tx("跟进日", "Due")} {c.next_followup_at?.slice(0, 10)}
                      </span>
                    </div>
                    {c.notes_summary && (
                      <p className="mt-1 text-[11px] text-slate-400">{c.notes_summary}</p>
                    )}
                  </div>
                ))}
                {m?.due_invest_plans?.map((p) => (
                  <div key={p.id} className="rounded-lg bg-slate-950/70 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-rose-300">
                        {tx("交易复盘", "Trade Review")}：{p.asset_name} ({p.asset_symbol}) [
                        {p.direction.toUpperCase()}]
                      </span>
                      <span className="text-[10px] text-amber-300">
                        {p.review_due_at?.slice(0, 10)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">{p.entry_logic}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        );

      case "business":
        return (
          <>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <Briefcase className="h-3.5 w-3.5 text-emerald-400" />
                {tx("推进中的商业项目", "Active Business Projects")}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("business")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("商业看板 →", "Business →")}
              </button>
            </div>
            {!m?.active_projects?.length ? (
              <p className="py-4 text-xs text-slate-500">
                {tx("暂无处于验证中/立项推进的商业项目", "No active business projects yet")}
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {m.active_projects.map((p) => (
                  <div key={p.id} className="rounded-lg bg-slate-950/70 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-100">{p.title}</span>
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        {p.stage}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {tx("下一步", "Next")}：{p.next_action || tx("未填写", "N/A")} ·{" "}
                      {tx("营收", "Rev")} ¥{p.actual_revenue} / {tx("预算", "Budget")} ¥
                      {p.estimated_cost}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        );
    }
  };

  const visibleOrderedCards = cardLayout.order.filter(
    (id) => cardMeta[id].moduleVisible && !cardLayout.hidden.includes(id)
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Sun className="h-5 w-5 shrink-0 text-amber-400" />
            <span className="truncate">
              {tx("今日驾驶舱", "Today Cockpit")} ({brief?.date ?? "Today"})
            </span>
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {tx(
              "实时聚合：高优待办 · K12 学习助手 · AI 额度与对话 · AI 编程助手 · 投研催化 · 商业助手 · 晚间复盘",
              "Live Cockpit: Priority Todos · K12 Study · AI Quota & Chat · AI Coding · Investing · Business"
            )}
            {lastRefreshedAt && (
              <span className="ml-2 font-mono text-[11px] text-slate-500">
                {tx(`更新于 ${lastRefreshedAt}`, `Updated ${lastRefreshedAt}`)}
              </span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Icon-only Customize Cards button with instant hover tip */}
          <div className="group relative">
            <button
              type="button"
              onClick={() => setLayoutPanelOpen((v) => !v)}
              aria-label={tx("自定义板块", "Customize Cards")}
              title={tx("自定义板块（调整顺序与显示/隐藏）", "Customize Cards (Order & Visibility)")}
              className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                layoutPanelOpen
                  ? "border-indigo-500/60 bg-indigo-600/20 text-indigo-200"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {cardLayout.hidden.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-indigo-500 px-0.5 text-[9px] font-semibold text-white">
                  {cardLayout.hidden.length}
                </span>
              )}
            </button>
            <span className="pointer-events-none absolute right-0 top-full z-30 mt-1.5 whitespace-nowrap rounded-md border border-slate-700 bg-slate-950/95 px-2 py-1 text-[11px] text-slate-200 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
              {tx("自定义板块", "Customize Cards")}
            </span>
          </div>

          {/* Icon-only Refresh button with instant hover tip */}
          <div className="group relative">
            <button
              type="button"
              disabled={loading}
              onClick={() => void load(true, true)}
              aria-label={tx("刷新数据", "Refresh Data")}
              title={loading ? tx("正在刷新数据...", "Refreshing...") : tx("刷新数据", "Refresh Data")}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <span className="pointer-events-none absolute right-0 top-full z-30 mt-1.5 whitespace-nowrap rounded-md border border-slate-700 bg-slate-950/95 px-2 py-1 text-[11px] text-slate-200 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
              {loading ? tx("刷新中...", "Refreshing...") : tx("刷新数据", "Refresh Data")}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setReviewOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white transition hover:bg-indigo-500"
          >
            <Moon className="h-3.5 w-3.5" />
            {tx("晚间 3 分钟复盘", "3-Min Evening Review")}
          </button>
        </div>
      </div>

      {/* Quick Launch Action Strip */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[
          {
            label: tx("进入 AI 对话", "AI Chat"),
            icon: MessageSquare,
            mod: "chat" as ModuleId,
            accent: "text-indigo-400",
          },
          {
            label: tx("K12 针对性出题", "K12 Study"),
            icon: GraduationCap,
            mod: "study" as ModuleId,
            accent: "text-teal-400",
          },
          {
            label: tx("速记收件箱", "Quick Inbox"),
            icon: Inbox,
            mod: "inbox" as ModuleId,
            accent: "text-amber-400",
          },
          {
            label: tx("AI 编程助手", "AI Coding"),
            icon: Bot,
            mod: "agents" as ModuleId,
            accent: "text-emerald-400",
          },
          {
            label: tx("大模型与额度", "LLM & Quota"),
            icon: Cpu,
            mod: "llm" as ModuleId,
            accent: "text-sky-400",
          },
          {
            label: tx("知识笔记", "Notes"),
            icon: BookOpen,
            mod: "obsidian" as ModuleId,
            accent: "text-violet-400",
          },
        ]
          .filter((item) => isModuleVisible(item.mod, hiddenModules))
          .map((item) => {
          const Icon = item.icon;
  return (
            <button
              key={item.mod}
              type="button"
              onClick={() => onNavigate(item.mod)}
              className="hm-surface-card inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-slate-200 transition hover:border-indigo-500/45 hover:text-indigo-300"
            >
              <Icon className={`h-3.5 w-3.5 ${item.accent}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* Balanced KPI Strip (respects visible modules) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {showTodos && (
          <button
            type="button"
            onClick={() => onNavigate("todos")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/65 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">{tx("今日重点 Todo", "Focus Todos")}</div>
            <div className="mt-1 text-xl font-semibold text-slate-100">{stats?.focus_todos ?? 0}</div>
            <div className="mt-0.5 text-[10px] text-slate-500">
              {tx(`全部未完成 ${stats?.open_todos ?? 0}`, `${stats?.open_todos ?? 0} total open`)}
            </div>
          </button>
        )}

        {showInbox && (
          <button
            type="button"
            onClick={() => onNavigate("inbox")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/65 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">{tx("待分诊收件箱", "Pending Inbox")}</div>
            <div className="mt-1 text-xl font-semibold text-slate-100">
              {stats?.pending_inbox ?? 0}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500">
              {tx(`活跃提醒 ${stats?.active_reminders ?? 0}`, `${stats?.active_reminders ?? 0} reminders`)}
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => onNavigate("llm")}
          className={`hm-surface-card rounded-xl border p-3 text-left transition ${
            stats?.ai_quota_alert
              ? "border-amber-500/50 bg-amber-500/10 hover:border-amber-400"
              : "border-slate-800 bg-slate-900/65 hover:border-indigo-500/40"
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{tx("今日 AI 调用", "AI Calls Today")}</span>
            {stats?.ai_quota_alert && <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />}
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-semibold text-slate-100">
              {stats?.ai_today_calls ?? 0}
            </span>
            {quotaPct !== null && (
              <span
                className={`font-mono text-[10px] ${
                  stats?.ai_quota_alert ? "text-amber-300" : "text-indigo-300"
                }`}
              >
                {quotaPct}%
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[10px] text-slate-500">
            {tx("本月", "Month")} {formatTokens(stats?.ai_month_tokens ?? 0)} tok
          </div>
        </button>

        {(showBusiness || showInvesting) && (
          <button
            type="button"
            onClick={() => onNavigate(showBusiness ? "business" : "investing")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/65 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">
              {showBusiness
                ? tx("活跃商业 / 跟进", "Business / CRM")
                : tx("投研关注标的", "Tracked Assets")}
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-slate-100">
                {showBusiness ? (stats?.active_projects ?? 0) : (stats?.tracked_assets ?? 0)}
              </span>
              {showBusiness && (stats?.due_followups ?? 0) > 0 && (
                <span className="rounded bg-cyan-500/20 px-1 py-0.5 text-[10px] text-cyan-300">
                  {stats?.due_followups} {tx("待跟进", "due")}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500">
              {showInvesting
                ? tx(`投研关注 ${stats?.tracked_assets ?? 0} 标的`, `${stats?.tracked_assets ?? 0} assets`)
                : tx("商业项目推进中", "Active projects")}
            </div>
          </button>
        )}

        {showStudy && (
          <button
            type="button"
            onClick={() => onNavigate("study")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/65 p-3 text-left transition hover:border-teal-500/45"
          >
            <div className="text-[11px] text-slate-400">{tx("K12 待复盘错题", "K12 Mistakes")}</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-teal-300">
                {stats?.study_unmastered_mistakes ?? 0}
              </span>
              {(stats?.study_due_mistakes ?? 0) > 0 && (
                <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] text-amber-300">
                  {stats?.study_due_mistakes} {tx("到期", "due")}
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate text-[10px] text-slate-500">
              {study
                ? `${study.grade} · ${study.materials_count} 份资料`
                : tx("点击开启伴学", "Open K12 Study")}
            </div>
          </button>
        )}

        {showAgents && (
          <button
            type="button"
            onClick={() => onNavigate("agents")}
            className={`hm-surface-card rounded-xl border p-3 text-left transition ${
              (stats?.waiting_approvals ?? 0) > 0
                ? "border-amber-500/50 bg-amber-500/10 hover:border-amber-400"
                : "border-slate-800 bg-slate-900/65 hover:border-indigo-500/40"
            }`}
          >
            <div className="text-[11px] text-slate-400">{tx("AI 编程助手", "AI Coding")}</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl font-semibold text-slate-100">
                {stats?.running_agents ?? 0}
              </span>
              <span className="text-[10px] text-slate-400">{tx("运行中", "active")}</span>
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500">
              {(stats?.waiting_approvals ?? 0) > 0 ? (
                <span className="text-amber-300">
                  {stats?.waiting_approvals} {tx("项待审批", "waiting approval")}
                </span>
              ) : (
                tx(`共 ${agents.length} 个近期会话`, `${agents.length} recent sessions`)
              )}
            </div>
          </button>
        )}
      </div>

      {/* Evening 3-Min Review Drawer */}
      {reviewOpen && (
        <form
          onSubmit={handleSubmitReview}
          className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-900/90 p-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-indigo-200">
              {tx(
                "晚间 3 分钟极简复盘（自动汇总今日 Todo、K12 练习与 AI 使用并写入 Obsidian Daily/）",
                "3-Min Evening Review (auto-summarizes Todos, K12 & AI usage to Obsidian Daily/)"
              )}
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">
                {tx("1. 今日最大进展是什么？ *", "1. Biggest win today? *")}
              </span>
              <textarea
                rows={2}
                required
                value={biggestWin}
                onChange={(e) => setBiggestWin(e.target.value)}
                placeholder={tx(
                  "完成了哪些核心交付或关键决策...",
                  "Key milestones or decisions completed..."
                )}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100 outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">
                {tx("2. 今日关键教训 / 阻塞点？", "2. Key lesson or blocker?")}
              </span>
              <textarea
                rows={2}
                value={lesson}
                onChange={(e) => setLesson(e.target.value)}
                placeholder={tx(
                  "哪里浪费了时间或需要调整纪律...",
                  "What slowed you down or needs adjustment..."
                )}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100 outline-none"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="text-slate-300">
              {tx("3. 明日最核心的 1 件事？ *", "3. #1 priority for tomorrow? *")}
            </span>
            <input
              required
              value={tomorrowTop}
              onChange={(e) => setTomorrowTop(e.target.value)}
              placeholder={tx(
                "明天只要完成这件事，就算胜利...",
                "Finishing this one thing makes tomorrow a win..."
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none"
            />
          </label>
          <input
            value={extraNotes}
            onChange={(e) => setExtraNotes(e.target.value)}
            placeholder={tx("补充随笔（可选）", "Extra notes (optional)")}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              {tx("取消", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              {tx("生成并归档至 Daily Note", "Save & Archive to Daily Note")}
            </button>
          </div>
        </form>
      )}

      {/* Customizable 6-Card Layout Panel */}
      {layoutPanelOpen && (
        <section className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-900/90 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 font-semibold text-indigo-200">
                <LayoutGrid className="h-4 w-4 text-indigo-400" />
                {tx("自定义首页 6 大板块（排序与显隐）", "Customize 6 Cockpit Cards (Order & Visibility)")}
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {tx(
                  "可直接拖动下方板块或点击上下箭头更换位置，也可按需隐藏或恢复任意板块。",
                  "Drag cards below or use arrows to reorder, and toggle visibility per card."
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetCardLayout}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                {tx("恢复默认", "Reset Default")}
              </button>
              <button
                type="button"
                onClick={() => setLayoutPanelOpen(false)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
              >
                <X className="h-3 w-3" />
                {tx("完成", "Done")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {cardLayout.order.map((id, idx) => {
              const meta = cardMeta[id];
              const isHidden = cardLayout.hidden.includes(id);
              const moduleOff = !meta.moduleVisible;
              return (
                <div
                  key={id}
                  draggable
                  onDragStart={(e) => {
                    setDragCardId(id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverCardId !== id) setDragOverCardId(id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const src = (e.dataTransfer.getData("text/plain") as DashboardCardId) || dragCardId;
                    if (src) reorderCardToTarget(src, id);
                    setDragCardId(null);
                    setDragOverCardId(null);
                  }}
                  onDragEnd={() => {
                    setDragCardId(null);
                    setDragOverCardId(null);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                    dragOverCardId === id && dragCardId !== id
                      ? "border-indigo-400 bg-indigo-500/15"
                      : isHidden || moduleOff
                        ? "border-slate-800 bg-slate-950/40 opacity-65"
                        : "border-slate-700/80 bg-slate-950/75"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-500" />
                    <span className="truncate font-medium text-slate-200">{meta.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCardByOffset(id, -1)}
                      title={tx("前移", "Move up")}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-25"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === cardLayout.order.length - 1}
                      onClick={() => moveCardByOffset(id, 1)}
                      title={tx("后移", "Move down")}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-25"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={moduleOff}
                      onClick={() => toggleCardHidden(id)}
                      title={
                        moduleOff
                          ? tx("该模块已在工作台设置中隐藏", "Module hidden in Workspace settings")
                          : isHidden
                            ? tx("显示该板块", "Show card")
                            : tx("隐藏该板块", "Hide card")
                      }
                      className={`ml-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                        isHidden || moduleOff
                          ? "bg-slate-800 text-slate-400 hover:text-slate-200"
                          : "bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600/35"
                      }`}
                    >
                      {isHidden || moduleOff ? (
                        <>
                          <EyeOff className="h-3 w-3" />
                          {moduleOff ? tx("模块已关", "Off") : tx("已隐藏", "Hidden")}
                        </>
                      ) : (
                        <>
                          <Eye className="h-3 w-3" />
                          {tx("显示", "Shown")}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main 2-Column Cockpit (customizable order & visibility) */}
      {visibleOrderedCards.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleOrderedCards.map((cardId) =>
            renderCardWrapper(cardId, renderCardContent(cardId))
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
          <p>{tx("当前已隐藏全部首页板块。", "All cockpit cards are currently hidden.")}</p>
          <button
            type="button"
            onClick={() => setLayoutPanelOpen(true)}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            {tx("恢复显示板块", "Show Cards")}
          </button>
        </div>
      )}

      {/* Scheduled AI Routine Digests synced to Today Brief */}
      {showReminders &&
        Array.isArray((m as Record<string, unknown> | undefined)?.routine_digests) &&
        ((m as Record<string, unknown>).routine_digests as Array<Record<string, string>>).length >
          0 && (
          <section className="hm-surface-card space-y-2.5 rounded-xl border border-indigo-500/30 bg-slate-900/55 p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                {tx("AI 定时自动化今日播报", "Scheduled AI Routine Digests")}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("reminders")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("管理自动化 →", "Manage Routines →")}
              </button>
            </div>
            <div className="space-y-2">
              {((m as Record<string, unknown>).routine_digests as Array<Record<string, string>>).map(
                (item, idx) => (
                  <div
                    key={`${item.routine_id || idx}`}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{item.routine_name}</span>
                      <span className="text-[10px] text-slate-500">
                        {formatLocalShortTime(item.updated_at)}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">
                      {item.summary}
                    </p>
                  </div>
                )
              )}
            </div>
          </section>
        )}

      {/* Saved Evening Review Preview */}
      {brief?.evening_review_md && (
        <section className="hm-surface-card space-y-2 rounded-xl border border-slate-800 bg-slate-900/45 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-indigo-300">
              {tx("今日晚间复盘归档", "Today's Evening Review")}
            </h2>
            {brief.obsidian_note_id && (
              <button
                type="button"
                onClick={() =>
                  onNavigate("obsidian", { docId: brief.obsidian_note_id ?? undefined })
                }
                className="text-[11px] text-cyan-400 hover:underline"
              >
                {tx("在 Obsidian 视图打开 →", "Open in Obsidian →")}
              </button>
            )}
          </div>
          <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-300">
            {brief.evening_review_md}
          </pre>
        </section>
      )}
    </div>
  );
}
