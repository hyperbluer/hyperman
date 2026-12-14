import { useEffect, useState } from "react";
import {
  BarChart3,
  Building2,
  ExternalLink,
  Layers,
  Loader2,
  Newspaper,
  RefreshCw,
  Tag,
  Target,
  Users,
  X,
} from "lucide-react";
import { api, openExternalUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { InvestAsset, QuoteItem, StockProfileData } from "@/lib/types";

interface Props {
  asset: InvestAsset;
  initialQuote?: QuoteItem;
  onClose: () => void;
}

function fmtNum(val: number | null | undefined, digits = 2, suffix = ""): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtSignedPct(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

function fmtHolders(count: number | null | undefined, isEn: boolean): string {
  if (count === null || count === undefined) return "—";
  if (!isEn && count >= 10000) {
    return `${(count / 10000).toFixed(2)} 万户`;
  }
  return count.toLocaleString();
}

export function AssetProfileModal({ asset, initialQuote, onClose }: Props) {
  const { tx, locale } = useI18n();
  const isEn = locale === "en-US";
  const [profile, setProfile] = useState<StockProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFullIntro, setShowFullIntro] = useState(false);

  const loadProfile = async (refresh = false) => {
    if (refresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.getInvestAssetProfile(asset.id, refresh);
      setProfile(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadProfile(false);
  }, [asset.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const price = profile?.price ?? initialQuote?.price ?? null;
  const changePct = profile?.change_pct ?? initialQuote?.change_pct ?? null;
  const changeAmt = profile?.change_amount ?? initialQuote?.change_amount ?? null;
  const currency = profile?.currency || initialQuote?.currency || "CNY";
  const up = (changePct ?? 0) >= 0;

  const fs = profile?.forecast_summary;
  const hasTargetRange =
    fs &&
    fs.target_price_low !== null &&
    fs.target_price_high !== null &&
    fs.target_price_avg !== null;

  // Position of current price & avg target on the target price bar
  let minScale = fs?.target_price_low ?? 0;
  let maxScale = fs?.target_price_high ?? 0;
  if (hasTargetRange && price !== null) {
    minScale = Math.min(minScale, price);
    maxScale = Math.max(maxScale, price);
  }
  const span = Math.max(0.0001, maxScale - minScale);
  const pctPos = (v: number) => Math.max(0, Math.min(100, ((v - minScale) / span) * 100));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 backdrop-blur-xs sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-slate-100 sm:text-lg">
                {asset.name}
              </h2>
              <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 font-mono text-xs text-indigo-300">
                {asset.market}:{asset.symbol}
              </span>
              {profile?.company.industry && (
                <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                  {profile.company.industry}
                </span>
              )}
              <span className="rounded-md bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {currency}
              </span>
            </div>
            {profile?.company.company_name && (
              <p className="mt-0.5 truncate text-[11px] text-slate-400">
                {profile.company.company_name}
                {profile.company.listing_date
                  ? ` · ${tx("上市", "IPO")}: ${profile.company.listing_date}`
                  : ""}
                {profile.company.region ? ` · ${profile.company.region}` : ""}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || refreshing}
              onClick={() => void loadProfile(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {tx("刷新", "Refresh")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={tx("关闭", "Close")}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* 1. Price & Core Valuation KPI Strip */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-2xl font-bold text-slate-100 sm:text-3xl">
                  {price !== null ? price : "—"}
                </span>
                <span
                  className={`font-mono text-sm font-semibold ${
                    changePct === null
                      ? "text-slate-400"
                      : up
                        ? "text-rose-400"
                        : "text-emerald-400"
                  }`}
                >
                  {fmtSignedPct(changePct)}
                  {changeAmt !== null
                    ? ` (${changeAmt >= 0 ? "+" : ""}${changeAmt.toFixed(price !== null && price < 10 ? 4 : 2)})`
                    : ""}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                {profile && profile.day_high !== null && profile.day_low !== null && (
                  <span>
                    {tx("日内区间", "Day Range")}:{" "}
                    <span className="font-mono text-slate-200">
                      {profile.day_low} ~ {profile.day_high}
                    </span>
                  </span>
                )}
                {profile?.prev_close !== null && profile?.prev_close !== undefined && (
                  <span>
                    {tx("昨收", "Prev")}:{" "}
                    <span className="font-mono text-slate-200">{profile.prev_close}</span>
                  </span>
                )}
                {profile && (
                  <span className="text-[10px] text-slate-500">
                    {tx("数据源", "Source")}: {profile.quote_source}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("总市值", "Market Cap")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {profile?.total_market_cap_yi !== null && profile?.total_market_cap_yi !== undefined
                    ? `${profile.total_market_cap_yi.toFixed(2)} ${currency === "USD" ? tx("亿美元", "00M USD") : tx("亿", "00M")}`
                    : "—"}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("流通市值", "Float Cap")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {profile?.float_market_cap_yi !== null && profile?.float_market_cap_yi !== undefined
                    ? `${profile.float_market_cap_yi.toFixed(2)} ${tx("亿", "00M")}`
                    : "—"}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("市盈率 (PE-TTM)", "PE (TTM)")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {fmtNum(profile?.pe_ttm, 2)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("市净率 (PB)", "PB Ratio")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {fmtNum(profile?.pb, 2)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("换手率", "Turnover")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {fmtNum(profile?.turnover_rate, 2, "%")}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">{tx("最新股东人数", "Shareholders")}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {fmtHolders(profile?.shareholders?.holder_count, isEn)}
                </div>
                {profile?.shareholders?.change_pct !== null &&
                  profile?.shareholders?.change_pct !== undefined && (
                    <div
                      className={`font-mono text-[10px] ${
                        profile.shareholders.change_pct <= 0
                          ? "text-rose-400"
                          : "text-emerald-400"
                      }`}
                    >
                      {tx("较上期", "QoQ")} {fmtSignedPct(profile.shareholders.change_pct)}
                    </div>
                  )}
              </div>
            </div>

            {asset.core_thesis && (
              <div className="mt-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
                <span className="font-semibold">{tx("我的核心逻辑：", "My Core Thesis: ")}</span>
                {asset.core_thesis}
              </div>
            )}

            {profile?.notes && profile.notes.length > 0 && (
              <div className="mt-2 space-y-1">
                {profile.notes.map((n, i) => (
                  <p key={i} className="text-[11px] text-slate-400">
                    • {n}
                  </p>
                ))}
              </div>
            )}
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
              <span>{tx("正在并行拉取 F10 公司资料、季度财报、股东户数与机构预测...", "Loading company profile, financials, shareholders & broker targets...")}</span>
            </div>
          ) : (
            profile && (
              <>
                {/* 2. Concept Themes */}
                {profile.concepts.length > 0 && (
                  <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                    <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                      <Tag className="h-3.5 w-3.5 text-indigo-400" />
                      {tx("概念题材", "Concept Themes")} ({profile.concepts.length})
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {profile.concepts.map((c) => (
                        <span
                          key={c}
                          className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] text-indigo-300"
                        >
                          #{c}
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                {/* 3. Institutional Target Price Range & Broker Forecast Details */}
                {(hasTargetRange ||
                  (fs && fs.org_count > 0) ||
                  profile.broker_forecasts.length > 0) && (
                  <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <Target className="h-3.5 w-3.5 text-amber-400" />
                        {tx("机构预测股价区间与研报明细", "Institutional Price Targets & Forecasts")}
                      </h3>
                      {fs?.consensus_rating && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">
                            {tx("综合评级", "Consensus")}: {fs.consensus_rating}
                          </span>
                          <span className="text-slate-400">
                            {fs.period_label ? `${fs.period_label} ` : ""}
                            {fs.org_count} {tx("家机构", "brokers")}
                          </span>
                        </div>
                      )}
                    </div>

                    {hasTargetRange && fs && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <div>
                            <div className="text-[11px] text-slate-400">
                              {tx("预测最低价", "Target Low")}
                            </div>
                            <div className="font-mono text-base font-semibold text-emerald-400">
                              {fmtNum(fs.target_price_low, 2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-400">
                              {tx("机构一致均价", "Target Mean")}
                            </div>
                            <div className="font-mono text-base font-bold text-indigo-300">
                              {fmtNum(fs.target_price_avg, 2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-400">
                              {tx("预测最高价", "Target High")}
                            </div>
                            <div className="font-mono text-base font-semibold text-rose-400">
                              {fmtNum(fs.target_price_high, 2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-400">
                              {tx("较现价隐含空间", "Implied Upside")}
                            </div>
                            <div
                              className={`font-mono text-base font-bold ${
                                (fs.upside_pct ?? 0) >= 0 ? "text-rose-400" : "text-emerald-400"
                              }`}
                            >
                              {fmtSignedPct(fs.upside_pct)}
                            </div>
                          </div>
                        </div>

                        {/* Visual Target Range Bar */}
                        <div className="mt-4">
                          <div className="relative h-2.5 rounded-full bg-slate-800">
                            <div
                              className="absolute top-0 bottom-0 rounded-full bg-gradient-to-r from-emerald-500/70 via-indigo-500/80 to-rose-500/80"
                              style={{
                                left: `${pctPos(fs.target_price_low!)}%`,
                                width: `${Math.max(
                                  4,
                                  pctPos(fs.target_price_high!) - pctPos(fs.target_price_low!)
                                )}%`,
                              }}
                            />
                            {/* Mean marker */}
                            <div
                              title={`${tx("机构均价", "Mean")}: ${fs.target_price_avg}`}
                              className="absolute -top-1 h-4.5 w-1 -translate-x-1/2 rounded bg-indigo-300"
                              style={{ left: `${pctPos(fs.target_price_avg!)}%` }}
                            />
                            {/* Current price marker */}
                            {price !== null && (
                              <div
                                title={`${tx("现价", "Current")}: ${price}`}
                                className="absolute -top-1.5 h-5 w-2.5 -translate-x-1/2 rounded-full border-2 border-white bg-amber-400 shadow"
                                style={{ left: `${pctPos(price)}%` }}
                              />
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                            <span>
                              {tx("区间下沿", "Low")}: {fmtNum(fs.target_price_low, 2)}
                            </span>
                            {price !== null && (
                              <span className="text-amber-300">
                                ● {tx("现价", "Now")}: {price}
                              </span>
                            )}
                            <span>
                              {tx("区间上沿", "High")}: {fmtNum(fs.target_price_high, 2)}
                            </span>
                          </div>
                        </div>

                        {/* Rating distribution pills */}
                        {fs.org_count > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
                              {tx("买入", "Buy")}: {fs.buy_count}
                            </span>
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">
                              {tx("增持", "Add")}: {fs.add_count}
                            </span>
                            <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                              {tx("中性", "Hold")}: {fs.neutral_count}
                            </span>
                            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                              {tx("减持", "Reduce")}: {fs.reduce_count}
                            </span>
                            <span className="rounded bg-emerald-600/20 px-2 py-0.5 text-emerald-300">
                              {tx("卖出", "Sell")}: {fs.sell_count}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Broker Forecast Table */}
                    {profile.broker_forecasts.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                              <th className="py-2 pr-3 font-medium">{tx("研究机构", "Broker")}</th>
                              <th className="py-2 pr-3 font-medium">{tx("评级", "Rating")}</th>
                              <th className="py-2 pr-3 font-medium text-right">
                                {tx("目标价", "Target")}
                              </th>
                              <th className="py-2 pr-3 font-medium text-right">
                                {tx("预测今年EPS", "EPS FY1")}
                              </th>
                              <th className="py-2 pr-3 font-medium text-right">
                                {tx("预测明年EPS", "EPS FY2")}
                              </th>
                              <th className="py-2 pr-3 font-medium">{tx("日期", "Date")}</th>
                              <th className="py-2 font-medium">{tx("研报标题", "Report")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70">
                            {profile.broker_forecasts.map((bf, idx) => (
                              <tr key={`${bf.org_name}-${idx}`} className="hover:bg-slate-800/30">
                                <td className="py-2 pr-3 font-medium text-slate-200 whitespace-nowrap">
                                  {bf.org_name}
                                </td>
                                <td className="py-2 pr-3 whitespace-nowrap">
                                  <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                    {bf.rating || "—"}
                                  </span>
                                </td>
                                <td className="py-2 pr-3 text-right font-mono font-semibold text-amber-300 whitespace-nowrap">
                                  {bf.target_price !== null
                                    ? bf.target_price_low !== null
                                      ? `${bf.target_price_low}~${bf.target_price}`
                                      : bf.target_price.toFixed(2)
                                    : "—"}
                                </td>
                                <td className="py-2 pr-3 text-right font-mono text-slate-300">
                                  {fmtNum(bf.eps_this_year, 2)}
                                </td>
                                <td className="py-2 pr-3 text-right font-mono text-slate-300">
                                  {fmtNum(bf.eps_next_year, 2)}
                                </td>
                                <td className="py-2 pr-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                                  {bf.publish_date || "—"}
                                </td>
                                <td className="py-2 max-w-[260px] truncate">
                                  {bf.url ? (
                                    <button
                                      type="button"
                                      onClick={() => void openExternalUrl(bf.url!)}
                                      className="inline-flex max-w-full items-center gap-1 text-left text-cyan-300 hover:underline"
                                      title={bf.title}
                                    >
                                      <span className="truncate">{bf.title}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </button>
                                  ) : (
                                    <span className="text-slate-300">{bf.title}</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {/* 4. Last 1 Year Quarterly Financials (by Q) */}
                {profile.quarterly_financials.length > 0 && (
                  <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                    <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                      <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />
                      {tx("近一年单季财务数据（按 Q）", "Quarterly Financials (Last 4 Quarters)")}
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[660px] border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                            <th className="py-2 pr-3 font-medium">{tx("季度", "Quarter")}</th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("单季营收(亿)", "Revenue (00M)")}
                            </th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("营收同比", "Rev YoY")}
                            </th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("归母净利(亿)", "Net Profit (00M)")}
                            </th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("净利同比", "Profit YoY")}
                            </th>
                            <th className="py-2 pr-3 text-right font-medium">EPS</th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("毛利率", "Gross %")}
                            </th>
                            <th className="py-2 pr-3 text-right font-medium">
                              {tx("净利率", "Net %")}
                            </th>
                            <th className="py-2 text-right font-medium">ROE</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 font-mono">
                          {profile.quarterly_financials.map((q) => (
                            <tr key={q.report_date} className="hover:bg-slate-800/30">
                              <td className="py-2 pr-3 font-semibold text-slate-100">
                                {q.quarter}
                                <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                                  {q.report_date}
                                </span>
                              </td>
                              <td className="py-2 pr-3 text-right text-slate-200">
                                {fmtNum(q.revenue_yi, 2)}
                              </td>
                              <td
                                className={`py-2 pr-3 text-right ${
                                  q.revenue_yoy === null
                                    ? "text-slate-400"
                                    : q.revenue_yoy >= 0
                                      ? "text-rose-400"
                                      : "text-emerald-400"
                                }`}
                              >
                                {fmtSignedPct(q.revenue_yoy)}
                              </td>
                              <td className="py-2 pr-3 text-right text-slate-200">
                                {fmtNum(q.net_profit_yi, 2)}
                              </td>
                              <td
                                className={`py-2 pr-3 text-right ${
                                  q.net_profit_yoy === null
                                    ? "text-slate-400"
                                    : q.net_profit_yoy >= 0
                                      ? "text-rose-400"
                                      : "text-emerald-400"
                                }`}
                              >
                                {fmtSignedPct(q.net_profit_yoy)}
                              </td>
                              <td className="py-2 pr-3 text-right text-slate-200">
                                {fmtNum(q.eps, 2)}
                              </td>
                              <td className="py-2 pr-3 text-right text-slate-300">
                                {fmtNum(q.gross_margin, 2, "%")}
                              </td>
                              <td className="py-2 pr-3 text-right text-slate-300">
                                {fmtNum(q.net_margin, 2, "%")}
                              </td>
                              <td className="py-2 text-right text-slate-300">
                                {fmtNum(q.roe, 2, "%")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {/* 5. Shareholders & Main Business (2-column on desktop) */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* Shareholders */}
                  {profile.shareholder_history.length > 0 && (
                    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                      <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <Users className="h-3.5 w-3.5 text-emerald-400" />
                        {tx("股东人数变化", "Shareholder Count Trend")}
                      </h3>
                      {profile.shareholders && (
                        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-slate-950/60 p-2.5 text-xs">
                          <div>
                            <div className="text-[10px] text-slate-400">
                              {tx("最新户数", "Latest")} ({profile.shareholders.end_date})
                            </div>
                            <div className="font-mono text-sm font-bold text-slate-100">
                              {fmtHolders(profile.shareholders.holder_count, isEn)}
                            </div>
                          </div>
                          {profile.shareholders.change_pct !== null && (
                            <div>
                              <div className="text-[10px] text-slate-400">
                                {tx("较上期变动", "Change")}
                              </div>
                              <div
                                className={`font-mono text-sm font-semibold ${
                                  profile.shareholders.change_pct <= 0
                                    ? "text-rose-400"
                                    : "text-emerald-400"
                                }`}
                              >
                                {fmtSignedPct(profile.shareholders.change_pct)}
                              </div>
                            </div>
                          )}
                          {profile.shareholders.concentration && (
                            <span className="ml-auto rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                              {tx("筹码", "Chips")}: {profile.shareholders.concentration}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-slate-800 text-slate-400">
                              <th className="py-1.5 pr-2 font-medium">{tx("截止日期", "Date")}</th>
                              <th className="py-1.5 pr-2 text-right font-medium">
                                {tx("股东户数", "Holders")}
                              </th>
                              <th className="py-1.5 pr-2 text-right font-medium">
                                {tx("较上期", "Chg %")}
                              </th>
                              <th className="py-1.5 text-right font-medium">
                                {tx("户均持股", "Avg Shares")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60 font-mono">
                            {profile.shareholder_history.slice(0, 5).map((pt) => (
                              <tr key={pt.end_date}>
                                <td className="py-1.5 pr-2 text-slate-300">{pt.end_date}</td>
                                <td className="py-1.5 pr-2 text-right text-slate-200">
                                  {fmtHolders(pt.holder_count, isEn)}
                                </td>
                                <td
                                  className={`py-1.5 pr-2 text-right ${
                                    pt.change_pct === null
                                      ? "text-slate-400"
                                      : pt.change_pct <= 0
                                        ? "text-rose-400"
                                        : "text-emerald-400"
                                  }`}
                                >
                                  {fmtSignedPct(pt.change_pct)}
                                </td>
                                <td className="py-1.5 text-right text-slate-400">
                                  {pt.avg_shares !== null ? Math.round(pt.avg_shares).toLocaleString() : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Main Business Segments */}
                  {profile.business_segments.length > 0 && (
                    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                      <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <Layers className="h-3.5 w-3.5 text-indigo-400" />
                        {tx("主营业务构成", "Revenue Breakdown")}
                      </h3>
                      <div className="space-y-2.5">
                        {profile.business_segments.map((seg) => (
                          <div key={seg.name} className="space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-200">
                                {seg.name}
                              </span>
                              <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                                {seg.revenue_yi !== null && (
                                  <span className="text-slate-300">
                                    {seg.revenue_yi.toFixed(2)} {tx("亿", "00M")}
                                  </span>
                                )}
                                <span className="font-semibold text-indigo-300">
                                  {fmtNum(seg.revenue_ratio, 1, "%")}
                                </span>
                                {seg.gross_margin !== null && (
                                  <span className="text-slate-400">
                                    {tx("毛利", "GM")} {seg.gross_margin.toFixed(1)}%
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-indigo-500/80"
                                style={{
                                  width: `${Math.max(2, Math.min(100, seg.revenue_ratio ?? 0))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>

                {/* 6. Company Basic Info & Main Business Description */}
                {(profile.company.company_name ||
                  profile.company.main_business ||
                  profile.company.profile ||
                  profile.company.business_scope) && (
                  <section className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                      <Building2 className="h-3.5 w-3.5 text-sky-400" />
                      {tx("公司基本信息与主营业务", "Company Profile & Main Business")}
                    </h3>
                    <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
                      {profile.company.company_name && (
                        <div>
                          <span className="text-slate-400">{tx("公司名称：", "Company: ")}</span>
                          <span className="text-slate-200">{profile.company.company_name}</span>
                        </div>
                      )}
                      {profile.company.industry && (
                        <div>
                          <span className="text-slate-400">{tx("所属行业：", "Industry: ")}</span>
                          <span className="text-slate-200">{profile.company.industry}</span>
                        </div>
                      )}
                      {profile.company.region && (
                        <div>
                          <span className="text-slate-400">{tx("地区：", "Region: ")}</span>
                          <span className="text-slate-200">{profile.company.region}</span>
                        </div>
                      )}
                      {profile.company.listing_date && (
                        <div>
                          <span className="text-slate-400">{tx("上市日期：", "Listed: ")}</span>
                          <span className="font-mono text-slate-200">
                            {profile.company.listing_date}
                          </span>
                        </div>
                      )}
                      {profile.company.chairman && (
                        <div>
                          <span className="text-slate-400">{tx("董事长：", "Chairman: ")}</span>
                          <span className="text-slate-200">{profile.company.chairman}</span>
                        </div>
                      )}
                      {profile.company.website && (
                        <div className="truncate">
                          <span className="text-slate-400">{tx("官网：", "Website: ")}</span>
                          <button
                            type="button"
                            onClick={() => void openExternalUrl(profile.company.website!)}
                            className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                          >
                            <span className="truncate">{profile.company.website}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </button>
                        </div>
                      )}
                    </div>

                    {profile.company.main_business && (
                      <div className="rounded-lg bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-300">
                        <div className="mb-1 font-semibold text-slate-200">
                          {tx("主营业务", "Main Business")}
                        </div>
                        <p>{profile.company.main_business}</p>
                      </div>
                    )}

                    {(profile.company.profile || profile.company.business_scope) && (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => setShowFullIntro((v) => !v)}
                          className="text-[11px] text-indigo-300 hover:underline"
                        >
                          {showFullIntro
                            ? tx("收起公司简介与经营范围", "Hide Full Profile & Scope")
                            : tx("展开公司简介与经营范围", "Show Full Profile & Scope")}
                        </button>
                        {showFullIntro && (
                          <div className="space-y-2 rounded-lg bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-400">
                            {profile.company.profile && (
                              <div>
                                <div className="mb-0.5 font-medium text-slate-300">
                                  {tx("公司简介", "Company Overview")}
                                </div>
                                <p>{profile.company.profile}</p>
                              </div>
                            )}
                            {profile.company.business_scope && (
                              <div>
                                <div className="mb-0.5 font-medium text-slate-300">
                                  {tx("经营范围", "Business Scope")}
                                </div>
                                <p>{profile.company.business_scope}</p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* 7. Latest Related News & Announcements */}
                <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                  <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Newspaper className="h-3.5 w-3.5 text-rose-400" />
                    {tx("最新关联资讯与公告", "Latest Related News & Announcements")} (
                    {profile.related_news.length})
                  </h3>
                  {profile.related_news.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {tx(
                        "暂无匹配的最新个股资讯或公告，可在「催化电报流」同步快讯后查看。",
                        "No recent announcements or matched news yet."
                      )}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/70">
                      {profile.related_news.map((item, idx) => (
                        <div key={`${item.title}-${idx}`} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {item.url ? (
                                <button
                                  type="button"
                                  onClick={() => void openExternalUrl(item.url!)}
                                  className="inline-flex items-start gap-1 text-left text-xs font-medium text-slate-100 hover:text-cyan-300 hover:underline"
                                >
                                  <span>{item.title}</span>
                                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-cyan-400" />
                                </button>
                              ) : (
                                <div className="text-xs font-medium text-slate-100">
                                  {item.title}
                                </div>
                              )}
                              {item.summary && (
                                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                                  {item.summary}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                              {item.category && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                                  {item.category}
                                </span>
                              )}
                              {item.sentiment && (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    item.sentiment === "bullish"
                                      ? "bg-rose-500/20 text-rose-300"
                                      : item.sentiment === "bearish"
                                        ? "bg-emerald-500/20 text-emerald-300"
                                        : "bg-slate-800 text-slate-400"
                                  }`}
                                >
                                  {item.sentiment === "bullish"
                                    ? tx("利好", "Bullish")
                                    : item.sentiment === "bearish"
                                      ? tx("利空", "Bearish")
                                      : tx("中性", "Neutral")}
                                </span>
                              )}
                              {item.published_at && (
                                <span className="font-mono text-slate-500">
                                  {item.published_at}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
