import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Coins,
  Cpu,
  Gauge,
  RefreshCw,
  Save,
  Settings2,
  Sparkles,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { LlmQuotaConfig, LlmUsagePeriod, LlmUsageSummary } from "@/lib/types";

export const FEATURE_META: Record<
  string,
  { zh: string; en: string; badge: string; bar: string }
> = {
  chat: {
    zh: "AI 多模型对话",
    en: "AI Chat",
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    bar: "bg-indigo-500",
  },
  chat_compact: {
    zh: "对话上下文压缩",
    en: "Chat Compaction",
    badge: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    bar: "bg-blue-500",
  },
  inbox_triage: {
    zh: "收件箱 AI 分诊",
    en: "Inbox AI Triage",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    bar: "bg-emerald-500",
  },
  clipper_summary: {
    zh: "网页剪藏摘要",
    en: "Web Clipper Summary",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    bar: "bg-sky-500",
  },
  invest_analysis: {
    zh: "投研催化分析",
    en: "Investing Catalyst",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    bar: "bg-amber-500",
  },
  study_quiz: {
    zh: "K12 针对性出题",
    en: "K12 Quiz Gen",
    badge: "bg-teal-500/15 text-teal-300 border-teal-500/30",
    bar: "bg-teal-500",
  },
  study_tutor: {
    zh: "K12 AI 讲题",
    en: "K12 AI Tutor",
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    bar: "bg-cyan-500",
  },
  study_vision: {
    zh: "K12 视觉识题",
    en: "K12 Vision OCR",
    badge: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30",
    bar: "bg-fuchsia-500",
  },
  toolbox_translate: {
    zh: "工具箱 AI 翻译",
    en: "Toolbox Translate",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    bar: "bg-rose-500",
  },
  connectivity_test: {
    zh: "连通性测试",
    en: "Connectivity Test",
    badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
    bar: "bg-slate-400",
  },
  internal: {
    zh: "内部 AI 调用",
    en: "Internal AI",
    badge: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    bar: "bg-violet-500",
  },
};

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatCny(cny: number): string {
  if (cny <= 0) return "0.00";
  if (cny < 0.01) return cny.toFixed(4);
  if (cny < 1) return cny.toFixed(3);
  return cny.toFixed(2);
}

interface Props {
  refreshSignal: number;
  onJumpHistory?: (feature?: string) => void;
}

