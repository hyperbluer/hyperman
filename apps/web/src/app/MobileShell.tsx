import type { ReactNode } from "react";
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
  MessageSquare,
  Moon,
  Package,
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

interface Props {
  activeModule: ModuleId;
  onSelectModule: (m: ModuleId) => void;
  onOpenCommandPalette: () => void;
  onOpenOnboarding?: () => void;
  wsConnected: boolean;
  waitingApprovals?: number;
  availableUpdateVersion?: string | null;
  children: ReactNode;
}

const TABS: { id: ModuleId; labelKey: TranslationKey; icon: typeof Inbox }[] = [
  { id: "today", labelKey: "nav.todayShort", icon: Home },
  { id: "chat", labelKey: "nav.chatShort", icon: MessageSquare },
  { id: "inbox", labelKey: "nav.inboxShort", icon: Inbox },
  { id: "agents", labelKey: "nav.agentsShort", icon: Bot },
  { id: "software", labelKey: "nav.softwareShort", icon: Package },
];

const TOP_QUICK_MODULES: {
  id: ModuleId;
  zh: string;
  en: string;
  icon: typeof Inbox;
}[] = [
  { id: "study", zh: "K12 辅导", en: "K12", icon: GraduationCap },
  { id: "llm", zh: "大模型", en: "LLM", icon: SlidersHorizontal },
  { id: "toolbox", zh: "工具箱", en: "Tools", icon: Wrench },
  { id: "investing", zh: "投资", en: "Invest", icon: TrendingUp },
  { id: "business", zh: "商业", en: "Biz", icon: Briefcase },
  { id: "costs", zh: "账本", en: "Costs", icon: Wallet },
  { id: "todos", zh: "待办", en: "Todos", icon: CheckSquare },
  { id: "reminders", zh: "提醒", en: "Alerts", icon: Bell },
  { id: "obsidian", zh: "笔记", en: "Notes", icon: BookOpen },
  { id: "settings", zh: "设置", en: "Settings", icon: Settings },
  { id: "about", zh: "关于", en: "About", icon: Info },
];

export function MobileShell({
  activeModule,
  onSelectModule,
  onOpenCommandPalette,
  onOpenOnboarding,
  wsConnected,
  waitingApprovals = 0,
  availableUpdateVersion,
  children,
}: Props) {
  const { locale, setLocale, t, tx } = useI18n();
  const { theme, cycleTheme } = useTheme();

  const cycleLocale = () => {
    const idx = LOCALE_OPTIONS.findIndex((o) => o.id === locale);
    const next = LOCALE_OPTIONS[(idx + 1) % LOCALE_OPTIONS.length];
    setLocale(next.id);
  };

  const currentLocaleShort =
    LOCALE_OPTIONS.find((o) => o.id === locale)?.shortLabel ?? "简";
  const ThemeIcon =
    theme === "scifi" ? Cpu : theme === "cozy" ? Heart : theme === "light" ? Sun : Moon;

  return (
    <div className="hm-shell-bg flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Safe-Area Aware Header (clears iPhone 17 Dynamic Island / Status Bar) */}
      <header
        className="hm-header-chrome shrink-0 border-b border-slate-800 bg-slate-950/95 backdrop-blur-md"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        {/* Row 1: Brand + Essential Always-Visible Controls */}
        <div className="flex h-11 items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-amber-400"}`}
            />
            <span className="truncate text-sm font-semibold">Hyperman</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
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
              onClick={() => onSelectModule("settings")}
              className={`rounded-lg p-1.5 active:scale-95 ${
                activeModule === "settings"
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

        {/* Row 2: Horizontally Scrollable Quick-Module Pill Strip */}
        <div className="hm-no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 pb-2 pt-0.5">
          {TOP_QUICK_MODULES.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectModule(item.id)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition active:scale-95 ${
                  active
                    ? "border-indigo-500/60 bg-indigo-600/20 text-indigo-300"
                    : "border-slate-800 bg-slate-900/75 text-slate-300 hover:border-slate-700"
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{tx(item.zh, item.en)}</span>
                {item.id === "about" && availableUpdateVersion && (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                )}
              </button>
            );
          })}
        </div>
      </header>

      <main
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-3"
        style={{ paddingBottom: "calc(5rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {children}
      </main>

      {/* Floating Quick Capture Button (hidden inside AI Chat to avoid covering send button) */}
      {activeModule !== "chat" && (
        <button
          type="button"
          onClick={() => onSelectModule("inbox")}
          className="fixed right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-950/60 active:scale-95"
          style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom, 0px))" }}
          aria-label="Quick Capture"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {/* Bottom 5-Tab Bar (Safe-Area Bottom Aware) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-slate-800 bg-slate-950/95 backdrop-blur-md"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeModule === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectModule(tab.id)}
              className={`relative flex h-14 flex-col items-center justify-center gap-1 text-[10px] ${
                active ? "font-semibold text-indigo-400" : "text-slate-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t(tab.labelKey)}</span>
              {tab.id === "agents" && waitingApprovals > 0 && (
                <span className="absolute right-4 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-950">
                  {waitingApprovals}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
