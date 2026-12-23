import { useEffect, useState } from "react";
import {
  ArrowRight,
  Bot,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Compass,
  Cpu,
  GraduationCap,
  Heart,
  Inbox,
  MessageSquare,
  Moon,
  Palette,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type {
  ActiveDefaultLlm,
  HealthResponse,
  ModuleId,
  UiTheme,
  WorkspacePresetId,
} from "@/lib/types";
import { hiddenModulesForPreset, WORKSPACE_PRESETS } from "@/lib/workspace";

const ONBOARDING_DONE_KEY = "hyperman_onboarding_completed_v1";

export function isOnboardingCompleted(): boolean {
  try {
    return (
      typeof window !== "undefined" && window.localStorage.getItem(ONBOARDING_DONE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  try {
    window.localStorage.setItem(ONBOARDING_DONE_KEY, "1");
  } catch {
    // ignore storage errors
  }
}

interface Props {
  open: boolean;
  health: HealthResponse | null;
  workspacePreset?: WorkspacePresetId;
  onSelectWorkspacePreset?: (preset: WorkspacePresetId, hiddenModules: ModuleId[]) => void;
  onClose: () => void;
  onNavigate: (module: ModuleId) => void;
}

const THEME_PREVIEWS: Array<{ id: UiTheme; icon: typeof Moon; zh: string; en: string }> = [
  { id: "default", icon: Moon, zh: "默认暗夜", en: "Dark" },
  { id: "light", icon: Sun, zh: "简洁白色", en: "Light" },
  { id: "scifi", icon: Cpu, zh: "科幻星际", en: "Sci-Fi" },
  { id: "cozy", icon: Heart, zh: "可爱温馨", en: "Cozy" },
];

export function OnboardingTourModal({
  open,
  health,
  workspacePreset = "all",
  onSelectWorkspacePreset,
  onClose,
  onNavigate,
}: Props) {
  const { tx } = useI18n();
  const { theme, setTheme } = useTheme();
  const [step, setStep] = useState(0);
  const [defaultLlm, setDefaultLlm] = useState<ActiveDefaultLlm | null>(null);

  const TOTAL_STEPS = 9;

  useEffect(() => {
    if (!open) return;
    setStep(0);
    let active = true;
    void api
      .getActiveDefaultLlm()
      .then((res) => {
        if (active) setDefaultLlm(res);
      })
      .catch(() => {
        if (active) setDefaultLlm(null);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const finishAndClose = () => {
    markOnboardingCompleted();
    onClose();
  };

  const jumpToModule = (module: ModuleId) => {
    markOnboardingCompleted();
    onNavigate(module);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finishAndClose();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;

  const llmReady = Boolean(defaultLlm?.configured);
  const vaultReady = Boolean(health?.obsidian_vault_configured);
  const isSetupPhase = step <= 3;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={tx("Hyperman 新手引导", "Hyperman Quick Start Guide")}
    >
      <div className="hm-surface-card relative flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        {/* Top Progress Bar */}
        <div className="h-1 w-full bg-slate-800">
          <div
            className="h-full bg-indigo-500 transition-all duration-300"
            style={{ width: `${((step + 1) / TOTAL_STEPS) * 100}%` }}
          />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-indigo-400" />
            <span className="text-sm font-semibold text-slate-100">
              {tx("Hyperman 新手引导", "Hyperman Quick Start")}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                isSetupPhase
                  ? "border border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
              }`}
            >
              {isSetupPhase
                ? tx("前期配置（建议优先）", "Initial Setup (Priority)")
                : tx("核心功能速览", "Feature Highlights")}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-slate-400">
              {step + 1} / {TOTAL_STEPS}
            </span>
            <button
              type="button"
              onClick={finishAndClose}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
              title={tx("跳过并关闭", "Skip & Close")}
              aria-label={tx("关闭引导", "Close guide")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Step Body */}
        <div className="min-h-[300px] space-y-4 px-6 py-5 text-xs text-slate-300">
          {/* Step 0: Welcome & Priority Checklist */}
          {step === 0 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx(
                      "欢迎使用 Hyperman —— 你的本地优先 AI 个人工作台",
                      "Welcome to Hyperman — Your Local-First Personal AI Workbench"
                    )}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "数据与模型密钥全部保存在本机。建议按以下顺序花 2 分钟完成基础配置，再快速熟悉核心功能：",
                      "All your notes, data, and API keys stay local. Follow this quick priority checklist to get set up in 2 minutes:"
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="text-[11px] font-semibold text-slate-200">
                  {tx("前期推荐配置优先级", "Recommended Setup Order")}
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                  <div className="flex items-center gap-2">
                    {llmReady ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-amber-400" />
                    )}
                    <span className="font-medium text-slate-100">
                      {tx("① 大模型配置（最高优先级）", "1. Configure LLM Provider (Top Priority)")}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] ${llmReady ? "text-emerald-300" : "text-amber-300"}`}
                  >
                    {llmReady
                      ? tx(
                          `已就绪 · ${defaultLlm?.provider_name || ""}`,
                          `Ready · ${defaultLlm?.provider_name || ""}`
                        )
                      : tx("待配置", "Pending")}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                  <div className="flex items-center gap-2">
                    {vaultReady ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-amber-400" />
                    )}
                    <span className="font-medium text-slate-100">
                      {tx(
                        "② 系统设置（知识库目录 · 推送 · 备份）",
                        "2. System Settings (Notes Folder · Push · Backup)"
                      )}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] ${vaultReady ? "text-emerald-300" : "text-amber-300"}`}
                  >
                    {vaultReady
                      ? tx("知识库已就绪", "Vault Ready")
                      : tx("未配置目录（可免装 Obsidian）", "Folder Pending")}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
                    <span className="font-medium text-slate-200">
                      {tx(
                        "③ 核心功能速览（皮肤 / 闪念 / 个人助理智能体与记忆 / MCP / K12 / 投资 / 商业）",
                        "3. Quick Tour (Themes / Inbox / Personal Agent & Memory / MCP / K12 / Investing / Business)"
                      )}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                {tx(
                  "提示：随时可以点击跳过，日后点击窗口右上角的指南针图标即可重新打开本引导。",
                  "Tip: You can skip anytime and reopen this guide from the compass icon in the top-right header."
                )}
              </p>
            </div>
          )}

          {/* Step 1: Workspace Role Preset Selector (v0.3.0 P0-3) */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx("选择你的工作台场景预设（可随时调整）", "Choose Your Workspace Preset")}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "按你的使用重心精简左侧菜单与首页驾驶舱；点选后即刻生效，日后随时可在「系统设置」逐项开关且不丢失任何数据：",
                      "Focus your sidebar & Today Cockpit on what matters most. Switching presets never deletes any data and can be customized anytime in Settings:"
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {WORKSPACE_PRESETS.map((preset) => {
                  const active = workspacePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onSelectWorkspacePreset?.(preset.id, hiddenModulesForPreset(preset.id))
                      }
                      className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
                        active
                          ? "border-indigo-500 bg-indigo-500/15 text-indigo-200 shadow-sm"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className={active ? "text-indigo-200" : "text-slate-100"}>
                          {tx(preset.zh, preset.en)}
                        </span>
                        {active && <CheckCircle2 className="h-4 w-4 text-indigo-400" />}
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-400">
                        {tx(preset.descZh, preset.descEn)}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Priority 1 — LLM Configuration */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
                    <Cpu className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      {tx("第一步：配置默认大模型（最优先）", "Step 1: Configure Default LLM (Top Priority)")}
                    </h2>
                    <p className="mt-1 leading-relaxed text-slate-400">
                      {tx(
                        "只需配置任意一个大模型 API Key（或本地 Ollama），即可全面解锁 AI 对话与全站自动 AI 赋能。",
                        "Add at least one API key (or local Ollama) to unlock AI Chat and automatic AI features across every module."
                      )}
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    llmReady
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {llmReady ? tx("已配置", "Configured") : tx("尚未配置", "Not Configured")}
                </span>
              </div>

              <ul className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 leading-relaxed">
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("内置主流厂商：", "Built-in Providers:")}</strong>{" "}
                  {tx(
                    "DeepSeek、智谱 GLM、通义千问、ChatGPT、Gemini、Claude 及自定义/本地 Ollama。",
                    "DeepSeek, GLM, Qwen, ChatGPT, Gemini, Claude, and Custom/Local Ollama."
                  )}
                </li>
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("自动容灾与安全：", "Failover & Security:")}</strong>{" "}
                  {tx(
                    "API Key 独立保存在 ~/.hyperman/llm_secrets.json（0600 权限），支持多模型超时自动切换与用量/额度统计。",
                    "API keys are isolated in ~/.hyperman/llm_secrets.json (0600) with auto-failover and usage/budget tracking."
                  )}
                </li>
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("按场景独立开关：", "Per-Module Routing:")}</strong>{" "}
                  {tx(
                    "闪念分诊、网页剪藏、投研降噪、K12 讲题等均可单独指定模型或关闭。",
                    "Each AI module (Inbox, Clipper, Investing, K12) can use its own model or be toggled off."
                  )}
                </li>
              </ul>

              <button
                type="button"
                onClick={() => jumpToModule("llm")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                {tx("立即前往「大模型配置」", "Open LLM Configuration")}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Step 3: Priority 2 — System Settings */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
                    <Settings className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      {tx("第二步：系统设置（知识库 · 通知 · 备份）", "Step 2: System Settings (Notes · Push · Backup)")}
                    </h2>
                    <p className="mt-1 leading-relaxed text-slate-400">
                      {tx(
                        "在「系统设置」完成以下基础环境配置，打通桌面、笔记与手机端闭环：",
                        "Configure your core workspace paths, push channels, and backups in System Settings:"
                      )}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-semibold text-slate-100">
                    {tx("1. 知识库目录（必选其一）", "1. Notes Folder")}
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "填入已有 Obsidian Vault 路径；如未装 Obsidian，可一键启用本地 Markdown 目录，直接读写 .md 文件。",
                      "Point to an existing Obsidian Vault, or enable a standalone local Markdown folder with zero Obsidian install."
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-semibold text-slate-100">
                    {tx("2. 推送与手机伴侣（推荐）", "2. Push & iPhone PWA")}
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "可绑定微信 ClawBot 双向指令（含 /ask 智能体问答、/记住 沉淀记忆），配置 Bark 提醒，或扫码配对 iPhone PWA。",
                      "Link WeChat ClawBot (/ask Agent Q&A, /remember), add Bark alerts, or scan the QR code to pair iPhone PWA."
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-semibold text-slate-100">
                    {tx("3. 后台常驻与端口", "3. Background Engine & Port")}
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "可开启开机 7×24 常驻后台，支持自定义本地端口（端口冲突自动切换）或切换连接云端 Docker。",
                      "Enable 24/7 autostart, customize local port (auto-fallback on conflict), or switch to Cloud Docker."
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-semibold text-slate-100">
                    {tx("4. 自动备份与快照恢复", "4. Auto Backup & Restore")}
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "内置每日 SQLite 在线热备，支持一键下载快照、一键恢复以及从外部 .db 文件迁移导入。",
                      "Daily online SQLite backups with one-click snapshot download, restore, and .db import."
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => jumpToModule("settings")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                {tx("立即前往「系统设置」", "Open System Settings")}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Step 4: Theme & Language Switcher */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-300">
                  <Palette className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx("主题皮肤与多语言切换", "Visual Themes & Languages")}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "窗口右上角提供 4 套主题皮肤与 3 种界面语言（简/繁/英）快捷切换，即时生效并自动同步保存。现在就可以点下面试试看：",
                      "Switch between 4 visual themes and 3 languages (zh-CN / zh-TW / en-US) anytime from the top-right bar. Try switching right now:"
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {THEME_PREVIEWS.map((item) => {
                  const Icon = item.icon;
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTheme(item.id)}
                      className={`flex flex-col items-center gap-2 rounded-xl border p-3.5 transition ${
                        active
                          ? "border-indigo-500 bg-indigo-500/15 text-indigo-200 shadow-sm"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                      <span className="font-medium">{tx(item.zh, item.en)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 5: Inbox & Todos */}
          {step === 5 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
                  <Inbox className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx("闪念收件箱（Inbox）& 待办提醒（Todo）", "Quick Inbox & Todos / Reminders")}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "随时捕获一闪而过的灵感、文章链接与临时任务，由 AI 自动分诊并流转到待办与知识库。",
                      "Capture fleeting ideas, links, and tasks anytime — AI triages them straight into todos or notes."
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="font-semibold text-slate-100">
                    {tx("⚡ 全局闪念捕获", "⚡ Instant Quick Capture")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "任意界面按 Option + Space 呼出悬浮速记框，或通过微信发消息 / iOS 快捷指令直接写入收件箱，AI 自动总结分类。",
                      "Press Option + Space anywhere for floating quick capture, or send via WeChat / iOS Shortcut for automatic AI triage."
                    )}
                  </p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="font-semibold text-slate-100">
                    {tx("✅ 待办与多通道提醒", "✅ Todos & Multi-Channel Alerts")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "收件箱一键转待办，支持 P0-P3 优先级、截止提醒与定时任务，按需经桌面通知、微信或 Bark 触达；Cmd + K 全局秒搜一切。",
                      "Convert inbox items to prioritized todos with scheduled reminders across Desktop, WeChat, or Bark; press Cmd + K for global search."
                    )}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Step 6: Personal Assistant Agent, 3-Tier Memory, Web Search, Routines & MCP */}
          {step === 6 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-300">
                  <MessageSquare className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx(
                      "个人助理智能体 · 联网阅读 · 定时自动化与 AI 编程助手",
                      "Personal Agent · Web Research · AI Routines & AI Coding"
                    )}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "AI 对话不仅是问答，而是能联网查资料、操作全站数据、拥有三层记忆、支持贴图识图、MCP 扩展与定时自动化的私人智能体。",
                      "AI Chat is a native Personal Agent with live web research, local tools, 3-tier memory, multimodal images, MCP extensions, and scheduled routines."
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                    {tx("全站工具 + 开箱联网阅读", "Local Tools & Out-of-the-Box Web Search")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "支持免 Key 联网搜索与多网页深度阅读（带来源引用与一键剪藏）；可直接查/建待办、提醒、投研、知识笔记与定时任务，写入默认二次确认。",
                      "Zero-key web search and multi-page reading with citations & one-click clipping, plus local tools across todos, notes, investing, and routines (write confirmation by default)."
                    )}
                  </p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                    {tx("三层记忆 & AI 定时自动化", "3-Tier Memory & Scheduled Routines")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "长期画像/偏好与知识笔记 Memory.md 双向同步；「提醒引擎 → AI 定时自动化」内置零 Token 每日早间晨报，也可用自然语言创建周期任务并多通道推送。",
                      "Long-term profile syncs two-way with Memory.md; Reminders → AI Routines includes a zero-token Daily Morning Brief plus natural-language scheduled tasks."
                    )}
                  </p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <Bot className="h-3.5 w-3.5 text-emerald-400" />
                    {tx("标准 MCP 扩展 & 多模态贴图", "MCP Extensions & Multimodal Chat")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "顶栏「工具/MCP」支持单工具启停、联网搜索增强配置与外部 stdio / HTTP MCP 挂载；输入框支持上传或直接粘贴截图识图。",
                      "Toggle tools, enhance web search, or attach external stdio/HTTP MCP servers from Tools/MCP; upload or paste screenshots directly in Chat."
                    )}
                  </p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                    {tx("AI 编程助手工作台联动", "AI Coding Assistant Hub")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "统一调度 Antigravity、Codex、CodeBuddy 与 OpenCode；支持高危指令多端审批、Git Diff 审阅，也可在个人助理对话里直接一句话派发编码任务。",
                      "Orchestrate Antigravity, Codex, CodeBuddy, and OpenCode with remote approval gates, Git Diff review, and direct task dispatch from Personal Agent chat."
                    )}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Step 7: K12 Study Companion */}
          {step === 7 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-300">
                  <GraduationCap className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx("K12 轻量学习辅导（语数英）", "K12 Study Companion")}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "面向小学/初中家庭辅导场景，把校内资料整理、针对性出卷、拍照讲题与错题复习串成闭环。",
                      "Built for K12 homework support: local study library, targeted quiz printing, photo tutoring, and spaced mistake review."
                    )}
                  </p>
                </div>
              </div>

              <ul className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 leading-relaxed">
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("校内资料建库：", "Study Library:")}</strong>{" "}
                  {tx(
                    "直接拖入或通过微信转发老师发的 PDF / Word / 作业照片，自动本地 OCR 解析建索引。",
                    "Drop or forward teacher PDFs, Word docs, or homework photos via WeChat for local OCR indexing."
                  )}
                </li>
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("智能出卷 & A4 打印：", "Targeted Quizzes & A4 PDF:")}</strong>{" "}
                  {tx(
                    "结合校内资料与历史错题一键生成练习卷，导出清晰 A4 空白卷与家长答案解析 PDF。",
                    "Generate targeted quizzes from materials & mistakes and export crisp A4 student & answer-key PDFs."
                  )}
                </li>
                <li>
                  •{" "}
                  <strong className="text-slate-100">{tx("拍照讲题 & 错题本：", "Photo Tutor & Spaced Review:")}</strong>{" "}
                  {tx(
                    "手机拍照识题，提供「家长速看」与「引导孩子思考」双模式讲解，一键入错题本并自动安排间隔复习提醒。",
                    "Snap a photo for parent-mode or child-guided explanations, then save to the mistake notebook with spaced review reminders."
                  )}
                </li>
              </ul>
            </div>
          )}

          {/* Step 8: Investing & Business */}
          {step === 8 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-300">
                  <TrendingUp className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    {tx("投资助手 & 商业助手", "Investing & Business Assistants")}
                  </h2>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {tx(
                      "帮你把个人投资研究与商业机会/人脉沉淀为结构化资产，并在今日驾驶舱自动汇总晨报。",
                      "Keep your investment research and business opportunities structured, with daily morning brief summaries."
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
                    {tx("多品类投资助手", "Investing Assistant")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "支持 A 股、ETF、基金、黄金、期货、加密与港美股自选监控；提供股票 F10 深度档案、AI 逻辑推演与 7×24 财联社/东财/同花顺快讯降噪。",
                      "Track stocks, ETFs, funds, gold, futures & crypto with F10 deep profiles, AI thesis drafting, and 24/7 news filtering."
                    )}
                  </p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                    <Briefcase className="h-3.5 w-3.5 text-cyan-400" />
                    {tx("商业助手与人脉", "Business & CRM")}
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    {tx(
                      "按阶段追踪商业机会与项目推进、沉淀关键人脉与下次跟进时间，重要动态可一键归档到知识库。",
                      "Track opportunities, project milestones, and key contacts with follow-up reminders and one-click note archiving."
                    )}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[11px] text-emerald-200">
                {tx(
                  "🎉 引导完成！点击下方开始使用，随时可从右上角指南针图标重新查看本引导。",
                  "🎉 You're all set! Reopen this guide anytime from the compass icon in the top-right header."
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/60 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={finishAndClose}
              className="text-xs text-slate-400 transition hover:text-slate-200"
            >
              {tx("跳过引导", "Skip Tour")}
            </button>
            {/* Clickable Step Dots */}
            <div className="hidden items-center gap-1.5 sm:flex">
              {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setStep(idx)}
                  aria-label={`Step ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === step
                      ? "w-5 bg-indigo-400"
                      : idx < step
                        ? "w-1.5 bg-indigo-500/50 hover:bg-indigo-400"
                        : "w-1.5 bg-slate-700 hover:bg-slate-500"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {tx("上一步", "Back")}
              </button>
            )}
            {step < TOTAL_STEPS - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                {tx("下一步", "Next")}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={finishAndClose}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
              >
                {tx("开始使用", "Get Started")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
