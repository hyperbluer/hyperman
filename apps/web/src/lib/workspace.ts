import type { ModuleId, WorkspacePresetId } from "@/lib/types";

export const CORE_LOCKED_MODULES: readonly ModuleId[] = [
  "today",
  "chat",
  "plugins",
  "llm",
  "settings",
  "about",
];

const CORE_LOCKED_SET = new Set<ModuleId>(CORE_LOCKED_MODULES);

export interface ToggleableModuleMeta {
  id: ModuleId;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
}

export const TOGGLEABLE_MODULES: readonly ToggleableModuleMeta[] = [
  {
    id: "inbox",
    zh: "全局收件箱",
    en: "Global Inbox",
    descZh: "随时捕获闪念、链接与 AI 自动分诊",
    descEn: "Capture quick ideas & links with AI triage",
  },
  {
    id: "obsidian",
    zh: "知识笔记",
    en: "Notes",
    descZh: "本地 Markdown 知识库，原生兼容 Obsidian 双向同步",
    descEn: "Local Markdown vault with two-way Obsidian sync",
  },
  {
    id: "todos",
    zh: "Todo 待办",
    en: "Todos",
    descZh: "P0-P3 优先级待办与截止联动提醒",
    descEn: "Prioritized tasks with due reminders",
  },
  {
    id: "reminders",
    zh: "提醒引擎 & 自动化",
    en: "Reminders & Routines",
    descZh: "单次/周期提醒与自然语言定时 AI 任务",
    descEn: "Scheduled alerts & AI personal routines",
  },
  {
    id: "investing",
    zh: "投资助手",
    en: "Investing Assistant",
    descZh: "多品类自选持仓、F10 档案与快讯降噪",
    descEn: "Multi-asset watchlist, F10 profiles & news",
  },
  {
    id: "business",
    zh: "商业助手",
    en: "Business Assistant",
    descZh: "副业/项目漏斗与关键人脉跟进",
    descEn: "Project pipeline & contact CRM",
  },
  {
    id: "study",
    zh: "K12 学习助手",
    en: "K12 Study Assistant",
    descZh: "校内资料库、针对性出卷与错题本",
    descEn: "School materials, quizzes & mistake book",
  },
  {
    id: "agents",
    zh: "AI 编程助手",
    en: "AI Coding Assistant",
    descZh: "统一调度本地编码 CLI、审阅 Diff 与远程审批",
    descEn: "Orchestrate local coding agents, Git diffs & approvals",
  },
  {
    id: "software",
    zh: "常用软件",
    en: "Software Catalog",
    descZh: "软件资产、脱敏账号与续费提醒",
    descEn: "Software inventory & renewal tracking",
  },
  {
    id: "toolbox",
    zh: "实用工具箱",
    en: "Toolbox",
    descZh: "天气、翻译、计算器、二维码等小组件",
    descEn: "Weather, translate, calculator & QR widgets",
  },
  {
    id: "costs",
    zh: "成本账本",
    en: "Cost Ledger",
    descZh: "个人订阅、API 开销与项目收支统计",
    descEn: "Subscriptions, API spend & revenue ledger",
  },
];

const TOGGLEABLE_SET = new Set<ModuleId>(TOGGLEABLE_MODULES.map((m) => m.id));

export interface WorkspacePresetSpec {
  id: Exclude<WorkspacePresetId, "custom">;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
  visibleToggleables: readonly ModuleId[];
}

