import { useEffect, useState } from "react";
import {
  BookOpen,
  Bot,
  Check,
  ExternalLink,
  Loader2,
  Package,
  Pencil,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AiAssistHint } from "@/components/AiAssistHint";
import { api, openExternalUrl, safeHttpUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ModuleId, SoftwareCategory, SoftwareItem } from "@/lib/types";

interface Props {
  refreshSignal: number;
  onNavigate: (module: ModuleId, extra?: { docId?: string }) => void;
}

const CATEGORIES: { id: SoftwareCategory | "all"; zh: string; en: string }[] = [
  { id: "all", zh: "全部", en: "All" },
  { id: "dev", zh: "开发工具", en: "Dev Tools" },
  { id: "ai", zh: "AI 工具", en: "AI Tools" },
  { id: "productivity", zh: "效率工具", en: "Productivity" },
  { id: "finance", zh: "投研工具", en: "Finance" },
  { id: "ops", zh: "运维网络", en: "Ops & Network" },
];

const STATUS_LABELS: Record<SoftwareItem["status"], { zh: string; en: string }> = {
  active: { zh: "在用 (Active)", en: "Active" },
  backup: { zh: "备用 (Backup)", en: "Backup" },
  deprecated: { zh: "已弃用 (Deprecated)", en: "Deprecated" },
};

const BILLING_LABELS: Record<SoftwareItem["billing_cycle"], { zh: string; en: string }> = {
  free: { zh: "免费 (Free)", en: "Free" },
  monthly: { zh: "按月订阅", en: "Monthly" },
  yearly: { zh: "按年订阅", en: "Yearly" },
  one_time: { zh: "买断制", en: "One-time" },
};

