import { useEffect, useState } from "react";
import { Cpu, Settings, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ActiveDefaultLlm, LlmFeatureRouteItem } from "@/lib/types";

export type AiAssistScene = "inbox" | "clipper" | "investing" | "study" | "software";

const SCENE_FEATURE_KEY: Record<AiAssistScene, string> = {
  inbox: "inbox_triage",
  clipper: "clipper_summary",
  investing: "invest_analysis",
  study: "study_quiz",
  software: "software_guide",
};

interface Props {
  scene: AiAssistScene;
  refreshSignal?: number;
  onConfigure?: () => void;
}

export function AiAssistHint({ scene, refreshSignal = 0, onConfigure }: Props) {
  const { tx } = useI18n();
  const [info, setInfo] = useState<ActiveDefaultLlm | null>(null);
  const [route, setRoute] = useState<LlmFeatureRouteItem | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [res, routes] = await Promise.all([
          api.getActiveDefaultLlm(),
          api.getLlmFeatureRouting().catch(() => [] as LlmFeatureRouteItem[]),
        ]);
        if (!active) return;
        setInfo(res);
        const featKey = SCENE_FEATURE_KEY[scene];
        setRoute(routes.find((r) => r.feature === featKey) ?? null);
      } catch {
        // ignore if unauthenticated
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshSignal, scene]);

  if (!info) return null;

  const isDisabled = route !== null && !route.enabled;
  const isPinned = route !== null && route.enabled && route.effective_mode === "pinned";
  const isAiActive = !isDisabled && (isPinned || info.configured);
  const activeProvName = isPinned
    ? route?.effective_provider_name || "LLM"
    : info.provider_name || "LLM";
  const activeModelName = isPinned ? route?.effective_model || "-" : info.model || "-";

  const copy = {
    inbox: {
      active: tx(
        "新入箱内容与微信发来的消息将自动调用该模型生成摘要、推荐流转类型与优先级（失败时自动回退本地关键词规则）。",
        "New captures & WeChat messages automatically use this model for AI summary, triage type & priority (with local rule fallback)."
      ),
      disabled: tx(
        "你已主动关闭本模块的 AI 自动赋能，当前仅使用本地关键词与 URL 正则极速分诊（零 Token 消耗）。",
        "AI empowerment is turned off for this module; running local keyword & URL rules only (zero token spend)."
      ),
      fallback: tx(
        "当前按本地关键词与 URL 正则自动分诊；前往「大模型配置」启用任意大模型后，即可升级为 AI 智能摘要与分类。",
        "Currently using local keyword & URL triage rules. Enable any LLM in LLM Models for AI summaries & routing."
      ),
    },
    clipper: {
      active: tx(
        "网页剪藏抓取正文后，会自动调用该模型提炼 3 条中文核心要点并生成精准标签写入 Obsidian Clippings/。",
        "Clipped webpages automatically use this model to extract 3 key takeaways and tags into Obsidian Clippings/."
      ),
      disabled: tx(
        "你已主动关闭网页剪藏 AI 摘要，当前仅截取正文开头并自动打基础标签（零 Token 消耗）。",
        "AI summary is turned off for Web Clipper; using opening excerpt & basic tags only."
      ),
      fallback: tx(
        "当前剪藏仅截取网页正文前几句作为摘要；在「大模型配置」启用模型后，将自动提炼 3 条结构化要点与智能标签。",
        "Currently uses the opening sentences as summary. Configure an LLM in LLM Models for AI bullet takeaways & smart tags."
      ),
    },
    investing: {
      active: tx(
        "手动录入情报，或三源快讯预筛命中自选/赛道池时，会自动调用该模型结合你的持仓逻辑做利好/利空与传导链分析（无关快讯仍走本地降噪省 Token）。",
        "Manual intel & watchlist-matched news feeds automatically invoke this model for bullish/bearish & thesis impact analysis (unrelated news stays local)."
      ),
      disabled: tx(
        "你已主动关闭投研催化 AI 分析，当前仅按本地标的/关键词打分（零 Token 消耗）。",
        "AI catalyst analysis is turned off for Investing; using local keyword scoring only."
      ),
      fallback: tx(
        "当前按标的简称/代码/板块关键词打分；在「大模型配置」启用模型后，将结合你的核心持仓逻辑做深度催化与传导链分析。",
        "Currently scored by local ticker/tag/sentiment rules. Configure an LLM in LLM Models for thesis-aware catalyst impact analysis."
      ),
    },
    study: {
      active: tx(
        "将结合你本地文件夹中的学校 PDF/Word 试卷与孩子错题本，严格按当前年级考纲生成贴合校内进度的针对性变式题与双模式讲解（所有调用自动计入大模型额度明细）。",
        "Uses your local school PDF/Word materials & mistake notebook to generate grade-aligned targeted quizzes and dual-mode tutoring."
      ),
      disabled: tx(
        "K12 AI 出题赋能当前已关闭，出题将直接从本地资料抽取原题，不消耗大模型 Token。",
        "K12 AI quiz generation is turned off; extracting directly from local materials with zero token spend."
      ),
      fallback: tx(
        "PDF/Word 资料本地解析与错题本完全免费；在「大模型配置」启用模型后，即可解锁贴合校内考法的 AI 针对性出题与苏格拉底讲题。",
        "Local PDF/Word indexing & mistakes work offline. Configure an LLM in LLM Models to unlock targeted quiz generation & AI tutoring."
      ),
    },
    software: {
      active: tx(
        "点击「建安装文档」时，将优先调用该模型为对应软件自动撰写安装命令、初始化配置、常用 Demo 与排障指南写入 Obsidian（失败自动回退本地模板）。",
        "Clicking Create Install Doc will first use this model to draft tailored install commands, setup steps & quick-start tips into Obsidian."
      ),
      disabled: tx(
        "常用软件 AI 安装文档当前已关闭，新建文档将直接使用本地标准 Markdown 模板（零 Token 消耗）。",
        "Software AI install guide is turned off; using local Markdown template with zero token spend."
      ),
      fallback: tx(
        "当前使用本地标准 Markdown 模板生成安装文档；在「大模型配置」启用任意模型后，将优先由 AI 撰写专属安装与使用指南。",
        "Currently uses the local Markdown template. Enable an LLM in LLM Models to generate AI-authored installation guides."
      ),
    },
  }[scene];

  const badgeLabel = isDisabled
    ? tx("AI已关闭", "AI Off")
    : isAiActive
      ? tx("AI增强", "AI Enhanced")
      : tx("本地规则", "Local Rules");

  const badgeTooltip = isDisabled
    ? tx("当前模块已关闭 AI 增强，仅使用本地规则（零 Token）", "AI disabled for this module (local rules only)")
    : isAiActive
      ? tx(
          `${isPinned ? "模块指定模型" : "当前使用模型"}：${activeProvName} (${activeModelName})`,
          `${isPinned ? "Pinned model" : "Active model"}: ${activeProvName} (${activeModelName})`
        )
      : tx("未配置大模型，当前使用本地规则引擎", "No LLM configured; using local rules");

  const configTooltip = isDisabled
    ? tx("去开启 / 选择模型", "Enable / pick model")
    : isAiActive
      ? tx("调整模块模型", "Configure module model")
      : tx("去配置大模型", "Configure LLM");

  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[11px] ${
        isAiActive
          ? "border-indigo-500/30 bg-indigo-500/8 text-slate-300"
          : "border-slate-800 bg-slate-900/55 text-slate-400"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className="group relative inline-flex shrink-0"
          title={badgeTooltip}
        >
          <span
            className={`inline-flex cursor-default items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-tight ${
              isAiActive
                ? "bg-indigo-600 text-white shadow-xs"
                : "bg-slate-700/85 text-slate-200"
            }`}
          >
            {isAiActive ? (
              <Sparkles className="h-3 w-3 shrink-0" />
            ) : (
              <Cpu className="h-3 w-3 shrink-0" />
            )}
            <span>{badgeLabel}</span>
          </span>
          <span className="pointer-events-none absolute left-0 top-full z-40 mt-1.5 hidden w-max max-w-xs whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-[11px] text-slate-100 shadow-xl backdrop-blur-md group-hover:block">
            {isAiActive ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-slate-400">
                  {isPinned ? tx("指定模型：", "Pinned: ") : tx("当前模型：", "Model: ")}
                </span>
                <span className="font-mono font-medium text-indigo-300">
                  {activeProvName} ({activeModelName})
                </span>
              </span>
            ) : (
              <span>{badgeTooltip}</span>
            )}
          </span>
        </span>
        <div className="min-w-0 leading-relaxed">
          <span>{isDisabled ? copy.disabled : isAiActive ? copy.active : copy.fallback}</span>
        </div>
      </div>

      {onConfigure && (
        <span className="group relative inline-flex shrink-0">
          <button
            type="button"
            onClick={onConfigure}
            title={configTooltip}
            aria-label={configTooltip}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900/80 text-indigo-300 transition hover:border-indigo-500/50 hover:bg-slate-800 hover:text-indigo-200"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <span className="pointer-events-none absolute right-0 top-full z-40 mt-1.5 hidden whitespace-nowrap rounded-md border border-slate-700 bg-slate-900/95 px-2 py-1 text-[10px] text-slate-200 shadow-lg group-hover:block">
            {configTooltip}
          </span>
        </span>
      )}
    </div>
  );
}
