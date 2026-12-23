import { useEffect, useRef, type ReactNode, type UIEvent } from "react";
import {
  ArrowUpCircle,
  Bell,
  BookOpen,
  Bot,
  Briefcase,
  CheckSquare,
  Command,
  Compass,
  Cpu,
  Globe,
  GraduationCap,
  Heart,
  Home,
  Inbox,
  Info,
  MessageSquare,
  Moon,
  Package,
  Plug,
  Search,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
} from "lucide-react";
import { SidebarToolboxDock } from "@/features/toolbox/SidebarToolboxDock";
import { LOCALE_OPTIONS, useI18n, type TranslationKey } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { HealthResponse, ModuleId, UiTheme } from "@/lib/types";
import { isModuleVisible } from "@/lib/workspace";

interface Props {
  activeModule: ModuleId;
  hiddenModules?: ModuleId[];
  onSelectModule: (m: ModuleId) => void;
  onOpenCommandPalette: () => void;
  onOpenOnboarding?: () => void;
  wsConnected: boolean;
  chatStreaming?: boolean;
  health: HealthResponse | null;
  agentBadge?: { running: number; waitingApproval: number };
  availableUpdateVersion?: string | null;
  onOpenUpdatePopup?: () => void;
  inspector: { title: string; body: string } | null;
  hideInspector?: boolean;
  children: ReactNode;
}

const NAV_GROUPS: Array<Array<{ id: ModuleId; labelKey: TranslationKey; icon: typeof Inbox }>> = [
  [
    { id: "today", labelKey: "nav.today", icon: Home },
    { id: "inbox", labelKey: "nav.inbox", icon: Inbox },
    { id: "obsidian", labelKey: "nav.obsidian", icon: BookOpen },
    { id: "todos", labelKey: "nav.todos", icon: CheckSquare },
    { id: "reminders", labelKey: "nav.reminders", icon: Bell },
  ],
  [
    { id: "chat", labelKey: "nav.chat", icon: MessageSquare },
    { id: "plugins", labelKey: "nav.plugins", icon: Plug },
    { id: "llm", labelKey: "nav.llm", icon: Cpu },
  ],
  [
    { id: "investing", labelKey: "nav.investing", icon: TrendingUp },
    { id: "business", labelKey: "nav.business", icon: Briefcase },
    { id: "study", labelKey: "nav.study", icon: GraduationCap },
    { id: "agents", labelKey: "nav.agents", icon: Bot },
  ],
  [
    { id: "software", labelKey: "nav.software", icon: Package },
    { id: "toolbox", labelKey: "nav.toolbox", icon: Wrench },
    { id: "costs", labelKey: "nav.costs", icon: Wallet },
  ],
  [
    { id: "settings", labelKey: "nav.settings", icon: Settings },
    { id: "about", labelKey: "nav.about", icon: Info },
  ],
];

const THEME_BUTTONS: Array<{ id: UiTheme; icon: typeof Moon; labelKey: TranslationKey }> = [
  { id: "default", icon: Moon, labelKey: "theme.default" },
  { id: "light", icon: Sun, labelKey: "theme.light" },
  { id: "scifi", icon: Cpu, labelKey: "theme.scifi" },
  { id: "cozy", icon: Heart, labelKey: "theme.cozy" },
];

const IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

