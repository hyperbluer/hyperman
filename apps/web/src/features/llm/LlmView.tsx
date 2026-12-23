import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Cpu,
  History,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { LlmFeatureRoutingPanel } from "@/features/llm/LlmFeatureRoutingPanel";
import { LlmHistoryPanel } from "@/features/llm/LlmHistoryPanel";
import { formatTokens, LlmUsagePanel } from "@/features/llm/LlmUsagePanel";
import { LlmConfigPanel } from "@/features/settings/LlmConfigPanel";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ActiveDefaultLlm, LlmUsageSummary, ModuleId } from "@/lib/types";

type LlmTab = "config" | "routing" | "usage" | "history";

interface Props {
  refreshSignal: number;
  onNavigate: (module: ModuleId, extra?: { docId?: string; conversationId?: string }) => void;
}

export function LlmView({ refreshSignal, onNavigate }: Props) {
  const { t, tx } = useI18n();
  const [activeTab, setActiveTab] = useState<LlmTab>("config");
  const [historyFeatureFilter, setHistoryFeatureFilter] = useState<string>("all");
  const [activeDefault, setActiveDefault] = useState<ActiveDefaultLlm | null>(null);
  const [usageBrief, setUsageBrief] = useState<LlmUsageSummary | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const [def, sum] = await Promise.all([
        api.getActiveDefaultLlm(),
        api.getLlmUsageSummary(30),
      ]);
      setActiveDefault(def);
      setUsageBrief(sum);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleJumpHistory = (feature?: string) => {
    setHistoryFeatureFilter(feature || "all");
    setActiveTab("history");
  };

  const handleOpenChat = (conversationId?: string) => {
    onNavigate("chat", conversationId ? { conversationId } : undefined);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Cpu className="h-5 w-5 text-indigo-400" />
            {t("nav.llm")}
          </h1>
          <p className="text-xs text-slate-400">{t("llm.sectionSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => handleOpenChat()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          {tx("进入 AI 多模型对话 →", "Open AI Chat →")}
        </button>
      </div>

      {/* Active Default Model + Usage Quota Quick Strip */}
      {activeDefault && (
        <div className="hm-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-slate-900/65 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="font-medium text-slate-100">
                {activeDefault.configured
                  ? tx(
                      `当前全局默认模型：${activeDefault.provider_name} · ${activeDefault.model}`,
                      `Active Global Default: ${activeDefault.provider_name} · ${activeDefault.model}`
                    )
                  : tx("尚未设定全局默认大模型", "No global default LLM configured yet")}
              </div>
              <div className="text-[11px] text-slate-400">
                {activeDefault.configured
                  ? tx(
                      "已自动赋能：AI 对话默认模型 · 全局收件箱分诊（含微信）· Obsidian 剪藏摘要 · 投研催化分析",
                      "Powering: AI Chat default · Inbox & WeChat triage · Obsidian Web Clipper · Investing catalysts"
                    )
                  : tx(
                      "在下方任意厂商中填入 API Key（或配置本地 Ollama）并设为默认即可全局激活",
                      "Add an API key below (or configure local Ollama) and set it as default to activate globally"
                    )}
              </div>
            </div>
          </div>

          {usageBrief && (
            <button
              type="button"
              onClick={() => setActiveTab("usage")}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] transition ${
                usageBrief.quota_status.alert_triggered
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20"
                  : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-indigo-500/40"
              }`}
            >
              {usageBrief.quota_status.alert_triggered && (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              )}
              <span>
                {tx(
                  `今日 ${usageBrief.today.calls} 次 · 本月 ${formatTokens(usageBrief.month.total_tokens)} tok`,
                  `Today ${usageBrief.today.calls} · Month ${formatTokens(usageBrief.month.total_tokens)} tok`
                )}
              </span>
              {usageBrief.quota_status.token_used_pct != null && (
                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                  {usageBrief.quota_status.token_used_pct}%
                </span>
              )}
            </button>
          )}
        </div>
      )}

      {/* Main Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/90 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("config")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
            activeTab === "config"
              ? "bg-indigo-600 text-white shadow-sm"
              : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {tx("模型与接口配置", "Providers & Models")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("routing")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
            activeTab === "routing"
              ? "bg-indigo-600 text-white shadow-sm"
              : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {tx("AI 自动赋能模块", "AI Module Routing")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("usage")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
            activeTab === "usage"
              ? "bg-indigo-600 text-white shadow-sm"
              : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          {tx("使用额度与统计", "Quota & Usage")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
            activeTab === "history"
              ? "bg-indigo-600 text-white shadow-sm"
              : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
          }`}
        >
          <History className="h-3.5 w-3.5" />
          {tx("历史对话与调用明细", "History & Call Logs")}
        </button>
      </div>

      {activeTab === "config" && <LlmConfigPanel onChanged={() => void loadOverview()} />}
      {activeTab === "routing" && (
        <LlmFeatureRoutingPanel
          refreshSignal={refreshSignal}
          onChanged={() => void loadOverview()}
        />
      )}
      {activeTab === "usage" && (
        <LlmUsagePanel refreshSignal={refreshSignal} onJumpHistory={handleJumpHistory} />
      )}
      {activeTab === "history" && (
        <LlmHistoryPanel
          refreshSignal={refreshSignal}
          initialFeatureFilter={historyFeatureFilter}
          onOpenChat={handleOpenChat}
        />
      )}
    </div>
  );
}
