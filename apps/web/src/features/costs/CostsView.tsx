import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Plus, Trash2, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { CostCategory, CostItem, CostSummary } from "@/lib/types";

interface Props {
  refreshSignal: number;
}

type DisplayCurrency = "CNY" | "USD" | "HKD";

const CURRENCY_STORAGE_KEY = "hyperman_costs_display_currency";

const CURRENCY_META: Record<
  DisplayCurrency,
  { symbol: string; labelZh: string; labelEn: string; toCny: number }
> = {
  CNY: { symbol: "¥", labelZh: "CNY 人民币", labelEn: "CNY ¥", toCny: 1.0 },
  USD: { symbol: "$", labelZh: "USD 美元", labelEn: "USD $", toCny: 7.25 },
  HKD: { symbol: "HK$", labelZh: "HKD 港币", labelEn: "HKD HK$", toCny: 0.93 },
};

const ALL_FX_TO_CNY: Record<string, number> = {
  CNY: 1.0,
  RMB: 1.0,
  USD: 7.25,
  HKD: 0.93,
  EUR: 7.85,
};

function convertAmount(amount: number, from: string, to: DisplayCurrency): number {
  const src = (from || "CNY").toUpperCase();
  if (src === to) return amount;
  const cny = amount * (ALL_FX_TO_CNY[src] ?? 1.0);
  return cny / CURRENCY_META[to].toCny;
}

function currencySymbol(code: string): string {
  const up = (code || "CNY").toUpperCase();
  if (up === "USD") return "$";
  if (up === "HKD") return "HK$";
  if (up === "EUR") return "€";
  return "¥";
}

function loadInitialDisplayCurrency(): DisplayCurrency {
  try {
    const saved = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (saved === "CNY" || saved === "USD" || saved === "HKD") return saved;
  } catch {
    // ignore
  }
  return "CNY";
}