export function DesktopShell({
  activeModule,
  hiddenModules = [],
  onSelectModule,
  onOpenCommandPalette,
  onOpenOnboarding,
  wsConnected,
  chatStreaming = false,
  health,
  agentBadge,
  availableUpdateVersion,
  onOpenUpdatePopup,
  inspector,
  hideInspector = false,
  children,
}: Props) {
  const { locale, setLocale, t, tx } = useI18n();
  const { theme, setTheme } = useTheme();
  const scrollHideTimers = useRef(new Map<HTMLElement, number>());
  const visibleNavGroups = NAV_GROUPS.map((group) =>
    group.filter((item) => isModuleVisible(item.id, hiddenModules))
  ).filter((group) => group.length > 0);
  const showAgents = isModuleVisible("agents", hiddenModules);
  const showToolbox = isModuleVisible("toolbox", hiddenModules);

  useEffect(() => {
    const timers = scrollHideTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  function revealScrollbar(event: UIEvent<HTMLElement>) {
    if (!IS_WINDOWS) return;
    const element = event.currentTarget;
    element.classList.add("hm-scrollbar-visible");
    const priorTimer = scrollHideTimers.current.get(element);
    if (priorTimer !== undefined) window.clearTimeout(priorTimer);
    const timer = window.setTimeout(() => {
      element.classList.remove("hm-scrollbar-visible");
      scrollHideTimers.current.delete(element);
    }, 900);
    scrollHideTimers.current.set(element, timer);
  }

  return (
    <div
      className={`hm-shell-bg flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100 ${IS_WINDOWS ? "hm-windows-shell" : ""}`}
    >
      {/* Top Bar */}
      <header className="hm-header-chrome flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-950/90 px-4">
        <div className="flex shrink-0 items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              health?.status === "ok" ? "bg-emerald-400" : "bg-rose-500"
            }`}
            title={health?.status === "ok" ? "Daemon Online" : "Daemon Offline"}
          />
          <span className="text-sm font-semibold tracking-tight text-slate-100">Hyperman</span>
          <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
            {t("shell.badge")}
          </span>
          {availableUpdateVersion && (
            <button
              type="button"
              onClick={() => (onOpenUpdatePopup ? onOpenUpdatePopup() : onSelectModule("about"))}
              title={tx(
                `发现新版本 v${availableUpdateVersion}，点击查看更新内容并立即更新`,
                `Update v${availableUpdateVersion} available — click to update`
              )}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300 transition hover:bg-amber-500/25"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
              <ArrowUpCircle className="h-3 w-3" />
              <span>{tx(`更新 v${availableUpdateVersion}`, `Update v${availableUpdateVersion}`)}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex w-80 max-w-md items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-400 transition hover:border-slate-700 hover:text-slate-200 lg:w-96"
        >
          <Search className="h-3.5 w-3.5 text-indigo-400" />
          <span className="flex-1 truncate text-left">{t("shell.searchPlaceholder")}</span>
          <kbd className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            <Command className="h-2.5 w-2.5" />K
          </kbd>
        </button>

        <div className="flex shrink-0 items-center gap-2 text-xs text-slate-400">
          {onOpenOnboarding && (
            <button
              type="button"
              onClick={onOpenOnboarding}
              title={tx("新手引导", "Quick Start Guide")}
              aria-label={tx("新手引导", "Quick Start Guide")}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/85 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
            >
              <Compass className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden 2xl:inline">{tx("引导", "Guide")}</span>
            </button>
          )}

          {/* Quick 4-Skin Switcher */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/85 p-0.5"
            title={t("theme.label")}
          >
            {THEME_BUTTONS.map((tb) => {
              const Icon = tb.icon;
              const active = theme === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setTheme(tb.id)}
                  title={t(tb.labelKey)}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium transition ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                </button>
              );
            })}
          </div>

          {/* Quick Language Switcher */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/85 p-0.5"
            title={t("lang.label")}
          >
            <Globe className="mx-1 h-3 w-3 text-slate-500" />
            {LOCALE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLocale(opt.id)}
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
                  locale === opt.id
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>

          {showAgents && (
            <button
              type="button"
              onClick={() => onSelectModule("agents")}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                (agentBadge?.waitingApproval ?? 0) > 0
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                  : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
              }`}
            >
              <Bot className="h-3.5 w-3.5 text-indigo-400" />
              {(agentBadge?.waitingApproval ?? 0) > 0
                ? t("shell.waitingApproval", { n: agentBadge?.waitingApproval ?? 0 })
                : t("shell.running", { n: agentBadge?.running ?? 0 })}
            </button>
          )}

          <span
            className="inline-flex items-center gap-1"
            title={
              wsConnected
                ? tx(
                    "已通过 WebSocket 与本地常驻引擎保持实时连接：微信指令、手机 PWA、后台定时任务或外部笔记改动会自动同步刷新界面。",
                    "Live WebSocket connected to local daemon: changes from WeChat, mobile PWA, routines, or external notes sync automatically."
                  )
                : tx(
                    "与本地引擎的实时通道已断开，正在自动重连…",
                    "Live WebSocket disconnected — reconnecting automatically..."
                  )
            }
          >
            {wsConnected ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden text-emerald-300 xl:inline">{t("shell.wsOnline")}</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden xl:inline">{t("shell.wsOffline")}</span>
              </>
            )}
          </span>
        </div>
      </header>

      {/* 3-Pane Body */}
      <div className="flex min-h-0 flex-1">
        {/* Left Navigation */}
        <aside className="flex w-52 shrink-0 flex-col border-r border-slate-800/80 bg-slate-950/75 p-3">
          <nav className="hm-shell-scroll space-y-3 overflow-y-auto" onScroll={revealScrollbar}>
            {visibleNavGroups.map((group, gi) => (
              <div
                key={gi}
                className={`space-y-1 ${gi > 0 ? "border-t border-slate-800/70 pt-3" : ""}`}
              >
                {group.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectModule(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600/20 text-indigo-200"
                          : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{t(item.labelKey)}</span>
                      {item.id === "chat" && chatStreaming && activeModule !== "chat" && (
                        <span
                          className="ml-auto inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-medium text-indigo-300"
                          title={tx("AI 正在后台继续生成回答", "AI is generating in background")}
                        >
                          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400" />
                          {tx("生成中", "Live")}
                        </span>
                      )}
                      {item.id === "about" && availableUpdateVersion && (
                        <span className="ml-auto rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                          {tx("新", "NEW")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="mt-auto space-y-1.5 rounded-xl border border-slate-800/80 bg-slate-900/50 p-3 text-[11px] text-slate-400">
            <div className="font-medium text-slate-300">{t("shell.shortcuts")}</div>
            <div className="flex justify-between">
              <span>{t("shell.quickCapture")}</span>
              <kbd className="font-mono text-slate-300">⌥ Space</kbd>
            </div>
            <div className="flex justify-between">
              <span>{t("shell.globalSearch")}</span>
              <kbd className="font-mono text-slate-300">⌘ K</kbd>
            </div>
          </div>
        </aside>

        {/* Main Canvas */}
        <main
          className="hm-shell-scroll min-w-0 flex-1 overflow-y-auto px-6 py-5"
          onScroll={revealScrollbar}
        >
          {children}
        </main>

        {/* Right Context Inspector */}
        {!hideInspector && (
          <aside className="hidden w-72 shrink-0 flex-col border-l border-slate-800/80 bg-slate-950/60 p-4 lg:flex">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              {t("shell.inspector")}
            </div>
            {inspector ? (
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                <div className="text-xs font-semibold text-slate-100">{inspector.title}</div>
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-400">
                  {inspector.body}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-800 p-4 text-xs text-slate-500">
                {t("shell.inspectorEmpty")}
              </div>
            )}

            {showToolbox && (
              <SidebarToolboxDock onOpenToolbox={() => onSelectModule("toolbox")} />
            )}

            <div className="mt-3 shrink-0 space-y-1.5 rounded-xl border border-slate-800/80 bg-slate-900/40 p-3 text-[11px] text-slate-400">
              <div className="font-medium text-slate-300">{t("shell.daemonStatus")}</div>
              <div>SQLite: {health?.sqlite_status ?? "disconnected"}</div>
              <div>
                {t("shell.obsidianWatcher")}:{" "}
                {health?.obsidian_watcher_active
                  ? t("shell.watcherRunning")
                  : t("shell.watcherStopped")}{" "}
                ({health?.obsidian_doc_count ?? 0})
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