export function SoftwareView({ refreshSignal, onNavigate }: Props) {
  const { tx } = useI18n();
  const [category, setCategory] = useState<SoftwareCategory | "all">("all");
  const [items, setItems] = useState<SoftwareItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [generatingNoteId, setGeneratingNoteId] = useState<string | null>(null);

  // Create form
  const [name, setName] = useState("");
  const [cat, setCat] = useState<SoftwareCategory>("dev");
  const [officialUrl, setOfficialUrl] = useState("");
  const [accountId, setAccountId] = useState("");
  const [vaultUri, setVaultUri] = useState("");
  const [billing, setBilling] = useState<SoftwareItem["billing_cycle"]>("free");
  const [price, setPrice] = useState("0");
  const [currency, setCurrency] = useState("CNY");
  const [renewalAt, setRenewalAt] = useState("");

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eName, setEName] = useState("");
  const [eCat, setECat] = useState<SoftwareCategory>("dev");
  const [eStatus, setEStatus] = useState<SoftwareItem["status"]>("active");
  const [eUrl, setEUrl] = useState("");
  const [eAccount, setEAccount] = useState("");
  const [eVault, setEVault] = useState("");
  const [eBilling, setEBilling] = useState<SoftwareItem["billing_cycle"]>("free");
  const [ePrice, setEPrice] = useState("0");
  const [eCurrency, setECurrency] = useState("CNY");
  const [eRenewal, setERenewal] = useState("");

  const load = async () => {
    try {
      setItems(await api.listSoftware(category));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, [category, refreshSignal]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      setNotice(null);
      await api.createSoftware({
        name: name.trim(),
        category: cat,
        official_url: officialUrl.trim() || undefined,
        account_identifier: accountId.trim() || undefined,
        vault_uri: vaultUri.trim() || undefined,
        billing_cycle: billing,
        price_amount: Number(price) || 0,
        price_currency: currency,
        next_renewal_at: renewalAt || null,
      });
      setName("");
      setOfficialUrl("");
      setAccountId("");
      setVaultUri("");
      setPrice("0");
      setRenewalAt("");
      setNotice(
        renewalAt
          ? tx("软件已录入，已自动创建续费前 7 天强提醒。", "Software added with 7-day renewal alert.")
          : tx("软件已录入。", "Software added.")
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startEdit = (sw: SoftwareItem) => {
    setEditingId(sw.id);
    setEName(sw.name);
    setECat(sw.category);
    setEStatus(sw.status);
    setEUrl(sw.official_url || "");
    setEAccount(sw.account_identifier || "");
    setEVault(sw.vault_uri || "");
    setEBilling(sw.billing_cycle);
    setEPrice(String(sw.price_amount));
    setECurrency(sw.price_currency);
    setERenewal(sw.next_renewal_at ? sw.next_renewal_at.slice(0, 10) : "");
  };

  const saveEdit = async (id: string) => {
    if (!eName.trim()) return;
    try {
      setNotice(null);
      await api.updateSoftware(id, {
        name: eName.trim(),
        category: eCat,
        status: eStatus,
        official_url: eUrl.trim() || null,
        account_identifier: eAccount.trim() || null,
        vault_uri: eVault.trim() || null,
        billing_cycle: eBilling,
        price_amount: Number(ePrice) || 0,
        price_currency: eCurrency,
        next_renewal_at: eRenewal || null,
      });
      setEditingId(null);
      setNotice(tx("软件档案已更新。", "Software updated."));
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Package className="h-5 w-5 text-cyan-400" />
            {tx("常用软件资产库（脱敏账号 · 安装指南 · 续费提醒）", "Software Catalog (Accounts · Install Guides · Renewals)")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "严禁明文密码（内置正则拦截器）；支持在线编辑、自动 7 天续费提醒与派发 Agent 安装",
              "Zero plaintext passwords (regex guard); inline edit, 7-day renewal alerts & Agent install dispatch"
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`rounded-md px-2.5 py-1 transition ${
                category === c.id ? "bg-indigo-600 text-white" : "text-slate-400"
              }`}
            >
              {tx(c.zh, c.en)}
            </button>
          ))}
        </div>
      </div>

      <AiAssistHint scene="software" onConfigure={() => onNavigate("llm")} />

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* Edit Software Panel */}
      {editingId && (
        <div className="space-y-2.5 rounded-xl border border-indigo-500/50 bg-slate-900 p-4 text-xs">
          <div className="font-semibold text-indigo-200">
            {tx("编辑软件资产", "Edit Software Asset")}
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
            <input
              value={eName}
              onChange={(e) => setEName(e.target.value)}
              placeholder={tx("软件名称 *", "Software name *")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
            />
            <select
              value={eCat}
              onChange={(e) => setECat(e.target.value as SoftwareCategory)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
            >
              {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                <option key={c.id} value={c.id}>
                  {tx(c.zh, c.en)}
                </option>
              ))}
            </select>
            <select
              value={eStatus}
              onChange={(e) => setEStatus(e.target.value as SoftwareItem["status"])}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
            >
              {(Object.keys(STATUS_LABELS) as SoftwareItem["status"][]).map((st) => (
                <option key={st} value={st}>
                  {tx(STATUS_LABELS[st].zh, STATUS_LABELS[st].en)}
                </option>
              ))}
            </select>
            <input
              value={eAccount}
              onChange={(e) => setEAccount(e.target.value)}
              placeholder={tx("脱敏账号标识", "Masked account ID")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-5"
            />
            <input
              value={eVault}
              onChange={(e) => setEVault(e.target.value)}
              placeholder={tx("密码库 URI", "Password vault URI")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-4"
            />
            <input
              value={eUrl}
              onChange={(e) => setEUrl(e.target.value)}
              placeholder={tx("官网 URL", "Official URL")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
            />
            <select
              value={eBilling}
              onChange={(e) => setEBilling(e.target.value as SoftwareItem["billing_cycle"])}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
            >
              {(Object.keys(BILLING_LABELS) as SoftwareItem["billing_cycle"][]).map((b) => (
                <option key={b} value={b}>
                  {tx(BILLING_LABELS[b].zh, BILLING_LABELS[b].en)}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              value={ePrice}
              onChange={(e) => setEPrice(e.target.value)}
              placeholder={tx("价格", "Price")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none md:col-span-1"
            />
            <select
              value={eCurrency}
              onChange={(e) => setECurrency(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-1.5 py-1.5 text-slate-200 md:col-span-1"
            >
              <option value="CNY">CNY</option>
              <option value="USD">USD</option>
              <option value="HKD">HKD</option>
            </select>
            <input
              type="date"
              value={eRenewal}
              onChange={(e) => setERenewal(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200 md:col-span-3"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1 text-slate-300"
            >
              <X className="h-3.5 w-3.5" /> {tx("取消", "Cancel")}
            </button>
            <button
              type="button"
              onClick={() => void saveEdit(editingId)}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3.5 py-1 text-white"
            >
              <Check className="h-3.5 w-3.5" /> {tx("保存修改", "Save Changes")}
            </button>
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tx("软件名称（如 Tailscale / Cursor）*", "Software name (e.g. Tailscale / Cursor) *")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
        />
        <select
          value={cat}
          onChange={(e) => setCat(e.target.value as SoftwareCategory)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
        >
          {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
            <option key={c.id} value={c.id}>
              {tx(c.zh, c.en)}
            </option>
          ))}
        </select>
        <input
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          placeholder={tx("脱敏账号标识（如 h***@gmail.com）", "Masked account (e.g. h***@gmail.com)")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
        />
        <input
          value={vaultUri}
          onChange={(e) => setVaultUri(e.target.value)}
          placeholder={tx("密码库 URI（如 bitwarden://item/xxx）", "Vault URI (e.g. bitwarden://item/xxx)")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
        />
        <input
          value={officialUrl}
          onChange={(e) => setOfficialUrl(e.target.value)}
          placeholder={tx("官网 URL（可选）", "Official URL (optional)")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
        />
        <select
          value={billing}
          onChange={(e) => setBilling(e.target.value as SoftwareItem["billing_cycle"])}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
        >
          {(Object.keys(BILLING_LABELS) as SoftwareItem["billing_cycle"][]).map((b) => (
            <option key={b} value={b}>
              {tx(BILLING_LABELS[b].zh, BILLING_LABELS[b].en)}
            </option>
          ))}
        </select>
        <input
          type="number"
          step="0.01"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder={tx("价格", "Price")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
        />
        <select
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-1"
        >
          <option value="CNY">CNY</option>
          <option value="USD">USD</option>
          <option value="HKD">HKD</option>
        </select>
        <input
          type="date"
          value={renewalAt}
          onChange={(e) => setRenewalAt(e.target.value)}
          title={tx("下次续费日（自动提前7天提醒）", "Next renewal date (7-day auto alert)")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-2"
        >
          <Plus className="h-3.5 w-3.5" /> {tx("收录软件", "Add Software")}
        </button>
      </form>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {items.map((sw) => {
          const catMeta = CATEGORIES.find((c) => c.id === sw.category);
          return (
            <div
              key={sw.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">{sw.name}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300">
                        {catMeta ? tx(catMeta.zh, catMeta.en) : sw.category}
                      </span>
                      {sw.status !== "active" && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {tx(STATUS_LABELS[sw.status].zh, STATUS_LABELS[sw.status].en)}
                        </span>
                      )}
                    </div>
                    {safeHttpUrl(sw.official_url) && (
                      <a
                        href={safeHttpUrl(sw.official_url)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalUrl(safeHttpUrl(sw.official_url)!);
                        }}
                        className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-indigo-300"
                      >
                        <ExternalLink className="h-3 w-3" /> {sw.official_url}
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      title={tx("编辑软件", "Edit Software")}
                      onClick={() => startEdit(sw)}
                      className="text-slate-400 hover:text-indigo-300"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={tx("删除软件", "Delete Software")}
                      onClick={async () => {
                        await api.deleteSoftware(sw.id);
                        await load();
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded-lg bg-slate-950/70 p-2.5 text-[11px] text-slate-400">
                  <div className="flex items-center gap-1 text-slate-300">
                    <Shield className="h-3 w-3 text-emerald-400" />
                    {tx("账号：", "Account: ")}
                    {sw.account_identifier || tx("未登记", "Not set")}
                  </div>
                  {sw.vault_uri && (
                    <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                      Vault: {sw.vault_uri}
                    </div>
                  )}
                  <div className="mt-1 flex items-center justify-between text-slate-300">
                    <span>
                      {tx("订阅：", "Billing: ")}
                      {tx(BILLING_LABELS[sw.billing_cycle].zh, BILLING_LABELS[sw.billing_cycle].en)}{" "}
                      · {sw.price_amount} {sw.price_currency}
                    </span>
                    {sw.next_renewal_at && (
                      <span className="text-amber-300">
                        {tx("续费", "Renews")} {sw.next_renewal_at.slice(0, 10)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2.5">
                <button
                  type="button"
                  disabled={generatingNoteId === sw.id}
                  onClick={async () => {
                    if (sw.obsidian_note_id) {
                      onNavigate("obsidian", { docId: sw.obsidian_note_id });
                      return;
                    }
                    setGeneratingNoteId(sw.id);
                    setNotice(
                      tx(
                        `正在优先调用 AI 为「${sw.name}」撰写安装与使用指南...`,
                        `Drafting AI installation guide for "${sw.name}"...`
                      )
                    );
                    try {
                      const res = await api.createSoftwareNote(sw.id);
                      setNotice(
                        res.generated_by_llm
                          ? tx(
                              `已由 AI${res.model_used ? ` (${res.model_used})` : ""} 生成安装文档：${res.rel_path}`,
                              `AI-authored install guide created${res.model_used ? ` (${res.model_used})` : ""}: ${res.rel_path}`
                            )
                          : tx(
                              `已按本地模板生成安装文档：${res.rel_path}`,
                              `Install guide created from local template: ${res.rel_path}`
                            )
                      );
                      await load();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : String(err));
                    } finally {
                      setGeneratingNoteId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-cyan-600/20 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-cyan-600/30 disabled:opacity-60"
                >
                  {generatingNoteId === sw.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : sw.obsidian_note_id ? (
                    <BookOpen className="h-3 w-3" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {generatingNoteId === sw.id
                    ? tx("AI 撰写中...", "Drafting...")
                    : sw.obsidian_note_id
                      ? tx("查看安装指南", "View Install Guide")
                      : tx("AI 建安装文档", "AI Install Guide")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.dispatchSoftwareInstall(sw.id);
                    setNotice(
                      tx(
                        `已派发安装任务到 Agent 指挥台（待审批）：${res.title}`,
                        `Install task dispatched to Agent Hub (awaiting approval): ${res.title}`
                      )
                    );
                    onNavigate("agents");
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo-600/20 px-2.5 py-1 text-[11px] text-indigo-300 hover:bg-indigo-600/30"
                >
                  <Bot className="h-3 w-3" />
                  {tx("派发 Agent 安装", "Dispatch Agent Install")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {items.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
          {tx("当前分类暂无收录软件", "No software in this category yet")}
        </div>
      )}
    </div>
  );
}
