import { useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BookOpen,
  Bot,
  Briefcase,
  CheckSquare,
  Compass,
  Cpu,
  GraduationCap,
  Heart,
  Home,
  Inbox,
  Info,
  LayoutGrid,
  MessageSquare,
  Mic,
  Moon,
  Package,
  Plug,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react";
import { LOCALE_OPTIONS, useI18n, type TranslationKey } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { ModuleId } from "@/lib/types";
import { isVoiceSupported, startVoiceCapture, type VoiceRecorderSession } from "@/lib/voice";
import { isModuleVisible } from "@/lib/workspace";

interface Props {
  activeModule: ModuleId;
  hiddenModules?: ModuleId[];
  onSelectModule: (m: ModuleId) => void;
  onVoiceAsk?: (text: string) => void;
  onOpenCommandPalette: () => void;
  onOpenOnboarding?: () => void;
  wsConnected: boolean;
  chatStreaming?: boolean;
  waitingApprovals?: number;
  availableUpdateVersion?: string | null;
  onOpenUpdatePopup?: () => void;
  children: ReactNode;
}

interface ModuleCardMeta {
  shortZh: string;
  shortEn: string;
  labelKey: TranslationKey;
  shortKey?: TranslationKey;
  descZh: string;
  descEn: string;
  icon: typeof Inbox;
  accent: string;
}

const MODULE_META: Record<ModuleId, ModuleCardMeta> = {
  today: {
    shortZh: "今日",
    shortEn: "Today",
    labelKey: "nav.today",
    shortKey: "nav.todayShort",
    descZh: "一屏聚合今日待办、提醒与动态",
    descEn: "Daily overview & cockpit",
    icon: Home,
    accent: "text-amber-400 bg-amber-500/15",
  },
  chat: {
    shortZh: "对话",
    shortEn: "Chat",
    labelKey: "nav.chat",
    shortKey: "nav.chatShort",
    descZh: "多模型对话、联网阅读与个人助理",
    descEn: "Multi-model AI assistant",
    icon: MessageSquare,
    accent: "text-indigo-400 bg-indigo-500/15",
  },
  plugins: {
    shortZh: "插件",
    shortEn: "Plugins",
    labelKey: "nav.plugins",
    descZh: "MCP、技能、记忆、联网搜索与语音",
    descEn: "MCP, skills, memory, search & STT",
    icon: Plug,
    accent: "text-emerald-400 bg-emerald-500/15",
  },
  inbox: {
    shortZh: "收件箱",
    shortEn: "Inbox",
    labelKey: "nav.inbox",
    shortKey: "nav.inboxShort",
    descZh: "闪念速记与 AI 自动分诊流转",
    descEn: "Quick capture & AI triage",
    icon: Inbox,
    accent: "text-amber-300 bg-amber-500/15",
  },
  obsidian: {
    shortZh: "笔记",
    shortEn: "Notes",
    labelKey: "nav.obsidian",
    descZh: "自定义目录、文档导入与语义检索",
    descEn: "Markdown notes & RAG",
    icon: BookOpen,
    accent: "text-violet-400 bg-violet-500/15",
  },
  todos: {
    shortZh: "待办",
    shortEn: "Todos",
    labelKey: "nav.todos",
    descZh: "P0–P3 优先级清单与项目关联",
    descEn: "Priority tasks & checklists",
    icon: CheckSquare,
    accent: "text-sky-400 bg-sky-500/15",
  },
  reminders: {
    shortZh: "提醒",
    shortEn: "Alerts",
    labelKey: "nav.reminders",
    descZh: "定时提醒与自然语言 AI 自动化",
    descEn: "Reminders & AI routines",
    icon: Bell,
    accent: "text-rose-400 bg-rose-500/15",
  },
  investing: {
    shortZh: "投资",
    shortEn: "Invest",
    labelKey: "nav.investing",
    descZh: "多品类行情、F10 档案与快讯降噪",
    descEn: "Watchlist, F10 & catalysts",
    icon: TrendingUp,
    accent: "text-rose-400 bg-rose-500/15",
  },
  business: {
    shortZh: "商业",
    shortEn: "Biz",
    labelKey: "nav.business",
    descZh: "商业项目漏斗与人脉跟进 CRM",
    descEn: "Projects & contacts CRM",
    icon: Briefcase,
    accent: "text-emerald-400 bg-emerald-500/15",
  },
  study: {
    shortZh: "K12",
    shortEn: "K12",
    labelKey: "nav.study",
    descZh: "校内资料、针对性出题与拍照讲题",
    descEn: "Study materials & quizzes",
    icon: GraduationCap,
    accent: "text-teal-400 bg-teal-500/15",
  },
  agents: {
    shortZh: "编程",
    shortEn: "Coding",
    labelKey: "nav.agents",
    shortKey: "nav.agentsShort",
    descZh: "远程调度本地编码 CLI 与审批",
    descEn: "Local coding CLI console",
    icon: Bot,
    accent: "text-emerald-400 bg-emerald-500/15",
  },
  software: {
    shortZh: "软件",
    shortEn: "Apps",
    labelKey: "nav.software",
    shortKey: "nav.softwareShort",
    descZh: "常用软件资产与续费到期管理",
    descEn: "Software catalog & renewals",
    icon: Package,
    accent: "text-cyan-400 bg-cyan-500/15",
  },
  toolbox: {
    shortZh: "工具箱",
    shortEn: "Tools",
    labelKey: "nav.toolbox",
    descZh: "天气、翻译、计算器与二维码",
    descEn: "Weather, translate & QR",
    icon: Wrench,
    accent: "text-orange-400 bg-orange-500/15",
  },
  costs: {
    shortZh: "账本",
    shortEn: "Costs",
    labelKey: "nav.costs",
    descZh: "多币种订阅开销与项目 ROI",
    descEn: "Multi-currency cost ledger",
    icon: Wallet,
    accent: "text-lime-400 bg-lime-500/15",
  },
  llm: {
    shortZh: "大模型",
    shortEn: "LLM",
    labelKey: "nav.llm",
    descZh: "多厂商接口、故障切换与额度",
    descEn: "LLM providers & quotas",
    icon: SlidersHorizontal,
    accent: "text-indigo-400 bg-indigo-500/15",
  },
  settings: {
    shortZh: "设置",
    shortEn: "Settings",
    labelKey: "nav.settings",
    descZh: "主题、微信联动、备份与模块开关",
    descEn: "Themes, WeChat & backups",
    icon: Settings,
    accent: "text-slate-300 bg-slate-700/40",
  },
  about: {
    shortZh: "关于",
    shortEn: "About",
    labelKey: "nav.about",
    descZh: "版本检查、更新日志与安装包",
    descEn: "Version, changelog & downloads",
    icon: Info,
    accent: "text-sky-400 bg-sky-500/15",
  },
};

const BOTTOM_TAB_PRIORITY: ModuleId[] = [
  "today",
  "chat",
  "inbox",
  "agents",
  "obsidian",
  "todos",
  "reminders",
  "investing",
  "study",
  "business",
  "software",
  "costs",
  "toolbox",
  "llm",
  "settings",
];

const MORE_HUB_GROUPS: Array<{ titleZh: string; titleEn: string; items: ModuleId[] }> = [
  {
    titleZh: "日常执行",
    titleEn: "Daily Execution",
    items: ["today", "chat", "inbox", "obsidian", "todos", "reminders"],
  },
  {
    titleZh: "垂直助手",
    titleEn: "Domain Assistants",
    items: ["investing", "business", "study", "agents"],
  },
  {
    titleZh: "工具与资产",
    titleEn: "Tools & Assets",
    items: ["software", "toolbox", "costs"],
  },
  {
    titleZh: "模型与系统",
    titleEn: "Models & System",
    items: ["plugins", "llm", "settings", "about"],
  },
];

export function MobileShell({
  activeModule,
  hiddenModules = [],
  onSelectModule,
  onVoiceAsk,
  onOpenCommandPalette,
  onOpenOnboarding,
  wsConnected,
  chatStreaming = false,
  waitingApprovals = 0,
  availableUpdateVersion,
  onOpenUpdatePopup,
  children,
}: Props) {
  const { locale, setLocale, t, tx } = useI18n();
  const { theme, cycleTheme } = useTheme();
  const [moreOpen, setMoreOpen] = useState(false);
  const [holdingVoice, setHoldingVoice] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const voiceSessionRef = useRef<VoiceRecorderSession | null>(null);

  const beginHoldToTalk = async () => {
    if (holdingVoice) return;
    try {
      setHoldingVoice(true);
      setVoiceHint(tx("🎙️ 正在录音，松开发送给个人助理...", "🎙️ Listening... release to send"));
      const session = await startVoiceCapture({
        lang: locale,
        preferServerStt: true,
        onInterim: (interim) => {
          if (interim) setVoiceHint(`🎙️ ${interim}`);
        },
      });
      voiceSessionRef.current = session;
    } catch (err) {
      setHoldingVoice(false);
      setVoiceHint(err instanceof Error ? err.message : String(err));
      window.setTimeout(() => setVoiceHint(null), 2600);
    }
  };

  const endHoldToTalk = async () => {
    if (!holdingVoice) return;
    setHoldingVoice(false);
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    if (!session) {
      setVoiceHint(null);
      return;
    }
    setVoiceHint(tx("正在转写语音...", "Transcribing..."));
    const res = await session.stop();
    if (res.text.trim()) {
      setVoiceHint(null);
      setMoreOpen(false);
      onVoiceAsk?.(res.text.trim());
    } else {
      setVoiceHint(res.error || tx("未识别到语音内容", "No speech detected"));
      window.setTimeout(() => setVoiceHint(null), 2400);
    }
  };

  const cycleLocale = () => {
    const idx = LOCALE_OPTIONS.findIndex((o) => o.id === locale);
    const next = LOCALE_OPTIONS[(idx + 1) % LOCALE_OPTIONS.length];
    setLocale(next.id);
  };

  const currentLocaleShort =
    LOCALE_OPTIONS.find((o) => o.id === locale)?.shortLabel ?? "简";
  const ThemeIcon =
    theme === "scifi" ? Cpu : theme === "cozy" ? Heart : theme === "light" ? Sun : Moon;

  // First 4 bottom tabs dynamically backfilled from visible modules + fixed 5th "更多" tab
  const primaryTabs = BOTTOM_TAB_PRIORITY.filter((id) =>
    isModuleVisible(id, hiddenModules)
  ).slice(0, 4);
  const primaryTabSet = new Set(primaryTabs);
  const moreTabActive = moreOpen || !primaryTabSet.has(activeModule);
  const showInboxFab = !moreOpen && isModuleVisible("inbox", hiddenModules) && activeModule !== "chat";

  const handlePickModule = (id: ModuleId) => {
    setMoreOpen(false);
    onSelectModule(id);
  };

  return (
    <div className="hm-shell-bg flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Clean Single-Row Top Header (Safe-Area Aware) */}
      <header
        className="hm-header-chrome shrink-0 border-b border-slate-800 bg-slate-950/95 backdrop-blur-md"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="flex h-11 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-amber-400"}`}
            />
            <span className="truncate text-sm font-semibold">Hyperman</span>
            {availableUpdateVersion && (
              <button
                type="button"
                onClick={() =>
                  onOpenUpdatePopup ? onOpenUpdatePopup() : handlePickModule("about")
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 active:scale-95"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                <span>{tx(`更新 v${availableUpdateVersion}`, `v${availableUpdateVersion}`)}</span>
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onOpenOnboarding && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="rounded-lg p-1.5 text-indigo-400 hover:bg-slate-900 active:scale-95"
                aria-label={tx("新手引导", "Quick Start Guide")}
                title={tx("新手引导", "Quick Start Guide")}
              >
                <Compass className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={cycleTheme}
              className="rounded-lg p-1.5 text-indigo-400 hover:bg-slate-900 active:scale-95"
              aria-label={t("theme.label")}
              title={t("theme.label")}
            >
              <ThemeIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={cycleLocale}
              className="rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-900 active:scale-95"
              aria-label={t("lang.label")}
              title={t("lang.label")}
            >
              {currentLocaleShort}
            </button>
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-900 active:scale-95"
              aria-label="Search"
              title={tx("搜索", "Search")}
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handlePickModule("settings")}
              className={`rounded-lg p-1.5 active:scale-95 ${
                !moreOpen && activeModule === "settings"
                  ? "bg-indigo-600/20 text-indigo-300"
                  : "text-slate-300 hover:bg-slate-900"
              }`}
              aria-label={t("nav.settings")}
              title={t("nav.settings")}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-3"
        style={{ paddingBottom: "calc(5rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {moreOpen ? (
          <div className="space-y-4 pb-4">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-base font-semibold text-slate-100">
                  {tx("全部功能", "All Features")}
                </h1>
                <p className="text-[11px] text-slate-400">
                  {tx("轻触任意卡片直达对应工作台模块", "Tap any card to open a workbench module")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 active:scale-95"
              >
                {tx("返回当前页", "Back")}
              </button>
            </div>

            {MORE_HUB_GROUPS.map((group) => {
              const visibleItems = group.items.filter((id) =>
                isModuleVisible(id, hiddenModules)
              );
              if (visibleItems.length === 0) return null;
              return (
                <section key={group.titleEn} className="space-y-2">
                  <h2 className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {tx(group.titleZh, group.titleEn)}
                  </h2>
                  <div className="grid grid-cols-2 gap-2.5">
                    {visibleItems.map((id) => {
                      const meta = MODULE_META[id];
                      const Icon = meta.icon;
                      const isCurrent = activeModule === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handlePickModule(id)}
                          className={`hm-surface-card relative flex items-start gap-2.5 rounded-xl border p-3 text-left transition active:scale-[0.98] ${
                            isCurrent
                              ? "border-indigo-500/60 bg-indigo-600/15"
                              : "border-slate-800 bg-slate-900/75 hover:border-slate-700"
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.accent}`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-100">
                                {t(meta.labelKey)}
                              </span>
                              {id === "about" && availableUpdateVersion && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                              )}
                              {id === "agents" && waitingApprovals > 0 && (
                                <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[9px] font-bold text-slate-950">
                                  {waitingApprovals}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-slate-400">
                              {tx(meta.descZh, meta.descEn)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          children
        )}
      </main>

      {/* Floating Hold-to-Talk Voice + Quick Capture Buttons */}
      {voiceHint && (
        <div
          className="fixed inset-x-4 z-40 rounded-xl border border-indigo-500/50 bg-slate-900/95 px-3.5 py-2 text-center text-xs text-indigo-200 shadow-2xl backdrop-blur-md"
          style={{ bottom: "calc(8.5rem + env(safe-area-inset-bottom, 0px))" }}
        >
          {voiceHint}
        </div>
      )}
      {!moreOpen && activeModule !== "chat" && (
        <div
          className="fixed right-4 z-30 flex items-center gap-2"
          style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom, 0px))" }}
        >
          {isVoiceSupported() && onVoiceAsk && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                void beginHoldToTalk();
              }}
              onPointerUp={(e) => {
                e.preventDefault();
                void endHoldToTalk();
              }}
              onPointerCancel={() => void endHoldToTalk()}
              className={`flex h-12 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-white shadow-lg transition select-none touch-none ${
                holdingVoice
                  ? "scale-105 bg-rose-600 shadow-rose-950/60"
                  : "bg-emerald-600 shadow-emerald-950/60 active:scale-95"
              }`}
              aria-label={tx("按住说话", "Hold to Talk")}
            >
              <Mic className="h-4 w-4" />
              <span>{holdingVoice ? tx("松开发送", "Release") : tx("按住说话", "Hold to Talk")}</span>
            </button>
          )}
          {showInboxFab && (
            <button
              type="button"
              onClick={() => handlePickModule("inbox")}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-950/60 active:scale-95"
              aria-label="Quick Capture"
            >
              <Plus className="h-6 w-6" />
            </button>
          )}
        </div>
      )}

      {/* Bottom 5-Tab Bar: Top 4 Visible Modules + Fixed "更多" All-Features Hub */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-slate-800 bg-slate-950/95 backdrop-blur-md"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        {primaryTabs.map((id) => {
          const meta = MODULE_META[id];
          const Icon = meta.icon;
          const active = !moreOpen && activeModule === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handlePickModule(id)}
              className={`relative flex h-14 flex-col items-center justify-center gap-1 text-[10px] ${
                active ? "font-semibold text-indigo-400" : "text-slate-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{meta.shortKey ? t(meta.shortKey) : tx(meta.shortZh, meta.shortEn)}</span>
              {id === "chat" && chatStreaming && activeModule !== "chat" && (
                <span className="absolute right-4 top-2 h-2 w-2 animate-ping rounded-full bg-emerald-400" />
              )}
              {id === "agents" && waitingApprovals > 0 && (
                <span className="absolute right-4 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-950">
                  {waitingApprovals}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          className={`relative flex h-14 flex-col items-center justify-center gap-1 text-[10px] ${
            moreTabActive ? "font-semibold text-indigo-400" : "text-slate-400"
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
          <span>{tx("更多", "More")}</span>
          {availableUpdateVersion && (
            <span className="absolute right-4 top-2 h-2 w-2 rounded-full bg-amber-400" />
          )}
        </button>
      </nav>
    </div>
  );
}
