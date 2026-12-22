import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Github,
  Globe,
  History,
  Info,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { api, openExternalUrl, safeHttpUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { HealthResponse, UiLocale, UpdateCheckResponse } from "@/lib/types";

const REMOTE_META_BASE = "https://hyperman.space/meta";
const LATEST_JSON_URL = `${REMOTE_META_BASE}/latest.json`;
const CHANGELOG_JSON_URL = `${REMOTE_META_BASE}/changelog.json`;

type LocalizedText = Partial<Record<UiLocale, string>> & { "zh-CN"?: string; "en-US"?: string };

interface PlatformDownload {
  available: boolean;
  label: string;
  filename: string;
  size?: string;
  url: string;
  mirror_url?: string;
}

interface LatestMeta {
  app_name: string;
  latest_version: string;
  released_at: string;
  website_url: string;
  email: string;
  repo_url: string;
  changelog_url?: string;
  summary?: LocalizedText | string;
  downloads?: {
    macos_arm64?: PlatformDownload;
    macos_x64?: PlatformDownload;
    windows_x64?: PlatformDownload;
  };
}

interface ChangelogEntryItem {
  type: "new" | "improved" | "fixed" | string;
  text: LocalizedText | string;
}

interface ChangelogRelease {
  version: string;
  released_at: string;
  title: LocalizedText | string;
  items: ChangelogEntryItem[];
}

interface ChangelogMeta {
  app_name?: string;
  updated_at?: string;
  releases: ChangelogRelease[];
}

const FALLBACK_LATEST: LatestMeta = {
  app_name: "Hyperman",
  latest_version: "0.2.0",
  released_at: "2026-12-21",
  website_url: "https://hyperman.space",
  email: "service@hyperman.space",
  repo_url: "https://github.com/hyperbluer/hyperman",
  changelog_url: CHANGELOG_JSON_URL,
  summary: {
    "zh-CN":
      "v0.2.0 重大升级：全新原生个人助理智能体（丰富本地工具 + 写入二次确认/自动放行开关）、短期/中期/长期三层记忆中心（Obsidian Memory.md 双向同步 + FTS5/Embedding 混合检索）、标准 MCP Client（stdio/HTTP）、主对话多模态贴图识图及微信 /ask、/记住 联动。",
    "zh-TW":
      "v0.2.0 重大升級：全新原生個人助理智能體（豐富本機工具 + 寫入二次確認/自動放行開關）、短期/中期/長期三層記憶中心（Obsidian Memory.md 雙向同步 + FTS5/Embedding 混合檢索）、標準 MCP Client（stdio/HTTP）、主對話多模態貼圖識圖及微信 /ask、/記住 聯動。",
    "en-US":
      "v0.2.0 Major Release: Native Personal Assistant Agent (rich local tools + write confirmation & per-thread auto-approve), 3-Tier Personal Memory (two-way Obsidian Memory.md sync + FTS5/Embedding hybrid search), Standard MCP Client (stdio & HTTP), Multimodal Image Chat, and WeChat /ask & /remember commands.",
  },
  downloads: {
    macos_arm64: {
      available: true,
      label: "macOS (Apple Silicon M1/M2/M3/M4)",
      filename: "Hyperman_0.2.0_aarch64.dmg",
      size: "~33 MB",
      url: "https://hyperman.space/downloads/Hyperman_0.2.0_aarch64.dmg",
      mirror_url:
        "https://github.com/hyperbluer/hyperman/releases/latest/download/Hyperman_0.2.0_aarch64.dmg",
    },
    macos_x64: {
      available: true,
      label: "macOS (Intel x64)",
      filename: "Hyperman_0.2.0_x64.dmg",
      size: "~32 MB",
      url: "https://hyperman.space/downloads/Hyperman_0.2.0_x64.dmg",
      mirror_url:
        "https://github.com/hyperbluer/hyperman/releases/latest/download/Hyperman_0.2.0_x64.dmg",
    },
    windows_x64: {
      available: true,
      label: "Windows 10/11 (x64)",
      filename: "Hyperman_0.2.0_x64-setup.exe",
      size: "~44 MB",
      url: "https://hyperman.space/downloads/Hyperman_0.2.0_x64-setup.exe",
      mirror_url:
        "https://github.com/hyperbluer/hyperman/releases/latest/download/Hyperman_0.2.0_x64-setup.exe",
    },
  },
};

const FALLBACK_CHANGELOG: ChangelogMeta = {
  app_name: "Hyperman",
  updated_at: "2026-12-21",
  releases: [
    {
      version: "0.2.0",
      released_at: "2026-12-21",
      title: {
        "zh-CN": "原生个人助理智能体、三层记忆、MCP 与多模态对话",
        "zh-TW": "原生個人助理智能體、三層記憶、MCP 與多模態對話",
        "en-US": "Native Personal Agent, 3-Tier Memory, MCP & Multimodal Chat",
      },
      items: [
        {
          type: "new",
          text: {
            "zh-CN":
              "原生个人助理智能体与全站本地工具：支持 OpenAI / Anthropic / Gemini 三协议流式 Tool Calling，覆盖待办、提醒、收件箱、Obsidian、投研持仓/观察池/快讯、今日快报、常用软件、商业项目/CRM、成本账本、K12 错题与本地编码 Agent 派发；所有写入默认需二次确认，支持对话级自动放行开关。",
            "zh-TW":
              "原生個人助理智能體與全站本機工具：支援 OpenAI / Anthropic / Gemini 三協定串流 Tool Calling，涵蓋待辦、提醒、收件匣、Obsidian、投研持倉/觀察池/快訊、今日快報、常用軟體、商業專案/CRM、成本帳本、K12 錯題與本機編碼 Agent 派發；所有寫入預設需二次確認，支援對話級自動放行開關。",
            "en-US":
              "Native Personal Agent & Local Tools: Multi-protocol streaming Tool Calling (OpenAI / Anthropic / Gemini) across Todos, Reminders, Inbox, Obsidian, Investing holdings/watchlists/flashes, Daily Briefs, Software, Business/CRM, Costs, K12 Mistakes, and Dev Agent dispatch — with interactive write confirmation and per-thread auto-approve.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "三层个人记忆体系：短期上下文压缩 + 中期情景摘要自动沉淀（含每日晚间回顾）+ 长期画像/偏好/规则管理；支持 Obsidian Hyperman/Memory.md 双向同步与 FTS5 + Embedding 向量 RRF 混合语义检索。",
            "zh-TW":
              "三層個人記憶體系：短期上下文壓縮 + 中期情景摘要自動沉澱（含每日晚間回顧）+ 長期畫像/偏好/規則管理；支援 Obsidian Hyperman/Memory.md 雙向同步與 FTS5 + Embedding 向量 RRF 混合語意檢索。",
            "en-US":
              "3-Tier Personal Memory: Short-term compaction, medium-term episodic summaries (plus nightly digest), and long-term profile/preference/rule memory with two-way Obsidian Memory.md sync and FTS5 + Embedding RRF hybrid semantic search.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "标准 MCP Client 与单工具启停：支持挂载外部 stdio 本地进程与 Streamable HTTP 远程 MCP 服务（独立 0600 密钥文件，不入库），并在 Chat 顶栏「工具/MCP」抽屉可视管理与启停。",
            "zh-TW":
              "標準 MCP Client 與單工具啟停：支援掛載外部 stdio 本機行程與 Streamable HTTP 遠端 MCP 服務（獨立 0600 金鑰檔案，不入庫），並在 Chat 頂欄「工具/MCP」抽屜可視管理與啟停。",
            "en-US":
              "Standard MCP Client & Per-Tool Toggles: Attach external stdio or Streamable HTTP MCP servers (isolated 0600 secret store) and toggle individual tools in the Tools/MCP drawer.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "主 Chat 多模态图片输入与微信智能体指令：支持对话内上传或直接粘贴截图给三协议大模型识图；微信 ClawBot 新增 /ask 智能体问答、/记住 与 /记忆 指令。",
            "zh-TW":
              "主 Chat 多模態圖片輸入與微信智能體指令：支援對話內上傳或直接貼上截圖給三協定大模型識圖；微信 ClawBot 新增 /ask 智能體問答、/記住 與 /記憶 指令。",
            "en-US":
              "Multimodal Image Chat & WeChat Agent Commands: Upload or paste screenshots directly in Chat across all 3 LLM protocols; WeChat ClawBot adds /ask, /remember, and /memory commands.",
          },
        },
        {
          type: "improved",
          text: {
            "zh-CN":
              "智能体对话自动注入实时本地时间与星期，对不支持 Tool Calling 的模型自动无工具降级重试，并全面对齐跨模块 WebSocket 实时刷新。",
            "zh-TW":
              "智能體對話自動注入即時本機時間與星期，對不支援 Tool Calling 的模型自動無工具降級重試，並全面對齊跨模組 WebSocket 即時重新整理。",
            "en-US":
              "Injects live local time/weekday into Agent prompts, automatically falls back to plain chat for non-tool models, and aligns cross-module WebSocket live refreshes.",
          },
        },
      ],
    },
    {
      version: "0.1.0",
      released_at: "2026-12-10",
      title: {
        "zh-CN": "首个正式预览版发布",
        "zh-TW": "首個正式預覽版發布",
        "en-US": "Initial Public Release",
      },
      items: [
        {
          type: "new",
          text: {
            "zh-CN":
              "多模型 AI 对话与统一治理：支持 DeepSeek、智谱 GLM、通义千问、ChatGPT、Gemini、Claude 及自定义 API，支持同会话切换模型、超时自动切换、预置角色 Bot 与费用核算。",
            "zh-TW":
              "多模型 AI 對話與統一治理：支援 DeepSeek、智譜 GLM、通義千問、ChatGPT、Gemini、Claude 及自訂 API，支援同會話切換模型、逾時自動切換、預設角色 Bot 與費用核算。",
            "en-US":
              "Multi-Model AI Chat & Governance: Supports DeepSeek, GLM, Qwen, ChatGPT, Gemini, Claude, and custom APIs with mid-chat switching, auto-failover, role bots, and cost tracking.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "多品类投资助手与股票 F10 深度档案：覆盖 A 股、ETF、基金、黄金、期货、比特币与港美股，支持模糊搜索、AI 投资逻辑生成、三源 7×24 快讯降噪与机构目标价区间。",
            "zh-TW":
              "多品類投資助手與股票 F10 深度檔案：涵蓋 A 股、ETF、基金、黃金、期貨、比特幣與港美股，支援模糊搜尋、AI 投資邏輯產生、三源 7×24 快訊降噪與機構目標價區間。",
            "en-US":
              "Multi-Asset Investing & F10 Deep Profiles: Covers Stocks, ETFs, Funds, Gold, Futures, Crypto, and HK/US markets with fuzzy search, AI thesis generation, 24/7 news filtering, and analyst targets.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "K12 轻量学习辅导（小学/初中语数英）：校内 PDF/Word 资料离线 OCR 索引、全题型作答与智能批改、高清 A4 试卷 PDF 打印、手机拍照识题双模式讲题与微信作业转发存档。",
            "zh-TW":
              "K12 輕量學習輔導（國小/國中語數英）：校內 PDF/Word 資料離線 OCR 索引、全題型作答與智慧批改、高畫質 A4 試卷 PDF 列印、手機拍照識題雙模式講題與微信作業轉發存檔。",
            "en-US":
              "K12 Study Companion: Local OCR indexing for school PDF/Word files, all-type answer input & auto-grading, printable A4 PDF quizzes, photo tutoring, and WeChat homework archiving.",
          },
        },
        {
          type: "new",
          text: {
            "zh-CN":
              "四大开发 Agent 指挥台：统一管理 Antigravity、Codex、CodeBuddy 与 OpenCode，内置前置环境检测、高危指令多端审批与 Git Diff 审阅。",
            "zh-TW":
              "四大開發 Agent 指揮台：統一管理 Antigravity、Codex、CodeBuddy 與 OpenCode，內建前置環境檢測、高危指令多端審批與 Git Diff 審閱。",
            "en-US":
              "4-Agent Coding Console: Unified control for Antigravity, Codex, CodeBuddy, and OpenCode with prerequisite diagnostics, multi-device approval gateway, and Git Diff review.",
          },
        },
        {
          type: "improved",
          text: {
            "zh-CN":
              "支持默认暗夜、简洁白色、科幻星际与可爱温馨四套主题皮肤，完整支持简体中文、繁體中文与 English 三语切换，及 Obsidian 预览/分屏/源码模式与侧栏实用工具箱。",
            "zh-TW":
              "支援預設暗夜、簡潔白色、科幻星際與可愛溫馨四套主題皮膚，完整支援簡體中文、繁體中文與 English 三語切換，及 Obsidian 預覽/分屏/原始碼模式與側欄實用工具箱。",
            "en-US":
              "4 visual themes (Dark, Light, Sci-Fi, Cozy), 3 languages (zh-CN, zh-TW, en-US), Obsidian Preview/Split/Source modes, and pin-able sidebar toolbox widgets.",
          },
        },
        {
          type: "fixed",
          text: {
            "zh-CN":
              "优化 macOS 原生系统通知通道，通知统一以 Hyperman 身份展示，点击通知可直接唤起主窗口。",
            "zh-TW":
              "最佳化 macOS 原生系統通知通道，通知統一以 Hyperman 身分顯示，點擊通知可直接喚起主視窗。",
            "en-US":
              "Fixed macOS native notifications to dispatch cleanly under Hyperman identity and reopen the main window on click.",
          },
        },
      ],
    },
  ],
};

function pickLocalized(value: LocalizedText | string | undefined, locale: UiLocale): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value[locale] ?? value["zh-CN"] ?? value["en-US"] ?? Object.values(value)[0] ?? "";
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

interface Props {
  health: HealthResponse | null;
  onUpdateChecked?: (info: UpdateCheckResponse) => void;
}

export function AboutView({ health, onUpdateChecked }: Props) {
  const { locale, tx } = useI18n();
  const currentVersion = health?.version || "0.2.0";

  const [latest, setLatest] = useState<LatestMeta>(FALLBACK_LATEST);
  const [changelog, setChangelog] = useState<ChangelogMeta>(FALLBACK_CHANGELOG);
  const [syncState, setSyncState] = useState<"loading" | "online" | "fallback">("loading");
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const onUpdateCheckedRef = useRef(onUpdateChecked);
  onUpdateCheckedRef.current = onUpdateChecked;

  const loadRemoteMeta = useCallback(async (force = false) => {
      setSyncState("loading");
      let okCount = 0;
      try {
        const [daemonCheckRes, changelogRes] = await Promise.allSettled([
          api.checkUpdates(force),
          fetchJsonWithTimeout<ChangelogMeta>(CHANGELOG_JSON_URL),
        ]);

        let loadedLatest = false;
        if (daemonCheckRes.status === "fulfilled" && daemonCheckRes.value?.online) {
          const info = daemonCheckRes.value;
          onUpdateCheckedRef.current?.(info);
          const mergedDownloads: LatestMeta["downloads"] = {};
          for (const key of ["macos_arm64", "macos_x64", "windows_x64"] as const) {
            const entry = info.downloads?.[key];
            if (entry) {
              mergedDownloads[key] = {
                available: entry.available,
                label: entry.label,
                filename: entry.filename,
                size: entry.size ?? undefined,
                url: entry.url,
                mirror_url: entry.mirror_url ?? undefined,
              };
            }
          }
          setLatest({
            ...FALLBACK_LATEST,
            latest_version: info.latest_version,
            released_at: info.released_at || FALLBACK_LATEST.released_at,
            website_url: safeHttpUrl(info.website_url) || FALLBACK_LATEST.website_url,
            repo_url: safeHttpUrl(info.repo_url) || FALLBACK_LATEST.repo_url,
            changelog_url: safeHttpUrl(info.changelog_url) || FALLBACK_LATEST.changelog_url,
            summary:
              info.summary &&
              (typeof info.summary === "string" || Object.keys(info.summary).length > 0)
                ? info.summary
                : FALLBACK_LATEST.summary,
            downloads:
              Object.keys(mergedDownloads).length > 0
                ? mergedDownloads
                : FALLBACK_LATEST.downloads,
          });
          loadedLatest = true;
          okCount += 1;
        }

        if (!loadedLatest) {
          const raw = await fetchJsonWithTimeout<LatestMeta>(LATEST_JSON_URL).catch(() => null);
          if (raw?.latest_version) {
            const safeDownloads: LatestMeta["downloads"] = {};
            for (const key of ["macos_arm64", "macos_x64", "windows_x64"] as const) {
              const entry = raw.downloads?.[key];
              const safeUrl = safeHttpUrl(entry?.url);
              if (entry && safeUrl) {
                try {
                  const host = new URL(safeUrl).hostname.toLowerCase();
                  if (
                    host === "hyperman.space" ||
                    host.endsWith(".hyperman.space") ||
                    host === "github.com" ||
                    host.endsWith(".github.com")
                  ) {
                    safeDownloads[key] = { ...entry, url: safeUrl };
                  }
                } catch {
                  // ignore invalid URL
                }
              }
            }
            setLatest({
              ...FALLBACK_LATEST,
              ...raw,
              website_url: safeHttpUrl(raw.website_url) || FALLBACK_LATEST.website_url,
              repo_url: safeHttpUrl(raw.repo_url) || FALLBACK_LATEST.repo_url,
              downloads:
                Object.keys(safeDownloads).length > 0
                  ? safeDownloads
                  : FALLBACK_LATEST.downloads,
            });
            okCount += 1;
          }
        }

        if (
          changelogRes.status === "fulfilled" &&
          Array.isArray(changelogRes.value?.releases) &&
          changelogRes.value.releases.length > 0
        ) {
          setChangelog(changelogRes.value);
          okCount += 1;
        }
      } catch {
        // Fallback already populated
      }
      setSyncState(okCount > 0 ? "online" : "fallback");
      setLastCheckedAt(new Date().toLocaleTimeString());
    }, []);

  useEffect(() => {
    void loadRemoteMeta(false);
  }, [loadRemoteMeta]);

  const hasNewVersion = compareSemver(latest.latest_version, currentVersion) > 0;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const tagStyle = (type: string) => {
    if (type === "new") {
      return {
        cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
        label: tx("新增", "NEW"),
      };
    }
    if (type === "fixed") {
      return {
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
        label: tx("修复", "FIX"),
      };
    }
    return {
      cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
      label: tx("优化", "IMPROVED"),
    };
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Header & Hero */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <img
              src="/icon.svg"
              alt="Hyperman"
              className="h-14 w-14 shrink-0 rounded-2xl border border-indigo-500/40 bg-slate-950 p-1 shadow-lg"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-100">
                  {latest.app_name || "Hyperman"}
                </h1>
                <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-indigo-300">
                  v{currentVersion}
                </span>
                {syncState === "loading" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-400">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    {tx("正在检查官网版本...", "Checking updates...")}
                  </span>
                ) : hasNewVersion ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                    <Sparkles className="h-3 w-3" />
                    {tx(
                      `发现新版本 v${latest.latest_version}`,
                      `Update available: v${latest.latest_version}`
                    )}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    {tx("当前已是最新版本", "Up to date")}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-sm text-slate-400">
                {tx(
                  "本地优先的 AI 个人工作台 · 桌面常驻守护 + 移动伴侣闭环",
                  "Local-First Personal AI Workbench · Desktop Companion + Mobile Sync"
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadRemoteMeta(true)}
            disabled={syncState === "loading"}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-white disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncState === "loading" ? "animate-spin" : ""}`} />
            {tx("检查更新", "Check Updates")}
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-300">
          {tx(
            "Hyperman 将日常执行（收件箱 / 待办 / 提醒）、多模型 AI 对话与额度治理、多品类投资助手与股票 F10 深度档案、K12 轻量学习辅导、四大开发 Agent 指挥台、Obsidian 双向知识库与实用工具箱整合在一个完全属于你的本地工作台里。所有业务数据与模型密钥均安全保存在本机。",
            "Hyperman unifies daily execution (Inbox / Todos / Reminders), multi-model AI chat & governance, multi-asset investing & F10 deep profiles, K12 study tutoring, 4-agent coding orchestration, Obsidian two-way sync, and sidebar utilities into one private local-first workbench."
          )}
        </p>

        {/* Sync source hint */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            {syncState === "online" ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  {tx(
                    "已从官网实时同步最新版本与更新日志",
                    "Synced live version & changelog from hyperman.space"
                  )}
                </span>
              </>
            ) : syncState === "fallback" ? (
              <>
                <WifiOff className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  {tx(
                    "暂未连接到官网元数据接口（离线或官网尚未部署），当前展示软件内置版本信息",
                    "Could not reach hyperman.space/meta (offline or not deployed yet); showing built-in info"
                  )}
                </span>
              </>
            ) : (
              <>
                <Info className="h-3.5 w-3.5 text-indigo-400" />
                <span>{tx("正在连接 hyperman.space 获取最新动态...", "Connecting to hyperman.space...")}</span>
              </>
            )}
          </div>
          {lastCheckedAt && (
            <span className="font-mono text-[11px] text-slate-500">
              {tx("检查时间：", "Checked: ")}
              {lastCheckedAt}
            </span>
          )}
        </div>
      </section>

      {/* Official Info Cards */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
            <Globe className="h-4 w-4 text-indigo-400" />
            {tx("官方网站", "Official Website")}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <a
              href={latest.website_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(latest.website_url);
              }}
              className="truncate text-sm font-semibold text-indigo-300 hover:underline"
            >
              {latest.website_url.replace(/^https?:\/\//, "")}
            </a>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void copyText("web", latest.website_url)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                title={tx("复制地址", "Copy URL")}
              >
                {copiedKey === "web" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
              <a
                href={latest.website_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl(latest.website_url);
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                title={tx("打开官网", "Open Website")}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
            <Mail className="h-4 w-4 text-sky-400" />
            {tx("联系与支持邮箱", "Support Email")}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <a
              href={`mailto:${latest.email}`}
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(`mailto:${latest.email}`);
              }}
              className="truncate text-sm font-semibold text-slate-100 hover:text-indigo-300 hover:underline"
            >
              {latest.email}
            </a>
            <button
              type="button"
              onClick={() => void copyText("email", latest.email)}
              className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title={tx("复制邮箱", "Copy Email")}
            >
              {copiedKey === "email" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
            <Github className="h-4 w-4 text-emerald-400" />
            {tx("开源代码仓库", "Source Repository")}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <a
              href={latest.repo_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(latest.repo_url);
              }}
              className="truncate text-sm font-semibold text-slate-100 hover:text-indigo-300 hover:underline"
            >
              hyperbluer/hyperman
            </a>
            <a
              href={latest.repo_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(latest.repo_url);
              }}
              className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title={tx("打开仓库", "Open Repository")}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* Version & Download Card */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {tx("版本信息与安装包获取", "Version & Downloads")}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {tx("当前安装版本：", "Installed: ")}
              <span className="font-mono text-slate-200">v{currentVersion}</span>
              {" · "}
              {tx("官网最新版本：", "Latest: ")}
              <span className="font-mono text-indigo-300">v{latest.latest_version}</span>
              {latest.released_at && (
                <>
                  {" · "}
                  {tx("发布日期：", "Released: ")}
                  <span className="font-mono text-slate-300">{latest.released_at}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {latest.downloads?.macos_arm64?.available && latest.downloads.macos_arm64.url && (
              <a
                href={latest.downloads.macos_arm64.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl(latest.downloads!.macos_arm64!.url);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                {hasNewVersion
                  ? tx(`下载新版 v${latest.latest_version} (M 芯片)`, `Download v${latest.latest_version} (Apple Silicon)`)
                  : tx("下载 Mac (M 芯片) 安装包", "Download Mac (Apple Silicon)")}
              </a>
            )}
            {latest.downloads?.macos_x64?.available && latest.downloads.macos_x64.url && (
              <a
                href={latest.downloads.macos_x64.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl(latest.downloads!.macos_x64!.url);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
              >
                <Download className="h-3.5 w-3.5" />
                {tx("Mac (Intel) 安装包", "Mac (Intel)")}
              </a>
            )}
          </div>
        </div>

        {latest.summary && (
          <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs leading-relaxed text-slate-300">
            {pickLocalized(latest.summary, locale)}
          </p>
        )}

        <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-400">
          <span className="rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1">
            {tx("macOS M 系列芯片：", "macOS Apple Silicon: ")}
            <strong className="text-emerald-300">
              {latest.downloads?.macos_arm64?.available
                ? tx("已提供", "Available")
                : tx("筹备中", "Soon")}
            </strong>
          </span>
          <span className="rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1">
            {tx("macOS Intel 芯片：", "macOS Intel: ")}
            <strong className="text-amber-300">
              {latest.downloads?.macos_x64?.available
                ? tx("已提供", "Available")
                : tx("预留 · 敬请期待", "Coming Soon")}
            </strong>
          </span>
          <span className="rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-1">
            {tx("Windows 10/11：", "Windows 10/11: ")}
            <strong className="text-amber-300">
              {latest.downloads?.windows_x64?.available
                ? tx("已提供", "Available")
                : tx("预留 · 敬请期待", "Coming Soon")}
            </strong>
          </span>
        </div>
      </section>

      {/* Changelog Timeline */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-100">
              {tx("更新日志", "Changelog")}
            </h2>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            hyperman.space/meta/changelog.json
          </span>
        </div>

        <div className="mt-4 space-y-5">
          {changelog.releases.map((rel) => (
            <div
              key={rel.version}
              className="rounded-xl border border-slate-800 bg-slate-950/50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 font-mono text-xs font-bold text-indigo-300">
                    v{rel.version}
                  </span>
                  <span className="text-sm font-semibold text-slate-100">
                    {pickLocalized(rel.title, locale)}
                  </span>
                </div>
                <span className="font-mono text-xs text-slate-500">{rel.released_at}</span>
              </div>

              <ul className="mt-3 space-y-2.5">
                {rel.items.map((item, idx) => {
                  const badge = tagStyle(item.type);
                  return (
                    <li key={idx} className="flex items-start gap-2.5 text-xs leading-relaxed">
                      <span
                        className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-slate-300">{pickLocalized(item.text, locale)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
