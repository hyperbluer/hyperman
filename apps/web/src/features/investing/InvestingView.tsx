import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Flame,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { AiAssistHint } from "@/components/AiAssistHint";
import { AssetProfileModal } from "@/features/investing/AssetProfileModal";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  InvestAsset,
  InvestEvent,
  InvestMarket,
  InvestPlan,
  InvestSearchItem,
  ModuleId,
  QuoteItem,
} from "@/lib/types";

interface Props {
  refreshSignal: number;
  onNavigate: (module: ModuleId, extra?: { docId?: string }) => void;
  onSelectInspect?: (summary: { title: string; body: string }) => void;
}

const MARKET_META: Record<
  InvestMarket,
  {
    zh: string;
    en: string;
    symbolHintZh: string;
    symbolHintEn: string;
    nameHintZh: string;
    nameHintEn: string;
  }
> = {
  CN_A: {
    zh: "A股",
    en: "CN A-Share",
    symbolHintZh: "代码如 600519 / 000001",
    symbolHintEn: "Ticker e.g. 600519 / 000001",
    nameHintZh: "名称如 贵州茅台",
    nameHintEn: "Name e.g. Kweichow Moutai",
  },
  ETF: {
    zh: "ETF",
    en: "ETF",
    symbolHintZh: "代码如 510300 / 159915 / QQQ",
    symbolHintEn: "Ticker e.g. 510300 / QQQ / SPY",
    nameHintZh: "名称如 沪深300ETF",
    nameHintEn: "Name e.g. CSI 300 ETF",
  },
  FUND: {
    zh: "基金",
    en: "Mutual Fund",
    symbolHintZh: "6位基金代码如 110011 / 005827",
    symbolHintEn: "6-digit code e.g. 110011",
    nameHintZh: "名称如 易方达优质精选",
    nameHintEn: "Name e.g. E-Fund Select",
  },
  GOLD: {
    zh: "黄金",
    en: "Gold",
    symbolHintZh: "XAU(伦敦金) / AU0(沪金) / GC / 518880",
    symbolHintEn: "XAU / AU0 / GC / GLD",
    nameHintZh: "名称如 伦敦金现货 / 沪金主力",
    nameHintEn: "Name e.g. Spot Gold XAU",
  },
  FUTURES: {
    zh: "期货",
    en: "Futures",
    symbolHintZh: "国内如 IF0 / AU0 / AG0；外盘如 CL / GC",
    symbolHintEn: "CN: IF0 / AU0; Global: CL / GC / ES",
    nameHintZh: "名称如 沪深300股指 / 原油期货",
    nameHintEn: "Name e.g. Crude Oil / CSI300 Futures",
  },
  CRYPTO: {
    zh: "比特币/加密",
    en: "Crypto",
    symbolHintZh: "代码如 BTC / ETH / SOL",
    symbolHintEn: "Ticker e.g. BTC / ETH / SOL",
    nameHintZh: "名称如 比特币 / 以太坊",
    nameHintEn: "Name e.g. Bitcoin / Ethereum",
  },
  HK: {
    zh: "港股",
    en: "HK Equity",
    symbolHintZh: "代码如 00700 / 09988",
    symbolHintEn: "Ticker e.g. 00700 / 09988",
    nameHintZh: "名称如 腾讯控股",
    nameHintEn: "Name e.g. Tencent",
  },
  US: {
    zh: "美股",
    en: "US Equity",
    symbolHintZh: "代码如 NVDA / AAPL / TSLA",
    symbolHintEn: "Ticker e.g. NVDA / AAPL",
    nameHintZh: "名称如 英伟达 / 苹果",
    nameHintEn: "Name e.g. NVIDIA / Apple",
  },
  INDEX: {
    zh: "指数",
    en: "Index",
    symbolHintZh: "代码如 000001 / 399006 / HSI / NDX",
    symbolHintEn: "Ticker e.g. 000001 / HSI / NDX",
    nameHintZh: "名称如 上证指数 / 纳斯达克",
    nameHintEn: "Name e.g. SSE Composite / Nasdaq",
  },
  SECTOR: {
    zh: "赛道",
    en: "Sector",
    symbolHintZh: "自定义赛道代码如 AI_COMPUTE",
    symbolHintEn: "Custom code e.g. AI_COMPUTE",
    nameHintZh: "名称如 AI算力 / 高股息",
    nameHintEn: "Name e.g. AI Compute",
  },
};

const QUICK_ADD_PRESETS: Array<{
  market: InvestMarket;
  symbol: string;
  nameZh: string;
  nameEn: string;
  group_type: InvestAsset["group_type"];
  tags: string[];
}> = [
  {
    market: "ETF",
    symbol: "510300",
    nameZh: "沪深300ETF",
    nameEn: "CSI 300 ETF",
    group_type: "watchlist",
    tags: ["ETF", "宽基"],
  },
  {
    market: "FUND",
    symbol: "110011",
    nameZh: "易方达优质精选",
    nameEn: "E-Fund Quality Select",
    group_type: "watchlist",
    tags: ["公募基金", "消费"],
  },
  {
    market: "GOLD",
    symbol: "XAU",
    nameZh: "伦敦金现货",
    nameEn: "Spot Gold (XAU)",
    group_type: "watchlist",
    tags: ["黄金", "避险"],
  },
  {
    market: "FUTURES",
    symbol: "AU0",
    nameZh: "沪金主力连续",
    nameEn: "SHFE Gold Futures",
    group_type: "watchlist",
    tags: ["期货", "黄金"],
  },
  {
    market: "CRYPTO",
    symbol: "BTC",
    nameZh: "比特币",
    nameEn: "Bitcoin",
    group_type: "watchlist",
    tags: ["比特币", "加密资产"],
  },
];

const GROUP_LABELS: Record<InvestAsset["group_type"], { zh: string; en: string }> = {
  holding: { zh: "核心持仓", en: "Core Holdings" },
  watchlist: { zh: "观察池", en: "Watchlist" },
  sector_track: { zh: "赛道指数", en: "Sector & Index" },
};