export const WORKSPACE_PRESETS: readonly WorkspacePresetSpec[] = [
  {
    id: "all",
    zh: "全能工作台",
    en: "All-in-One",
    descZh: "显示全部功能模块，适合深度体验完整能力",
    descEn: "Show every module for the full workbench experience",
    visibleToggleables: TOGGLEABLE_MODULES.map((m) => m.id),
  },
  {
    id: "work",
    zh: "职场效率",
    en: "Work Productivity",
    descZh: "聚焦闪念、待办、定时自动化、知识库、工具箱与软件账本",
    descEn: "Focus on inbox, todos, routines, notes, toolbox & software",
    visibleToggleables: [
      "inbox",
      "todos",
      "reminders",
      "obsidian",
      "toolbox",
      "software",
      "costs",
    ],
  },
  {
    id: "invest",
    zh: "投资理财",
    en: "Investing & Finance",
    descZh: "聚焦投研助手、盘后自动化、账本、笔记与日常待办",
    descEn: "Focus on investing, routines, cost ledger, notes & todos",
    visibleToggleables: [
      "inbox",
      "todos",
      "reminders",
      "investing",
      "costs",
      "obsidian",
      "toolbox",
    ],
  },
  {
    id: "family",
    zh: "亲子家庭",
    en: "Family & K12 Study",
    descZh: "聚焦 K12 学习助手、提醒自动化、家庭账本与日常事务",
    descEn: "Focus on K12 study companion, routines, costs & daily tasks",
    visibleToggleables: [
      "inbox",
      "todos",
      "reminders",
      "study",
      "costs",
      "obsidian",
      "toolbox",
    ],
  },
  {
    id: "dev",
    zh: "独立开发者",
    en: "Indie Developer",
    descZh: "聚焦 AI 编程助手、商业助手、软件资产、知识笔记与效率工具",
    descEn: "Focus on AI Coding, business projects, software, notes & tools",
    visibleToggleables: [
      "inbox",
      "todos",
      "reminders",
      "agents",
      "business",
      "software",
      "costs",
      "obsidian",
      "toolbox",
    ],
  },
];

export function sanitizeHiddenModules(raw: readonly string[] | undefined | null): ModuleId[] {
  if (!Array.isArray(raw)) return [];
  const out: ModuleId[] = [];
  for (const item of raw) {
    const id = item as ModuleId;
    if (TOGGLEABLE_SET.has(id) && !CORE_LOCKED_SET.has(id) && !out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

export function hiddenModulesForPreset(presetId: Exclude<WorkspacePresetId, "custom">): ModuleId[] {
  const spec = WORKSPACE_PRESETS.find((p) => p.id === presetId);
  if (!spec || presetId === "all") return [];
  const visible = new Set<ModuleId>(spec.visibleToggleables);
  return TOGGLEABLE_MODULES.map((m) => m.id).filter((id) => !visible.has(id));
}

export function detectWorkspacePreset(hiddenModules: readonly ModuleId[]): WorkspacePresetId {
  const hiddenSet = new Set(sanitizeHiddenModules(hiddenModules));
  for (const preset of WORKSPACE_PRESETS) {
    const expected = new Set(hiddenModulesForPreset(preset.id));
    if (expected.size === hiddenSet.size && [...expected].every((x) => hiddenSet.has(x))) {
      return preset.id;
    }
  }
  return "custom";
}

export function isModuleVisible(moduleId: ModuleId, hiddenModules: readonly ModuleId[]): boolean {
  if (CORE_LOCKED_SET.has(moduleId)) return true;
  return !hiddenModules.includes(moduleId);
}

const STORAGE_KEY = "hyperman_workspace_prefs_v1";

export function loadCachedWorkspacePrefs(): {
  preset: WorkspacePresetId;
  hiddenModules: ModuleId[];
} {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return { preset: "all", hiddenModules: [] };
    const parsed = JSON.parse(raw) as { preset?: WorkspacePresetId; hiddenModules?: string[] };
    const hiddenModules = sanitizeHiddenModules(parsed.hiddenModules);
    const preset = parsed.preset || detectWorkspacePreset(hiddenModules);
    return { preset, hiddenModules };
  } catch {
    return { preset: "all", hiddenModules: [] };
  }
}

export function saveCachedWorkspacePrefs(
  preset: WorkspacePresetId,
  hiddenModules: readonly ModuleId[]
): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ preset, hiddenModules: sanitizeHiddenModules(hiddenModules) })
    );
  } catch {
    // ignore storage errors
  }
}