export function LlmUsagePanel({ refreshSignal, onJumpHistory }: Props) {
  const { tx } = useI18n();
  const [period, setPeriod] = useState<LlmUsagePeriod>("today");
  const [summary, setSummary] = useState<LlmUsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [showQuotaEdit, setShowQuotaEdit] = useState(false);
  const [savingQuota, setSavingQuota] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [quotaDraft, setQuotaDraft] = useState<LlmQuotaConfig>({
    monthly_token_limit: 0,
    monthly_budget_usd: 0,
    daily_call_limit: 0,
    alert_threshold_pct: 80,
    usd_to_cny_rate: 7.25,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getLlmUsageSummary(period);
      setSummary(data);
      setQuotaDraft(data.quota);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleSaveQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuota(true);
    setNotice(null);
    try {
      await api.updateLlmQuota({
        monthly_token_limit: Math.max(0, Math.floor(Number(quotaDraft.monthly_token_limit) || 0)),
        monthly_budget_usd: Math.max(0, Number(quotaDraft.monthly_budget_usd) || 0),
        daily_call_limit: Math.max(0, Math.floor(Number(quotaDraft.daily_call_limit) || 0)),
        alert_threshold_pct: Math.min(
          100,
          Math.max(10, Math.floor(Number(quotaDraft.alert_threshold_pct) || 80))
        ),
        usd_to_cny_rate: Math.max(0.1, Number(quotaDraft.usd_to_cny_rate) || 7.25),
      });
      setShowQuotaEdit(false);
      setNotice(tx("已更新大模型月度/每日使用额度配置", "Saved LLM quota settings"));
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingQuota(false);
    }
  };

  const rate = summary?.quota.usd_to_cny_rate ?? 7.25;
  const maxTrendCalls = Math.max(
    1,
    ...(summary?.daily_trend.map((d) => d.calls) ?? [1])
  );
  const totalFeatureTokens = Math.max(
    1,
    ...(summary ? [summary.by_feature.reduce((s, f) => s + f.total_tokens, 0)] : [1])
  );

  const renderProgressBar = (pct: number | null, threshold: number) => {
    if (pct === null) return null;
    const clamped = Math.min(100, Math.max(0, pct));
    const color =
      pct >= 100
        ? "bg-rose-500"
        : pct >= threshold
          ? "bg-amber-500"
          : "bg-indigo-500";
    return (
      <div className="mt-2 space-y-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${color}`}
            style={{ width: `${clamped}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span>{tx("已用比例", "Used")}</span>
          <span className={pct >= threshold ? "font-semibold text-amber-400" : "text-slate-300"}>
            {pct.toFixed(1)}%
          </span>
        </div>
      </div>
    );
  };

  const periodOptions: { key: LlmUsagePeriod; zh: string; en: string }[] = [
    { key: "today", zh: "今日", en: "Today" },
    { key: "yesterday", zh: "昨日", en: "Yesterday" },
    { key: "7d", zh: "近 7 天", en: "Last 7d" },
    { key: "30d", zh: "近 30 天", en: "Last 30d" },
    { key: "90d", zh: "近 90 天", en: "Last 90d" },
  ];
  const activePeriodMeta =
    periodOptions.find((o) => o.key === period) ?? periodOptions[0];
  const periodLabel = tx(activePeriodMeta.zh, activePeriodMeta.en);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {periodOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setPeriod(opt.key)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                period === opt.key
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
              }`}
            >
              {tx(opt.zh, opt.en)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowQuotaEdit((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {tx("设置使用额度", "Set Quota")}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {tx("刷新", "Refresh")}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* Quota Warning Banner */}
      {summary?.quota_status.alert_triggered && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {tx(
              `额度预警：当前消耗已达到预设阈值（${summary.quota.alert_threshold_pct}%），请注意控制大模型调用频率或调整额度上限。`,
              `Quota alert: usage reached ${summary.quota.alert_threshold_pct}% of your configured limit.`
            )}
          </span>
        </div>
      )}

      {/* Inline Global Quota Config Form */}
      {showQuotaEdit && (
        <form
          onSubmit={handleSaveQuota}
          className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-950/80 p-4 text-xs"
        >
          <div className="font-semibold text-slate-100">
            {tx("全局大模型使用额度与预算设置（0 表示不限制）", "Global LLM Quota & Budget (0 = unlimited)")}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("月度 Token 上限", "Monthly Token Limit")}
              </span>
              <input
                type="number"
                min={0}
                step={50000}
                value={quotaDraft.monthly_token_limit}
                onChange={(e) =>
                  setQuotaDraft({ ...quotaDraft, monthly_token_limit: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("月度预算上限 (USD)", "Monthly Budget (USD)")}
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={quotaDraft.monthly_budget_usd}
                onChange={(e) =>
                  setQuotaDraft({ ...quotaDraft, monthly_budget_usd: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("每日调用次数上限", "Daily Call Limit")}
              </span>
              <input
                type="number"
                min={0}
                step={10}
                value={quotaDraft.daily_call_limit}
                onChange={(e) =>
                  setQuotaDraft({ ...quotaDraft, daily_call_limit: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("预警阈值 (%)", "Alert Threshold (%)")}
              </span>
              <input
                type="number"
                min={10}
                max={100}
                value={quotaDraft.alert_threshold_pct}
                onChange={(e) =>
                  setQuotaDraft({ ...quotaDraft, alert_threshold_pct: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("USD → CNY 汇率", "USD to CNY Rate")}
              </span>
              <input
                type="number"
                min={0.1}
                step={0.05}
                value={quotaDraft.usd_to_cny_rate}
                onChange={(e) =>
                  setQuotaDraft({ ...quotaDraft, usd_to_cny_rate: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowQuotaEdit(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
            >
              {tx("取消", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={savingQuota}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {tx("保存额度", "Save Quota")}
            </button>
          </div>
        </form>
      )}

      {/* Top 5 KPI & Quota Cards */}
      {summary && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{tx("今日单日调用", "Today")}</span>
              <Activity className="h-3.5 w-3.5 text-indigo-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-100">{summary.today.calls}</span>
              {summary.quota.daily_call_limit > 0 && (
                <span className="font-mono text-xs text-slate-500">
                  / {summary.quota.daily_call_limit}
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {formatTokens(summary.today.total_tokens)} tokens · ¥
              {formatCny(summary.today.estimated_cost_usd * rate)}
            </div>
            {renderProgressBar(
              summary.quota_status.daily_calls_used_pct,
              summary.quota.alert_threshold_pct
            )}
          </div>

          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{tx("昨日单日调用", "Yesterday")}</span>
              <Activity className="h-3.5 w-3.5 text-violet-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-100">
                {summary.yesterday?.calls ?? 0}
              </span>
              {(summary.yesterday?.error_calls ?? 0) > 0 && (
                <span className="text-xs text-rose-400">
                  {summary.yesterday?.error_calls} {tx("失败", "err")}
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {formatTokens(summary.yesterday?.total_tokens ?? 0)} tokens · ¥
              {formatCny((summary.yesterday?.estimated_cost_usd ?? 0) * rate)}
            </div>
          </div>

          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{tx("本月 Token 消耗", "Month Tokens")}</span>
              <Gauge className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-100">
                {formatTokens(summary.month.total_tokens)}
              </span>
              {summary.quota.monthly_token_limit > 0 && (
                <span className="font-mono text-xs text-slate-500">
                  / {formatTokens(summary.quota.monthly_token_limit)}
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {tx(
                `输入 ${formatTokens(summary.month.prompt_tokens)} · 输出 ${formatTokens(summary.month.completion_tokens)}`,
                `In ${formatTokens(summary.month.prompt_tokens)} · Out ${formatTokens(summary.month.completion_tokens)}`
              )}
            </div>
            {renderProgressBar(
              summary.quota_status.token_used_pct,
              summary.quota.alert_threshold_pct
            )}
          </div>

          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{tx("本月预估费用", "Month Est. Cost")}</span>
              <Coins className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-100">
                ¥{formatCny(summary.month.estimated_cost_usd * rate)}
              </span>
              <span className="font-mono text-xs text-slate-400">
                (${summary.month.estimated_cost_usd.toFixed(4)})
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {summary.quota.monthly_budget_usd > 0
                ? tx(
                    `月度预算 $${summary.quota.monthly_budget_usd.toFixed(2)} (≈¥${(summary.quota.monthly_budget_usd * rate).toFixed(1)})`,
                    `Budget $${summary.quota.monthly_budget_usd.toFixed(2)}`
                  )
                : tx("未设预算上限（按参考单价估算）", "No budget cap (estimated)")}
            </div>
            {renderProgressBar(
              summary.quota_status.budget_used_pct,
              summary.quota.alert_threshold_pct
            )}
          </div>

          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{tx(`${periodLabel} 总调用`, `${periodLabel} Calls`)}</span>
              <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-xl font-bold text-slate-100">{summary.period.calls}</span>
              <span className="text-xs text-emerald-400">
                {summary.period.ok_calls} {tx("成功", "ok")}
              </span>
              {summary.period.error_calls > 0 && (
                <span className="text-xs text-rose-400">
                  {summary.period.error_calls} {tx("失败", "err")}
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {formatTokens(summary.period.total_tokens)} tokens · ¥
              {formatCny(summary.period.estimated_cost_usd * rate)}
            </div>
          </div>
        </div>
      )}

      {/* Feature Breakdown (AI Chat + Internal Integrated AI Features) */}
      {summary && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <BarChart3 className="h-4 w-4 text-indigo-400" />
                {tx(
                  `AI 功能场景消耗明细（${periodLabel}）`,
                  `Usage by Feature (${periodLabel})`
                )}
              </div>
              <span className="text-[10px] text-slate-500">
                {tx("点击任意场景查看调用明细", "Click a feature to inspect logs")}
              </span>
            </div>

            {summary.by_feature.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
                {tx(
                  "当前周期暂无大模型调用记录。发起 AI 对话或触发收件箱/剪藏/投研 AI 分析后将自动记录。",
                  "No LLM usage recorded in this period yet."
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {summary.by_feature.map((f) => {
                  const meta = FEATURE_META[f.feature] ?? FEATURE_META.internal;
                  const pct = Math.max(2, Math.round((f.total_tokens / totalFeatureTokens) * 100));
                  return (
                    <button
                      key={f.feature}
                      type="button"
                      onClick={() => onJumpHistory?.(f.feature)}
                      className="block w-full rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 text-left transition hover:border-indigo-500/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-medium ${meta.badge}`}
                          >
                            {tx(meta.zh, meta.en)}
                          </span>
                          <span className="text-slate-300">
                            {f.calls} {tx("次调用", "calls")}
                          </span>
                          {f.error_calls > 0 && (
                            <span className="text-[11px] text-rose-400">
                              ({f.error_calls} {tx("失败", "err")})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px] text-slate-300">
                          <span>{formatTokens(f.total_tokens)} tok</span>
                          {f.avg_latency_ms != null && (
                            <span className="text-slate-500">{f.avg_latency_ms}ms</span>
                          )}
                          <span className="text-amber-300">
                            ¥{(f.estimated_cost_usd * rate).toFixed(3)}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full ${meta.bar}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
                        <span>
                          Prompt {formatTokens(f.prompt_tokens)} · Completion{" "}
                          {formatTokens(f.completion_tokens)}
                        </span>
                        <span>{pct}%</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Daily Trend Mini Bar Chart */}
          <div className="hm-surface-card flex flex-col justify-between space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-100">
                {tx("每日调用趋势", "Daily Calls Trend")}
              </div>
              <div className="flex items-center gap-3 text-[10px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-indigo-500" />
                  {tx("AI 对话", "Chat")}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                  {tx("内部 AI", "Internal")}
                </span>
              </div>
            </div>

            <div className="flex h-40 items-end gap-1 pt-2">
              {summary.daily_trend.map((pt) => {
                const totalH = pt.calls > 0 ? Math.max(8, Math.round((pt.calls / maxTrendCalls) * 100)) : 2;
                const chatShare = pt.calls > 0 ? (pt.chat_calls / pt.calls) * 100 : 0;
                const internalShare = 100 - chatShare;
                return (
                  <div
                    key={pt.date}
                    title={`${pt.date}: ${pt.calls} calls (${pt.chat_calls} chat, ${pt.internal_calls} internal) · ${formatTokens(pt.total_tokens)} tokens`}
                    className="group flex h-full flex-1 flex-col items-center justify-end"
                  >
                    <div
                      className="flex w-full max-w-[14px] flex-col justify-end overflow-hidden rounded-t bg-slate-800/80 transition-all group-hover:opacity-90"
                      style={{ height: `${totalH}%` }}
                    >
                      {pt.internal_calls > 0 && (
                        <div
                          className="w-full bg-emerald-500"
                          style={{ height: `${internalShare}%` }}
                        />
                      )}
                      {pt.chat_calls > 0 && (
                        <div
                          className="w-full bg-indigo-500"
                          style={{ height: `${chatShare}%` }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between font-mono text-[10px] text-slate-500">
              <span>{summary.daily_trend[0]?.date.slice(5)}</span>
              <span>
                {summary.daily_trend[Math.floor(summary.daily_trend.length / 2)]?.date.slice(5)}
              </span>
              <span>{summary.daily_trend[summary.daily_trend.length - 1]?.date.slice(5)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Provider & Model Breakdown */}
      {summary && (summary.by_provider.length > 0 || summary.by_model.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="hm-surface-card space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Cpu className="h-4 w-4 text-indigo-400" />
              {tx(
                `各厂商用量与月度额度（${periodLabel}）`,
                `Usage & Monthly Quota by Provider (${periodLabel})`
              )}
            </div>
            <div className="space-y-2">
              {summary.by_provider.map((p) => {
                const tokPct =
                  p.quota_monthly_tokens > 0
                    ? Math.round((p.month_tokens / p.quota_monthly_tokens) * 1000) / 10
                    : null;
                const usdPct =
                  p.quota_monthly_usd > 0
                    ? Math.round((p.month_cost_usd / p.quota_monthly_usd) * 1000) / 10
                    : null;
                return (
                  <div
                    key={p.provider_id || p.provider_name}
                    className="rounded-lg border border-slate-800/80 bg-slate-950/55 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-200">{p.provider_name}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {p.calls} {tx("次", "calls")} · {formatTokens(p.total_tokens)} tok · ¥
                        {(p.estimated_cost_usd * rate).toFixed(3)}
                      </span>
                    </div>
                    {tokPct !== null && (
                      <div className="mt-1.5 text-[10px] text-slate-400">
                        {tx("本月 Token 额度", "Month Token Quota")}: {formatTokens(p.month_tokens)}{" "}
                        / {formatTokens(p.quota_monthly_tokens)} ({tokPct}%)
                        {renderProgressBar(tokPct, summary.quota.alert_threshold_pct)}
                      </div>
                    )}
                    {usdPct !== null && (
                      <div className="mt-1.5 text-[10px] text-slate-400">
                        {tx("本月预算额度", "Month Budget")}: ${p.month_cost_usd.toFixed(4)} / $
                        {p.quota_monthly_usd.toFixed(2)} ({usdPct}%)
                        {renderProgressBar(usdPct, summary.quota.alert_threshold_pct)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="hm-surface-card space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              {tx(`各模型消耗明细 Top 20（${periodLabel}）`, `Top Models Breakdown (${periodLabel})`)}
            </div>
            {summary.by_model.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 py-6 text-center text-xs text-slate-500">
                {tx(`「${periodLabel}」暂无模型调用明细。`, `No model usage in ${periodLabel}.`)}
              </div>
            ) : (
            <div className="space-y-1.5">
              {summary.by_model.map((m) => (
                <div
                  key={`${m.provider_name}-${m.model}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/55 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-slate-200">{m.model}</div>
                    <div className="text-[10px] text-slate-500">{m.provider_name}</div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px]">
                    <div className="text-slate-200">
                      {m.calls} {tx("次", "calls")} · {formatTokens(m.total_tokens)} tok
                    </div>
                    <div className="text-[10px] text-amber-300">
                      ¥{(m.estimated_cost_usd * rate).toFixed(3)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