const SOURCE_LABELS: Record<string, { zh: string; en: string }> = {
  cls_telegraph: { zh: "财联社", en: "CLS" },
  eastmoney: { zh: "东方财富", en: "Eastmoney" },
  ths_telegraph: { zh: "同花顺", en: "10jqka" },
  manual: { zh: "手动录入", en: "Manual" },
  clipping: { zh: "剪藏", en: "Clipping" },
};

const DIRECTION_LABELS: Record<InvestPlan["direction"], { zh: string; en: string }> = {
  buy: { zh: "买入 (Buy)", en: "Buy" },
  add: { zh: "加仓 (Add)", en: "Add" },
  reduce: { zh: "减仓 (Reduce)", en: "Reduce" },
  sell: { zh: "卖出 (Sell)", en: "Sell" },
  observe: { zh: "观察 (Observe)", en: "Observe" },
};

const PLAN_STATUS_LABELS: Record<InvestPlan["status"], { zh: string; en: string }> = {
  planned: { zh: "计划中", en: "Planned" },
  executed: { zh: "已执行", en: "Executed" },
  reviewed: { zh: "已复盘", en: "Reviewed" },
  cancelled: { zh: "已取消", en: "Cancelled" },
};

export function InvestingView({ refreshSignal, onNavigate, onSelectInspect }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<"assets" | "events" | "plans">("assets");
  const [assets, setAssets] = useState<InvestAsset[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteItem>>({});
  const [events, setEvents] = useState<InvestEvent[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [eventsPage, setEventsPage] = useState(1);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventSearchInput, setEventSearchInput] = useState("");
  const [eventSearchQuery, setEventSearchQuery] = useState("");
  const EVENTS_PAGE_SIZE = 20;
  const eventsTopRef = useRef<HTMLDivElement | null>(null);
  const [plans, setPlans] = useState<InvestPlan[]>([]);
  const [onlyHighRel, setOnlyHighRel] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [marketFilter, setMarketFilter] = useState<InvestMarket | "all">("all");
  const [profileAsset, setProfileAsset] = useState<InvestAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Asset create form
  const [market, setMarket] = useState<InvestAsset["market"]>("CN_A");
  const [symbol, setSymbol] = useState("");
  const [name, setName] = useState("");
  const [groupType, setGroupType] = useState<InvestAsset["group_type"]>("holding");
  const [sectorTags, setSectorTags] = useState("");
  const [coreThesis, setCoreThesis] = useState("");
  const [suggestingThesis, setSuggestingThesis] = useState(false);
  const [suggestingEditThesis, setSuggestingEditThesis] = useState(false);

  // Fuzzy symbol/name autocomplete state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<InvestSearchItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Asset edit state
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [eAssetName, setEAssetName] = useState("");
  const [eAssetGroup, setEAssetGroup] = useState<InvestAsset["group_type"]>("holding");
  const [eAssetTags, setEAssetTags] = useState("");
  const [eAssetThesis, setEAssetThesis] = useState("");

  // Event manual form
  const [evtTitle, setEvtTitle] = useState("");
  const [evtContent, setEvtContent] = useState("");

  // Plan create form
  const [planAssetId, setPlanAssetId] = useState("");
  const [planDir, setPlanDir] = useState<InvestPlan["direction"]>("buy");
  const [planLogic, setPlanLogic] = useState("");
  const [planCatalyst, setPlanCatalyst] = useState("");
  const [planStop, setPlanStop] = useState("");
  const [planTarget, setPlanTarget] = useState("");
  const [planDue, setPlanDue] = useState("");

  // Plan edit state
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [ePlanDir, setEPlanDir] = useState<InvestPlan["direction"]>("buy");
  const [ePlanLogic, setEPlanLogic] = useState("");
  const [ePlanCatalyst, setEPlanCatalyst] = useState("");
  const [ePlanStop, setEPlanStop] = useState("");
  const [ePlanTarget, setEPlanTarget] = useState("");
  const [ePlanDue, setEPlanDue] = useState("");
  const [ePlanNote, setEPlanNote] = useState("");
  const [ePlanStatus, setEPlanStatus] = useState<InvestPlan["status"]>("planned");

  const loadEventsPage = useCallback(
    async (page = eventsPage, q = eventSearchQuery) => {
      setEventsLoading(true);
      try {
        const res = await api.listInvestEventsPaged({
          min_score: onlyHighRel ? 75 : 0,
          source: sourceFilter,
          q,
          page,
          page_size: EVENTS_PAGE_SIZE,
        });
        setEvents(res.items);
        setEventsTotal(res.total);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setEventsLoading(false);
      }
    },
    [eventsPage, eventSearchQuery, onlyHighRel, sourceFilter]
  );

  const loadAll = async () => {
    try {
      const [a, p] = await Promise.all([api.listInvestAssets(), api.listInvestPlans()]);
      setAssets(a);
      setPlans(p);
      if (!planAssetId && a.length > 0) {
        setPlanAssetId(a[0].id);
      }
      await loadEventsPage(eventsPage, eventSearchQuery);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = eventSearchInput.trim();
      if (trimmed !== eventSearchQuery) {
        setEventsPage(1);
        setEventSearchQuery(trimmed);
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [eventSearchInput, eventSearchQuery]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  useEffect(() => {
    void loadEventsPage(eventsPage, eventSearchQuery);
  }, [loadEventsPage, eventsPage, eventSearchQuery]);

  useEffect(() => {
    if (assets.length === 0) return;
    let cancelled = false;
    api
      .getLiveQuotes(false)
      .then((list) => {
        if (cancelled) return;
        const map: Record<string, QuoteItem> = {};
        for (const q of list) map[q.asset_id] = q;
        setQuotes(map);
      })
      .catch(() => {
        // Silent auto-quote refresh failure; user can retry via button
      });
    return () => {
      cancelled = true;
    };
  }, [assets.length]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchInvestSymbols(q)
        .then((list) => {
          if (!cancelled) setSearchResults(list);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const handleGenerateThesis = async (override?: {
    market: InvestMarket;
    symbol: string;
    name: string;
    tagsText?: string;
    target?: "create" | "edit";
  }) => {
    const targetMode = override?.target ?? "create";
    const mkt = override?.market ?? market;
    const sym = (override?.symbol ?? symbol).trim();
    const nm = (override?.name ?? name).trim();
    if (!sym && !nm) return;

    const tagsRaw = (override?.tagsText ?? (targetMode === "edit" ? eAssetTags : sectorTags))
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (targetMode === "edit") {
      setSuggestingEditThesis(true);
    } else {
      setSuggestingThesis(true);
    }
    try {
      const res = await api.suggestInvestThesis({
        market: mkt,
        symbol: sym || nm,
        name: nm || sym,
        sector_tags: tagsRaw,
      });
      if (targetMode === "edit") {
        setEAssetThesis(res.core_thesis);
        if (!eAssetTags.trim() && res.suggested_tags.length > 0) {
          setEAssetTags(res.suggested_tags.join(", "));
        }
      } else {
        setCoreThesis(res.core_thesis);
        if (!sectorTags.trim() && res.suggested_tags.length > 0) {
          setSectorTags(res.suggested_tags.join(", "));
        }
      }
      setNotice(
        res.generated_by_llm
          ? tx(
              `AI${res.model_used ? ` (${res.model_used})` : ""} 已生成「${nm || sym}」核心投资逻辑，可按需微调。`,
              `AI${res.model_used ? ` (${res.model_used})` : ""} drafted core thesis for ${nm || sym}.`
            )
          : tx(
              `已按本地投研模板生成「${nm || sym}」核心逻辑（配置大模型后可获得更深入分析）。`,
              `Drafted heuristic core thesis for ${nm || sym}.`
            )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (targetMode === "edit") {
        setSuggestingEditThesis(false);
      } else {
        setSuggestingThesis(false);
      }
    }
  };

  const handlePickSuggestion = (item: InvestSearchItem) => {
    setMarket(item.market);
    setSymbol(item.symbol);
    setName(item.name);
    setSearchQuery("");
    setSearchResults([]);
    setShowSuggestions(false);
    if (!coreThesis.trim()) {
      void handleGenerateThesis({
        market: item.market,
        symbol: item.symbol,
        name: item.name,
        target: "create",
      });
    }
  };

  const handleQuickAddPreset = async (preset: (typeof QUICK_ADD_PRESETS)[number]) => {
    try {
      setNotice(null);
      await api.createInvestAsset({
        market: preset.market,
        symbol: preset.symbol,
        name: tx(preset.nameZh, preset.nameEn),
        group_type: preset.group_type,
        sector_tags: preset.tags,
      });
      setNotice(
        tx(
          `已快捷加入 ${preset.nameZh} (${preset.market}:${preset.symbol})`,
          `Added ${preset.nameEn} (${preset.market}:${preset.symbol})`
        )
      );
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRefreshQuotes = async () => {
    setBusy(true);
    try {
      const list = await api.getLiveQuotes(true);
      const map: Record<string, QuoteItem> = {};
      for (const q of list) map[q.asset_id] = q;
      setQuotes(map);
      setNotice(
        tx(
          `已刷新 ${list.length} 只标的行情并校验预警规则。`,
          `Refreshed quotes & alerts for ${list.length} assets.`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!symbol.trim() || !name.trim()) return;
    try {
      setNotice(null);
      await api.createInvestAsset({
        market,
        symbol: symbol.trim(),
        name: name.trim(),
        group_type: groupType,
        sector_tags: sectorTags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        core_thesis: coreThesis.trim() || undefined,
      });
      setSymbol("");
      setName("");
      setSectorTags("");
      setCoreThesis("");
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startEditAsset = (asset: InvestAsset) => {
    setEditingAssetId(asset.id);
    setEAssetName(asset.name);
    setEAssetGroup(asset.group_type);
    setEAssetTags(asset.sector_tags.join(", "));
    setEAssetThesis(asset.core_thesis || "");
  };

  const saveEditAsset = async (id: string) => {
    if (!eAssetName.trim()) return;
    try {
      await api.updateInvestAsset(id, {
        name: eAssetName.trim(),
        group_type: eAssetGroup,
        sector_tags: eAssetTags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        core_thesis: eAssetThesis.trim() || null,
      });
      setEditingAssetId(null);
      setNotice(tx("标的档案已更新。", "Asset updated."));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncNews = async (sources: string[]) => {
    setBusy(true);
    const labels = sources
      .map((s) =>
        s === "cls"
          ? tx("财联社", "CLS")
          : s === "eastmoney"
            ? tx("东方财富", "Eastmoney")
            : tx("同花顺", "10jqka")
      )
      .join(" / ");
    setNotice(
      tx(
        `正在拉取 ${labels} 快讯并按自选池执行 AI 相关性过滤...`,
        `Syncing ${labels} feeds & running AI relevance filter...`
      )
    );
    try {
      const res = await api.syncClsTelegraph(sources);
      const detail = res.by_source
        ? Object.entries(res.by_source)
            .map(
              ([k, v]) =>
                `${
                  k === "cls"
                    ? tx("财联社", "CLS")
                    : k === "eastmoney"
                      ? tx("东财", "EM")
                      : tx("同花顺", "10jqka")
                }:${v.fetched}(+${v.created})`
            )
            .join(" · ")
        : "";
      setNotice(
        tx(
          `同步完成：共拉取 ${res.fetched} 条，新增 ${res.created} 条，高优催化 ${res.high_relevance} 条`,
          `Synced ${res.fetched} items (${res.created} new, ${res.high_relevance} high-relevance)`
        ) + (detail ? ` (${detail})` : "")
      );
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evtTitle.trim() || !evtContent.trim()) return;
    setBusy(true);
    try {
      const created = await api.createInvestEvent({
        title: evtTitle.trim(),
        content: evtContent.trim(),
        source: "manual",
      });
      setEvtTitle("");
      setEvtContent("");
      setNotice(
        tx(
          `情报已分析入库（相关性 ${created.relevance_score}/100）。`,
          `Event analyzed & saved (relevance ${created.relevance_score}/100).`
        )
      );
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planAssetId || !planLogic.trim()) return;
    try {
      await api.createInvestPlan({
        asset_id: planAssetId,
        direction: planDir,
        entry_logic: planLogic.trim(),
        catalyst: planCatalyst.trim() || undefined,
        stop_loss_rule: planStop.trim() || undefined,
        target_rule: planTarget.trim() || undefined,
        review_due_at: planDue || null,
      });
      setPlanLogic("");
      setPlanCatalyst("");
      setPlanStop("");
      setPlanTarget("");
      setPlanDue("");
      setNotice(
        planDue
          ? tx("交易计划已创建，并已联动复盘提醒。", "Trade plan created with review reminder.")
          : tx("交易计划已创建。", "Trade plan created.")
      );
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startEditPlan = (p: InvestPlan) => {
    setEditingPlanId(p.id);
    setEPlanDir(p.direction);
    setEPlanLogic(p.entry_logic);
    setEPlanCatalyst(p.catalyst || "");
    setEPlanStop(p.stop_loss_rule || "");
    setEPlanTarget(p.target_rule || "");
    setEPlanDue(p.review_due_at ? p.review_due_at.slice(0, 10) : "");
    setEPlanNote(p.review_note || "");
    setEPlanStatus(p.status);
  };

  const saveEditPlan = async (id: string) => {
    if (!ePlanLogic.trim()) return;
    try {
      await api.updateInvestPlan(id, {
        direction: ePlanDir,
        entry_logic: ePlanLogic.trim(),
        catalyst: ePlanCatalyst.trim() || null,
        stop_loss_rule: ePlanStop.trim() || null,
        target_rule: ePlanTarget.trim() || null,
        review_due_at: ePlanDue || null,
        review_note: ePlanNote.trim() || null,
        status: ePlanStatus,
      });
      setEditingPlanId(null);
      setNotice(tx("交易计划已更新。", "Trade plan updated."));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const eventsTotalPages = Math.max(1, Math.ceil(eventsTotal / EVENTS_PAGE_SIZE));

  const goToEventsPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(eventsTotalPages, nextPage));
    setEventsPage(clamped);
    eventsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <TrendingUp className="h-5 w-5 text-rose-400" />
            {tx(
              "投资助手（股票 · ETF · 基金 · 黄金 · 期货 · 比特币）",
              "Investing Assistant (Equities · ETF · Fund · Gold · Futures · Crypto)"
            )}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "支持多品类实时行情、点击股票查看 F10 深度档案与机构预测区间、三源 7×24 快讯 AI 降噪",
              "Multi-asset live quotes, stock F10 deep profile & broker targets, 24/7 AI news filtering"
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          {(
            [
              ["assets", tx("自选与赛道池", "Watchlist & Sectors"), Activity],
              ["events", tx("催化电报流", "News & Catalysts"), Flame],
              ["plans", tx("交易计划与复盘", "Trade Plans"), ClipboardCheck],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition ${
                tab === id ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* TAB 1: Assets */}
      {tab === "assets" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">{tx("快捷加入：", "Quick add:")}</span>
              {QUICK_ADD_PRESETS.map((preset) => (
                <button
                  key={`${preset.market}:${preset.symbol}`}
                  type="button"
                  onClick={() => void handleQuickAddPreset(preset)}
                  className="rounded-md border border-slate-800 bg-slate-900/80 px-2 py-1 text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-300"
                >
                  + {tx(preset.nameZh, preset.nameEn)} ({preset.symbol})
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshQuotes()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              {tx("刷新实时行情 & 校验预警", "Refresh Live Quotes & Alerts")}
            </button>
          </div>

          <form
            onSubmit={handleCreateAsset}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
          >
            {/* Unified Fuzzy Search Autocomplete (Code / Name / Pinyin) */}
            <div ref={searchBoxRef} className="relative md:col-span-12">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={searchQuery}
                  onFocus={() => setShowSuggestions(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setShowSuggestions(true);
                  }}
                  placeholder={tx(
                    "模糊搜索股票 / ETF / 基金 / 黄金 / 期货 / 比特币（输入代码、名称或拼音，如 茅台 / gzmt / 510300 / NVDA / 黄金 / BTC）...",
                    "Fuzzy search symbol, name, or pinyin (e.g. Moutai / 600519 / 510300 / NVDA / Gold / BTC)..."
                  )}
                  className="w-full rounded-lg border border-indigo-500/35 bg-slate-950 py-1.5 pr-8 pl-8 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
                {searchLoading ? (
                  <Loader2 className="absolute right-2.5 h-3.5 w-3.5 animate-spin text-indigo-400" />
                ) : searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchResults([]);
                    }}
                    className="absolute right-2 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              {showSuggestions && searchQuery.trim() && (
                <div className="absolute top-full right-0 left-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-1 shadow-2xl">
                  {searchLoading && searchResults.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-slate-400">
                      {tx("正在模糊匹配全市场标的...", "Searching symbols...")}
                    </div>
                  ) : searchResults.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-slate-500">
                      {tx("未找到匹配标的，可直接手动填写下方代码和名称。", "No match found; enter code & name manually below.")}
                    </div>
                  ) : (
                    searchResults.map((item) => (
                      <button
                        key={`${item.market}:${item.symbol}`}
                        type="button"
                        onClick={() => handlePickSuggestion(item)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition hover:bg-indigo-500/15"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-300">
                            {MARKET_META[item.market]
                              ? tx(MARKET_META[item.market].zh, MARKET_META[item.market].en)
                              : item.market}
                          </span>
                          <span className="truncate font-semibold text-slate-100">{item.name}</span>
                          <span className="font-mono text-slate-400">{item.symbol}</span>
                        </div>
                        <span className="shrink-0 text-[10px] text-slate-500">
                          {item.security_type || item.source} · {tx("选中并由 AI 生成逻辑", "Pick + AI thesis")}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <select
              value={market}
              onChange={(e) => setMarket(e.target.value as InvestAsset["market"])}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            >
              {(Object.keys(MARKET_META) as InvestMarket[]).map((m) => (
                <option key={m} value={m}>
                  {tx(`${MARKET_META[m].zh} (${m})`, `${MARKET_META[m].en} (${m})`)}
                </option>
              ))}
            </select>
            <input
              value={symbol}
              onChange={(e) => {
                setSymbol(e.target.value);
                if (e.target.value.trim().length >= 2) {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }
              }}
              placeholder={tx(MARKET_META[market].symbolHintZh, MARKET_META[market].symbolHintEn)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim().length >= 1) {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }
              }}
              placeholder={tx(MARKET_META[market].nameHintZh, MARKET_META[market].nameHintEn)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <select
              value={groupType}
              onChange={(e) => setGroupType(e.target.value as InvestAsset["group_type"])}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            >
              <option value="holding">{tx("核心持仓", "Core Holdings")}</option>
              <option value="watchlist">{tx("观察池", "Watchlist")}</option>
              <option value="sector_track">{tx("赛道指数", "Sector & Index")}</option>
            </select>
            <input
              value={sectorTags}
              onChange={(e) => setSectorTags(e.target.value)}
              placeholder={tx(
                "产业链标签（逗号分隔，如 白酒,高股息）",
                "Sector tags (comma-separated, e.g. AI,Semis)"
              )}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
            />
            <div className="flex items-center gap-2 md:col-span-10">
              <input
                value={coreThesis}
                onChange={(e) => setCoreThesis(e.target.value)}
                placeholder={
                  suggestingThesis
                    ? tx("AI 正在生成一句话核心投资逻辑...", "AI is drafting core thesis...")
                    : tx(
                        "一句话核心投资逻辑（选中搜索结果自动生成，或点击右侧 AI 生成）",
                        "One-line core thesis (auto-drafted on pick, or click AI Draft)"
                      )
                }
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={suggestingThesis || (!symbol.trim() && !name.trim())}
                onClick={() => void handleGenerateThesis()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-50"
              >
                {suggestingThesis ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {suggestingThesis ? tx("生成中...", "Drafting...") : tx("AI 生成逻辑", "AI Thesis")}
              </button>
            </div>
            <button
              type="submit"
              disabled={!symbol.trim() || !name.trim()}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" /> {tx("加入标的", "Add Asset")}
            </button>
          </form>

          {/* Market Category Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setMarketFilter("all")}
              className={`rounded-full px-2.5 py-1 transition ${
                marketFilter === "all"
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
              }`}
            >
              {tx("全部品类", "All")} ({assets.length})
            </button>
            {(Object.keys(MARKET_META) as InvestMarket[]).map((m) => {
              const count = assets.filter((a) => a.market === m).length;
              if (count === 0 && marketFilter !== m) return null;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarketFilter(m)}
                  className={`rounded-full px-2.5 py-1 transition ${
                    marketFilter === m
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {tx(MARKET_META[m].zh, MARKET_META[m].en)} ({count})
                </button>
              );
            })}
          </div>

          {(["holding", "watchlist", "sector_track"] as const).map((grp) => {
            const list = assets.filter(
              (a) =>
                a.group_type === grp &&
                (marketFilter === "all" || a.market === marketFilter)
            );
            if (list.length === 0) return null;
            return (
              <div key={grp} className="space-y-2">
                <h2 className="text-xs font-semibold text-slate-400">
                  {tx(GROUP_LABELS[grp].zh, GROUP_LABELS[grp].en)} ({list.length})
                </h2>
                <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                  {list.map((asset) => {
                    const q = quotes[asset.id];
                    const up = (q?.change_pct ?? 0) >= 0;
                    const isEditing = editingAssetId === asset.id;

                    if (isEditing) {
                      return (
                        <div
                          key={asset.id}
                          className="space-y-2 rounded-xl border border-indigo-500/50 bg-slate-900 p-3.5 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                              {asset.market}:{asset.symbol}
                            </span>
                            <input
                              value={eAssetName}
                              onChange={(e) => setEAssetName(e.target.value)}
                              placeholder={tx("标的名称", "Asset name")}
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100 outline-none"
                            />
                            <select
                              value={eAssetGroup}
                              onChange={(e) =>
                                setEAssetGroup(e.target.value as InvestAsset["group_type"])
                              }
                              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200"
                            >
                              <option value="holding">{tx("核心持仓", "Core Holdings")}</option>
                              <option value="watchlist">{tx("观察池", "Watchlist")}</option>
                              <option value="sector_track">{tx("赛道指数", "Sector & Index")}</option>
                            </select>
                          </div>
                          <input
                            value={eAssetTags}
                            onChange={(e) => setEAssetTags(e.target.value)}
                            placeholder={tx("标签（逗号分隔）", "Tags (comma-separated)")}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 outline-none"
                          />
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-slate-400">
                                {tx("核心投资逻辑", "Core Investment Thesis")}
                              </span>
                              <button
                                type="button"
                                disabled={suggestingEditThesis}
                                onClick={() =>
                                  void handleGenerateThesis({
                                    market: asset.market,
                                    symbol: asset.symbol,
                                    name: eAssetName || asset.name,
                                    tagsText: eAssetTags,
                                    target: "edit",
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-50"
                              >
                                {suggestingEditThesis ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3 w-3" />
                                )}
                                {tx("AI 生成逻辑", "AI Draft")}
                              </button>
                            </div>
                            <textarea
                              rows={2}
                              value={eAssetThesis}
                              onChange={(e) => setEAssetThesis(e.target.value)}
                              placeholder={tx("核心投资逻辑", "Core investment thesis")}
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100 outline-none"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingAssetId(null)}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-300"
                            >
                              <X className="h-3.5 w-3.5" /> {tx("取消", "Cancel")}
                            </button>
                            <button
                              type="button"
                              onClick={() => void saveEditAsset(asset.id)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-white"
                            >
                              <Check className="h-3.5 w-3.5" /> {tx("保存", "Save")}
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={asset.id}
                        onClick={() => {
                          setProfileAsset(asset);
                          onSelectInspect?.({
                            title: `${asset.name} (${asset.market}:${asset.symbol})`,
                            body: asset.core_thesis || tx("暂无核心投资逻辑", "No core thesis yet"),
                          });
                        }}
                        className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 transition hover:border-indigo-500/50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-100">{asset.name}</span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                {MARKET_META[asset.market]
                                  ? tx(MARKET_META[asset.market].zh, MARKET_META[asset.market].en)
                                  : asset.market}
                                :{asset.symbol}
                              </span>
                            </div>
                            {asset.core_thesis && (
                              <p className="mt-1 text-xs text-slate-400">{asset.core_thesis}</p>
                            )}
                            {(q?.market_cap_yi || q?.pe_ttm || q?.pb) && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                                {q.market_cap_yi !== null && q.market_cap_yi !== undefined && (
                                  <span>
                                    {tx("市值", "MCap")} {q.market_cap_yi.toFixed(1)}
                                    {tx("亿", "00M")}
                                  </span>
                                )}
                                {q.pe_ttm !== null && q.pe_ttm !== undefined && (
                                  <span>PE {q.pe_ttm.toFixed(1)}</span>
                                )}
                                {q.pb !== null && q.pb !== undefined && (
                                  <span>PB {q.pb.toFixed(2)}</span>
                                )}
                              </div>
                            )}
                          </div>
                          {q?.price !== undefined && q?.price !== null && (
                            <div className="shrink-0 text-right font-mono">
                              <div className="text-sm font-semibold text-slate-100">
                                {q.price}
                                {q.currency && q.currency !== "CNY" && (
                                  <span className="ml-1 text-[10px] font-normal text-slate-400">
                                    {q.currency}
                                  </span>
                                )}
                              </div>
                              <div
                                className={`text-xs ${up ? "text-rose-400" : "text-emerald-400"}`}
                              >
                                {up ? "+" : ""}
                                {q.change_pct ?? 0}%
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {asset.sector_tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300"
                            >
                              #{tag}
                            </span>
                          ))}
                          <div className="ml-auto flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProfileAsset(asset);
                              }}
                              className="inline-flex items-center gap-1 text-indigo-300 hover:underline"
                            >
                              <BarChart3 className="h-3 w-3" />
                              {tx("深度档案", "Profile")}
                            </button>
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (asset.obsidian_note_id) {
                                  onNavigate("obsidian", { docId: asset.obsidian_note_id });
                                  return;
                                }
                                try {
                                  const res = await api.createAssetNote(asset.id);
                                  setNotice(
                                    tx(
                                      `已创建投研档案：${res.rel_path}`,
                                      `Research note created: ${res.rel_path}`
                                    )
                                  );
                                  await loadAll();
                                } catch (err) {
                                  setNotice(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                            >
                              <BookOpen className="h-3 w-3" />
                              {asset.obsidian_note_id
                                ? tx("打开投研笔记", "Open Research Note")
                                : tx("建 Obsidian 档案", "Create Obsidian Note")}
                            </button>
                            <button
                              type="button"
                              title={tx("编辑标的", "Edit Asset")}
                              onClick={(e) => {
                                e.stopPropagation();
                                startEditAsset(asset);
                              }}
                              className="text-slate-400 hover:text-indigo-300"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title={tx("删除标的", "Delete Asset")}
                              onClick={async (e) => {
                                e.stopPropagation();
                                await api.deleteInvestAsset(asset.id);
                                await loadAll();
                              }}
                              className="text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {assets.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
              {tx(
                "自选池为空，添加 A股/港股/美股标的与产业链标签后，AI 将自动针对持仓过滤热点催化",
                "Watchlist is empty. Add CN-A / HK / US assets and tags for AI catalyst filtering."
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Catalyst Events */}
      {tab === "events" && (
        <div ref={eventsTopRef} className="space-y-4">
          <AiAssistHint
            scene="investing"
            refreshSignal={refreshSignal}
            onConfigure={() => onNavigate("llm")}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={eventSearchInput}
                  onChange={(e) => setEventSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setEventsPage(1);
                      setEventSearchQuery(eventSearchInput.trim());
                    }
                  }}
                  placeholder={tx(
                    "模糊搜索已存电报关键词（标题/正文/分析）...",
                    "Fuzzy search stored news (title / body / AI)..."
                  )}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                {eventSearchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setEventSearchInput("");
                      setEventSearchQuery("");
                      setEventsPage(1);
                    }}
                    className="absolute right-2 top-2 text-slate-500 hover:text-slate-200"
                    aria-label={tx("清空搜索", "Clear search")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={onlyHighRel}
                  onChange={(e) => {
                    setOnlyHighRel(e.target.checked);
                    setEventsPage(1);
                  }}
                />
                {tx("仅看高优催化（≥75分）", "High relevance only (≥75)")}
              </label>
              <select
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value);
                  setEventsPage(1);
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="all">{tx("全部快讯源", "All Sources")}</option>
                <option value="cls_telegraph">{tx("财联社", "CLS")}</option>
                <option value="eastmoney">{tx("东方财富", "Eastmoney")}</option>
                <option value="ths_telegraph">{tx("同花顺", "10jqka")}</option>
                <option value="manual">{tx("手动录入", "Manual")}</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncNews(["cls"])}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
              >
                {tx("财联社", "CLS")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncNews(["eastmoney"])}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
              >
                {tx("东方财富", "Eastmoney")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncNews(["ths"])}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
              >
                {tx("同花顺", "10jqka")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncNews(["cls", "eastmoney", "ths"])}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600/25 px-3 py-1.5 font-medium text-rose-200 hover:bg-rose-600/35"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                {tx("拉取全部三源快讯", "Sync All 3 Feeds")}
              </button>
            </div>
          </div>

          <form
            onSubmit={handleCreateEvent}
            className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5"
          >
            <input
              value={evtTitle}
              onChange={(e) => setEvtTitle(e.target.value)}
              placeholder={tx(
                "手动录入快讯/研报标题，测试持仓相关性打分与传导链分析...",
                "Manual headline or research title for AI relevance & impact analysis..."
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none"
            />
            <div className="flex gap-2">
              <input
                value={evtContent}
                onChange={(e) => setEvtContent(e.target.value)}
                placeholder={tx("快讯正文或核心观点...", "News body or key takeaways...")}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none"
              />
              <button
                type="submit"
                disabled={busy || !evtTitle.trim() || !evtContent.trim()}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {tx("AI 过滤入库", "AI Analyze & Save")}
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {eventsLoading && events.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 py-10 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                {tx("正在加载催化电报流...", "Loading catalyst feed...")}
              </div>
            ) : (
              events.map((evt) => (
                <div
                  key={evt.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        evt.sentiment === "bullish"
                          ? "bg-rose-500/20 text-rose-300"
                          : evt.sentiment === "bearish"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {evt.sentiment === "bullish"
                        ? tx("利好", "Bullish")
                        : evt.sentiment === "bearish"
                          ? tx("利空", "Bearish")
                          : tx("中性", "Neutral")}
                    </span>
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      {tx("相关性", "Relevance")} {evt.relevance_score}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300">
                      {SOURCE_LABELS[evt.source]
                        ? tx(SOURCE_LABELS[evt.source].zh, SOURCE_LABELS[evt.source].en)
                        : evt.source}
                    </span>
                    <span className="ml-auto text-[11px] text-slate-500">
                      {new Date(evt.published_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-medium text-slate-100">{evt.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">{evt.content}</p>
                  {evt.ai_impact_analysis && (
                    <div className="mt-2 rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
                      {tx("AI 传导分析：", "AI Impact Analysis: ")}
                      {evt.ai_impact_analysis}
                    </div>
                  )}
                </div>
              ))
            )}
            {!eventsLoading && events.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
                {eventSearchQuery
                  ? tx(
                      `未找到包含「${eventSearchQuery}」的历史电报`,
                      `No stored events matching "${eventSearchQuery}"`
                    )
                  : tx(
                      "暂无符合条件的催化事件，点击右上角「拉取全部三源快讯」即可同步财联社/东财/同花顺",
                      "No matching catalyst events yet. Click 'Sync All 3 Feeds' to fetch news."
                    )}
              </div>
            )}
          </div>

          {eventsTotal > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-400">
              <span>
                {tx(
                  `共 ${eventsTotal} 条 · 第 ${eventsPage} / ${eventsTotalPages} 页（每页 ${EVENTS_PAGE_SIZE} 条）`,
                  `${eventsTotal} total · Page ${eventsPage} / ${eventsTotalPages} (${EVENTS_PAGE_SIZE}/page)`
                )}
              </span>
              {eventsTotalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={eventsPage <= 1 || eventsLoading}
                    onClick={() => goToEventsPage(eventsPage - 1)}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 transition hover:border-indigo-500/50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    {tx("上一页", "Prev")}
                  </button>
                  {(() => {
                    const pages: number[] = [];
                    const start = Math.max(1, eventsPage - 2);
                    const end = Math.min(eventsTotalPages, start + 4);
                    const realStart = Math.max(1, end - 4);
                    for (let p = realStart; p <= end; p += 1) pages.push(p);
                    return pages.map((p) => (
                      <button
                        key={p}
                        type="button"
                        disabled={eventsLoading}
                        onClick={() => goToEventsPage(p)}
                        className={`min-w-7 rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                          p === eventsPage
                            ? "border-indigo-500 bg-indigo-600 font-semibold text-white"
                            : "border-slate-700 bg-slate-950 text-slate-300 hover:border-indigo-500/50"
                        }`}
                      >
                        {p}
                      </button>
                    ));
                  })()}
                  <button
                    type="button"
                    disabled={eventsPage >= eventsTotalPages || eventsLoading}
                    onClick={() => goToEventsPage(eventsPage + 1)}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 transition hover:border-indigo-500/50 disabled:opacity-40"
                  >
                    {tx("下一页", "Next")}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Trade Plans */}
      {tab === "plans" && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreatePlan}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
          >
            <select
              value={planAssetId}
              onChange={(e) => setPlanAssetId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-3"
            >
              <option value="">{tx("选择标的...", "Select asset...")}</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.symbol})
                </option>
              ))}
            </select>
            <select
              value={planDir}
              onChange={(e) => setPlanDir(e.target.value as InvestPlan["direction"])}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            >
              {(Object.keys(DIRECTION_LABELS) as InvestPlan["direction"][]).map((d) => (
                <option key={d} value={d}>
                  {tx(DIRECTION_LABELS[d].zh, DIRECTION_LABELS[d].en)}
                </option>
              ))}
            </select>
            <input
              value={planLogic}
              onChange={(e) => setPlanLogic(e.target.value)}
              placeholder={tx("核心买入/操作逻辑 *", "Core entry / trade thesis *")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-7"
            />
            <input
              value={planCatalyst}
              onChange={(e) => setPlanCatalyst(e.target.value)}
              placeholder={tx("预期催化事件", "Expected catalyst")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
            />
            <input
              value={planStop}
              onChange={(e) => setPlanStop(e.target.value)}
              placeholder={tx("止损纪律条件", "Stop-loss rule")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
            />
            <input
              value={planTarget}
              onChange={(e) => setPlanTarget(e.target.value)}
              placeholder={tx("止盈 / 验证目标", "Target / exit rule")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
            />
            <input
              type="date"
              value={planDue}
              onChange={(e) => setPlanDue(e.target.value)}
              title={tx("复盘验证日期（自动联动提醒）", "Review date (auto-schedules reminder)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            />
            <button
              type="submit"
              disabled={!planAssetId || !planLogic.trim()}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-1"
            >
              {tx("建计划", "Create")}
            </button>
          </form>

          <div className="space-y-2.5">
            {plans.map((p) => {
              const isEditing = editingPlanId === p.id;
              if (isEditing) {
                return (
                  <div
                    key={p.id}
                    className="space-y-2 rounded-xl border border-indigo-500/50 bg-slate-900 p-3.5 text-xs"
                  >
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                      <select
                        value={ePlanDir}
                        onChange={(e) => setEPlanDir(e.target.value as InvestPlan["direction"])}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 md:col-span-2"
                      >
                        {(Object.keys(DIRECTION_LABELS) as InvestPlan["direction"][]).map((d) => (
                          <option key={d} value={d}>
                            {tx(DIRECTION_LABELS[d].zh, DIRECTION_LABELS[d].en)}
                          </option>
                        ))}
                      </select>
                      <select
                        value={ePlanStatus}
                        onChange={(e) => setEPlanStatus(e.target.value as InvestPlan["status"])}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 md:col-span-2"
                      >
                        {(Object.keys(PLAN_STATUS_LABELS) as InvestPlan["status"][]).map((st) => (
                          <option key={st} value={st}>
                            {tx(PLAN_STATUS_LABELS[st].zh, PLAN_STATUS_LABELS[st].en)}
                          </option>
                        ))}
                      </select>
                      <input
                        value={ePlanLogic}
                        onChange={(e) => setEPlanLogic(e.target.value)}
                        placeholder={tx("操作逻辑 *", "Trade thesis *")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 outline-none md:col-span-8"
                      />
                      <input
                        value={ePlanCatalyst}
                        onChange={(e) => setEPlanCatalyst(e.target.value)}
                        placeholder={tx("预期催化", "Expected catalyst")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        value={ePlanStop}
                        onChange={(e) => setEPlanStop(e.target.value)}
                        placeholder={tx("止损纪律", "Stop-loss rule")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        value={ePlanTarget}
                        onChange={(e) => setEPlanTarget(e.target.value)}
                        placeholder={tx("止盈目标", "Target rule")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        type="date"
                        value={ePlanDue}
                        onChange={(e) => setEPlanDue(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200 md:col-span-3"
                      />
                      <textarea
                        rows={2}
                        value={ePlanNote}
                        onChange={(e) => setEPlanNote(e.target.value)}
                        placeholder={tx("复盘结论备注", "Post-trade review notes")}
                        className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100 outline-none md:col-span-12"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingPlanId(null)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-300"
                      >
                        <X className="h-3.5 w-3.5" /> {tx("取消", "Cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEditPlan(p.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-white"
                      >
                        <Check className="h-3.5 w-3.5" /> {tx("保存计划", "Save Plan")}
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] uppercase text-indigo-300">
                        {tx(DIRECTION_LABELS[p.direction].zh, DIRECTION_LABELS[p.direction].en)}
                      </span>
                      <span className="text-sm font-semibold text-slate-100">
                        {p.asset_name ?? p.asset_id} ({p.asset_symbol})
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {tx(PLAN_STATUS_LABELS[p.status].zh, PLAN_STATUS_LABELS[p.status].en)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await api.archivePlanNote(p.id);
                            setNotice(
                              tx(
                                `交易复盘已归档至 ${res.rel_path}`,
                                `Trade review archived to ${res.rel_path}`
                              )
                            );
                            await loadAll();
                          } catch (err) {
                            setNotice(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="text-cyan-400 hover:underline"
                      >
                        {tx("归档 Obsidian", "Archive to Obsidian")}
                      </button>
                      <button
                        type="button"
                        title={tx("编辑计划", "Edit Plan")}
                        onClick={() => startEditPlan(p)}
                        className="text-slate-400 hover:text-indigo-300"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title={tx("删除计划", "Delete Plan")}
                        onClick={async () => {
                          await api.deleteInvestPlan(p.id);
                          await loadAll();
                        }}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-slate-200">
                    {tx("逻辑：", "Thesis: ")}
                    {p.entry_logic}
                  </p>
                  {p.review_note && (
                    <p className="mt-1 text-indigo-300">
                      {tx("复盘结论：", "Review: ")}
                      {p.review_note}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-4 text-[11px] text-slate-400">
                    {p.catalyst && (
                      <span>
                        {tx("催化：", "Catalyst: ")}
                        {p.catalyst}
                      </span>
                    )}
                    {p.stop_loss_rule && (
                      <span className="text-emerald-300">
                        {tx("止损：", "Stop: ")}
                        {p.stop_loss_rule}
                      </span>
                    )}
                    {p.target_rule && (
                      <span className="text-rose-300">
                        {tx("目标：", "Target: ")}
                        {p.target_rule}
                      </span>
                    )}
                    {p.review_due_at && (
                      <span className="text-amber-300">
                        {tx("复盘验证日：", "Review Due: ")}
                        {p.review_due_at.slice(0, 10)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {plans.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
                {tx(
                  "暂无交易计划，先在「自选与赛道池」添加标的后即可创建结构化交易计划",
                  "No trade plans yet. Add assets in Watchlist first to create structured trade plans."
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {profileAsset && (
        <AssetProfileModal
          asset={profileAsset}
          initialQuote={quotes[profileAsset.id]}
          onClose={() => setProfileAsset(null)}
        />
      )}
    </div>
  );
}