export function CostsView({ refreshSignal }: Props) {
  const { tx } = useI18n();
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(
    loadInitialDisplayCurrency
  );
  const [summary, setSummary] = useState<CostSummary | null>(null);
  const [entries, setEntries] = useState<CostItem[]>([]);
  const [category, setCategory] = useState<CostCategory>("ai_api");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<DisplayCurrency>(loadInitialDisplayCurrency);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const catLabels: Record<CostCategory, string> = {
    software_sub: tx("软件订阅", "Software Sub"),
    ai_api: tx("AI API 消耗", "AI API"),
    business_expense: tx("商业项目支出", "Biz Expense"),
    business_revenue: tx("商业项目营收", "Biz Revenue"),
  };

  const load = useCallback(async () => {
    try {
      setError(null);
      const [sum, list] = await Promise.all([
        api.getCostSummary(displayCurrency),
        api.listCosts(),
      ]);
      setSummary(sum);
      setEntries(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [displayCurrency]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleSwitchDisplayCurrency = (next: DisplayCurrency) => {
    setDisplayCurrency(next);
    setCurrency(next);
    try {
      window.localStorage.setItem(CURRENCY_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const sym = CURRENCY_META[displayCurrency].symbol;

  const formatMoney = (val: number | undefined | null) => {
    const n = Number(val ?? 0);
    const sign = n < 0 ? "-" : "";
    return `${sign}${sym}${Math.abs(n).toFixed(2)}`;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!title.trim() || !num || num <= 0) return;
    try {
      await api.createCost({
        category,
        title: title.trim(),
        amount: num,
        direction: category === "business_revenue" ? "in" : "out",
        currency,
        note: note.trim() || undefined,
      });
      setTitle("");
      setAmount("");
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Wallet className="h-5 w-5 text-emerald-400" />
            {tx(
              `轻量成本与订阅账本（${displayCurrency} 统一折算）`,
              `Cost & Subscription Ledger (${displayCurrency} Normalized)`
            )}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "自动汇总常用软件订阅费、AI API 消耗与商业项目收支 ROI，支持 CNY / USD / HKD 实时切换计价",
              "Tracks software subscriptions, AI API spend & business ROI in CNY / USD / HKD"
            )}
          </p>
        </div>

        {/* Display Currency Switcher (CNY / USD / HKD) */}
        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-1 text-xs">
          {(["CNY", "USD", "HKD"] as DisplayCurrency[]).map((cur) => (
            <button
              key={cur}
              type="button"
              onClick={() => handleSwitchDisplayCurrency(cur)}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                displayCurrency === cur
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-200"
              }`}
            >
              {CURRENCY_META[cur].symbol} {cur}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-400">
            {tx("月度固定软件订阅", "Monthly Subscriptions")}
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-amber-300">
            {formatMoney(summary?.monthly_recurring_software)}
          </div>
        </div>
        <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-400">
            {tx("年度折算软件支出", "Annualized Software")}
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
            {formatMoney(summary?.annualized_software)}
          </div>
        </div>
        <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-400">
            {tx("账本累计支出", "Total Outflow")}
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-rose-300">
            {formatMoney(summary?.total_out)}
          </div>
        </div>
        <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-400">
            {tx("账本累计营收", "Total Revenue")}
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-300">
            {formatMoney(summary?.total_in)}
          </div>
        </div>
        <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="text-[11px] text-slate-400">{tx("净结余 (ROI)", "Net Balance (ROI)")}</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              (summary?.net_balance ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"
            }`}
          >
            {formatMoney(summary?.net_balance)}
          </div>
        </div>
      </div>

      {/* Upcoming Renewals */}
      {summary && summary.upcoming_renewals.length > 0 && (
        <section className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-amber-200">
            <CalendarClock className="h-4 w-4" />
            {tx(
              `未来 30 天即将续费（${summary.upcoming_renewals.length} 项）`,
              `Renewing within 30 days (${summary.upcoming_renewals.length})`
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {summary.upcoming_renewals.map((r) => (
              <div
                key={r.id}
                className="rounded-lg bg-slate-950/80 px-3 py-1.5 text-slate-200"
              >
                <span className="font-medium">{r.name}</span> · {currencySymbol(r.price_currency)}
                {r.price_amount} {r.price_currency}
                <span className="ml-2 text-amber-300">
                  ({r.next_renewal_at} · {tx(`剩 ${r.days_left} 天`, `${r.days_left}d left`)})
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Entry Form */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
      >
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as CostCategory)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 md:col-span-2"
        >
          <option value="software_sub">{tx("软件订阅", "Software Sub")}</option>
          <option value="ai_api">{tx("AI API 消耗", "AI API")}</option>
          <option value="business_expense">{tx("商业支出", "Biz Expense")}</option>
          <option value="business_revenue">{tx("商业营收", "Biz Revenue")}</option>
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={tx("款项说明（如：OpenAI API 充值）*", "Description (e.g. OpenAI API) *")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
        />
        <input
          type="number"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={tx("金额 *", "Amount *")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
        />
        <select
          value={currency}
          onChange={(e) => setCurrency(e.target.value as DisplayCurrency)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-1"
        >
          <option value="CNY">CNY (¥)</option>
          <option value="USD">USD ($)</option>
          <option value="HKD">HKD (HK$)</option>
        </select>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tx("备注（可选）", "Note (optional)")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
        />
        <button
          type="submit"
          disabled={!title.trim() || !amount}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-1"
        >
          <Plus className="h-3.5 w-3.5" /> {tx("记账", "Add")}
        </button>
      </form>

      {/* Ledger Table */}
      <div className="space-y-2">
        {entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
            {tx("暂无收支流水", "No ledger entries yet")}
          </div>
        ) : (
          entries.map((item) => {
            const itemCur = (item.currency || "CNY").toUpperCase();
            const converted =
              itemCur !== displayCurrency
                ? convertAmount(item.amount, itemCur, displayCurrency)
                : null;
            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                    {catLabels[item.category]}
                  </span>
                  <span className="font-medium text-slate-100">{item.title}</span>
                  {item.note && <span className="text-slate-500">· {item.note}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-slate-500">{item.occurred_at.slice(0, 10)}</span>
                  <div className="text-right font-mono">
                    <span
                      className={`font-semibold ${
                        item.direction === "in" ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {item.direction === "in" ? "+" : "-"}
                      {currencySymbol(itemCur)}
                      {item.amount.toFixed(2)} {itemCur}
                    </span>
                    {converted !== null && (
                      <span className="ml-1.5 text-[10px] text-slate-500">
                        (≈ {sym}
                        {converted.toFixed(2)})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteCost(item.id);
                      await load();
                    }}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
