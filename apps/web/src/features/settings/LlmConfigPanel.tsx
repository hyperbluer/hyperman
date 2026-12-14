import { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  Sparkles,
  Star,
  Trash2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { api, openExternalUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  LlmFailoverConfig,
  LlmFailoverStatus,
  LlmFeatureRouteItem,
  LlmProtocol,
  LlmProvider,
  LlmTestResult,
  LlmVendor,
  LlmVendorPreset,
} from "@/lib/types";

const VENDOR_BADGE: Record<LlmVendor, { label: string; color: string }> = {
  deepseek: { label: "DeepSeek", color: "bg-sky-500/15 text-sky-400 border-sky-500/30" },
  glm: { label: "智谱 GLM", color: "bg-blue-500/15 text-blue-400 border-blue-500/30" },
  qianwen: { label: "通义千问", color: "bg-violet-500/15 text-violet-400 border-violet-500/30" },
  chatgpt: { label: "ChatGPT", color: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
  gemini: { label: "Gemini", color: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  claude: { label: "Claude", color: "bg-rose-500/15 text-rose-400 border-rose-500/30" },
  custom: { label: "Custom", color: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" },
};

const QUICK_CUSTOM_TEMPLATES: Array<{
  label: string;
  name: string;
  protocol: LlmProtocol;
  base_url: string;
  models: string[];
  default_model: string;
}> = [
  {
    label: "Ollama (Local)",
    name: "Local Ollama",
    protocol: "openai_compatible",
    base_url: "http://127.0.0.1:11434/v1",
    models: ["qwen3:14b", "deepseek-r1:14b"],
    default_model: "qwen3:14b",
  },
  {
    label: "OpenRouter",
    name: "OpenRouter",
    protocol: "openai_compatible",
    base_url: "https://openrouter.ai/api/v1",
    models: ["anthropic/claude-sonnet-5-5", "google/gemini-4-argon", "openai/gpt-6.2-sol"],
    default_model: "anthropic/claude-sonnet-5-5",
  },
  {
    label: "SiliconFlow",
    name: "硅基流动 SiliconFlow",
    protocol: "openai_compatible",
    base_url: "https://api.siliconflow.cn/v1",
    models: ["deepseek-ai/DeepSeek-V4", "Qwen/Qwen3-235B-A22B"],
    default_model: "deepseek-ai/DeepSeek-V4",
  },
  {
    label: "Anthropic Proxy",
    name: "Custom Claude Proxy",
    protocol: "anthropic",
    base_url: "https://api.anthropic.com",
    models: ["claude-sonnet-5-5", "claude-opus-5-5"],
    default_model: "claude-sonnet-5-5",
  },
];

function resolveProviderConsoleLink(
  p: LlmProvider,
  preset?: LlmVendorPreset
): { url: string; isOfficialPortal: boolean } | null {
  if (preset?.docs_url) {
    return { url: preset.docs_url, isOfficialPortal: true };
  }
  const raw = (p.base_url || "").trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  if (low.includes("openrouter.ai")) {
    return { url: "https://openrouter.ai/keys", isOfficialPortal: true };
  }
  if (low.includes("siliconflow.cn")) {
    return { url: "https://cloud.siliconflow.cn/account/ak", isOfficialPortal: true };
  }
  if (low.includes("11434") || low.includes("ollama")) {
    return { url: "https://ollama.com/download", isOfficialPortal: true };
  }
  try {
    const parsed = new URL(raw);
    const isLocal = ["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(
      parsed.hostname.toLowerCase()
    );
    return { url: parsed.origin, isOfficialPortal: !isLocal };
  } catch {
    return null;
  }
}

interface ModelPickerProps {
  selectedModels: string[];
  defaultModel: string;
  remoteModels: string[];
  fetching: boolean;
  fetchError: string | null;
  onFetch: () => void;
  onChangeSelected: (models: string[]) => void;
  onChangeDefault: (model: string) => void;
}

function InteractiveModelPicker({
  selectedModels,
  defaultModel,
  remoteModels,
  fetching,
  fetchError,
  onFetch,
  onChangeSelected,
  onChangeDefault,
}: ModelPickerProps) {
  const { tx } = useI18n();
  const [search, setSearch] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [pickerOpen, setPickerOpen] = useState(true);

  const selectedSet = useMemo(() => new Set(selectedModels), [selectedModels]);

  const filteredRemote = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return remoteModels;
    return remoteModels.filter((m) => m.toLowerCase().includes(q));
  }, [remoteModels, search]);

  const allSelectableOptions = useMemo(() => {
    const merged = Array.from(
      new Set([defaultModel, ...selectedModels, ...remoteModels].filter(Boolean))
    );
    return merged;
  }, [defaultModel, selectedModels, remoteModels]);

  const toggleModel = (model: string) => {
    if (selectedSet.has(model)) {
      const next = selectedModels.filter((x) => x !== model);
      if (next.length === 0) return;
      onChangeSelected(next);
      if (defaultModel === model) {
        onChangeDefault(next[0]);
      }
    } else {
      onChangeSelected([...selectedModels, model]);
    }
  };

  const pickAsDefault = (model: string) => {
    if (!selectedSet.has(model)) {
      onChangeSelected([model, ...selectedModels]);
    }
    onChangeDefault(model);
  };

  const addManualModel = () => {
    const cleaned = manualInput.trim();
    if (!cleaned) return;
    if (!selectedSet.has(cleaned)) {
      onChangeSelected([...selectedModels, cleaned]);
    }
    if (!defaultModel.trim()) {
      onChangeDefault(cleaned);
    }
    setManualInput("");
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      {/* Default model dropdown + Fetch button */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <label className="space-y-1 sm:col-span-7">
          <span className="text-[11px] text-slate-400">
            {tx("当前默认模型（可下拉选择）", "Default Model (select or enter)")}
          </span>
          <select
            value={defaultModel}
            onChange={(e) => pickAsDefault(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          >
            {allSelectableOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end sm:col-span-5">
          <button
            type="button"
            disabled={fetching}
            onClick={() => {
              setPickerOpen(true);
              onFetch();
            }}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/25 disabled:opacity-50"
          >
            {fetching ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {fetching
              ? tx("正在拉取模型...", "Fetching models...")
              : tx("自动拉取在线模型", "Fetch Online Models")}
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {fetchError}
        </div>
      )}

      {/* Selected Models Chips */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            {tx(
              `已启用候选模型 (${selectedModels.length}) · 点击标签设为默认`,
              `Selected Models (${selectedModels.length}) · Click to set default`
            )}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {selectedModels.map((m) => {
            const isDef = m === defaultModel;
            return (
              <span
                key={m}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition ${
                  isDef
                    ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-200"
                    : "border-slate-700 bg-slate-900 text-slate-300 hover:border-indigo-500/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onChangeDefault(m)}
                  className="inline-flex items-center gap-1"
                  title={tx("点击设为默认模型", "Click to set as default model")}
                >
                  {isDef && <Star className="h-2.5 w-2.5 fill-current text-indigo-300" />}
                  <span>{m}</span>
                </button>
                {selectedModels.length > 1 && (
                  <button
                    type="button"
                    onClick={() => toggleModel(m)}
                    className="ml-0.5 text-slate-500 hover:text-rose-400"
                    aria-label={`Remove ${m}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>

        {/* Manual custom model adder */}
        <div className="flex gap-1.5 pt-0.5">
          <input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addManualModel();
              }
            }}
            placeholder={tx("手动补充模型 ID（按回车添加）", "Add custom model ID (press Enter)")}
            className="flex-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-200 outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            onClick={addManualModel}
            disabled={!manualInput.trim()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-indigo-500/50 disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            {tx("添加", "Add")}
          </button>
        </div>
      </div>

      {/* Online Fetched Model Browser */}
      {remoteModels.length > 0 && (
        <div className="space-y-2 border-t border-slate-800 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-emerald-400">
              {tx(
                `在线可用模型 (${remoteModels.length}) · 勾选要加入候选列表的模型`,
                `Available Online Models (${remoteModels.length}) · Pick models to keep`
              )}
            </span>
            <div className="flex items-center gap-1.5 text-[10px]">
              <button
                type="button"
                onClick={() => {
                  const next = Array.from(new Set([...selectedModels, ...filteredRemote]));
                  onChangeSelected(next);
                }}
                className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-300 hover:border-indigo-500/50 hover:text-indigo-300"
              >
                {tx("全选当前", "Select shown")}
              </button>
              <button
                type="button"
                onClick={() => onChangeSelected([defaultModel].filter(Boolean))}
                className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
              >
                {tx("仅留默认", "Keep default only")}
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen((v) => !v)}
                className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-400 hover:text-slate-200"
              >
                {pickerOpen ? tx("收起", "Hide") : tx("展开", "Show")}
              </button>
            </div>
          </div>

          {pickerOpen && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tx(
                    "搜索筛选模型（如 deepseek / gpt-4o / claude / gemini / qwen）",
                    "Filter models (e.g. deepseek / gpt-4o / claude / gemini)..."
                  )}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-2.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                {filteredRemote.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-slate-500">
                    {tx("无匹配模型", "No matching models")}
                  </div>
                ) : (
                  filteredRemote.map((model) => {
                    const isSelected = selectedSet.has(model);
                    const isDef = defaultModel === model;
                    return (
                      <div
                        key={model}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                          isDef
                            ? "border-indigo-500/60 bg-indigo-500/15"
                            : isSelected
                              ? "border-emerald-500/35 bg-emerald-500/10"
                              : "border-slate-800/80 bg-slate-900/60 hover:border-slate-700"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleModel(model)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              isSelected
                                ? "border-emerald-500 bg-emerald-500/25 text-emerald-300"
                                : "border-slate-700 bg-slate-950 text-transparent"
                            }`}
                          >
                            <Check className="h-3 w-3" />
                          </span>
                          <span className="truncate font-mono text-slate-200">{model}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => pickAsDefault(model)}
                          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium transition ${
                            isDef
                              ? "bg-indigo-500/30 text-indigo-200"
                              : "border border-slate-700 text-slate-400 hover:border-indigo-500/50 hover:text-indigo-300"
                          }`}
                        >
                          {isDef ? tx("当前默认", "Default") : tx("设为默认", "Set Default")}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface Props {
  onChanged?: () => void;
}

export function LlmConfigPanel({ onChanged }: Props) {
  const { t, tx } = useI18n();
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [presets, setPresets] = useState<LlmVendorPreset[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, LlmTestResult>>({});
  const [remoteModelsMap, setRemoteModelsMap] = useState<Record<string, string[]>>({});
  const [fetchErrorsMap, setFetchErrorsMap] = useState<Record<string, string | null>>({});
  const [revealKeyId, setRevealKeyId] = useState<string | null>(null);

  // Edit draft for currently expanded provider
  const [draft, setDraft] = useState<{
    name: string;
    protocol: LlmProtocol;
    base_url: string;
    api_key: string;
    clear_api_key: boolean;
    default_model: string;
    models: string[];
    is_enabled: boolean;
    is_default: boolean;
    quota_monthly_tokens: string;
    quota_monthly_usd: string;
  } | null>(null);

  // Create custom provider form
  const [customForm, setCustomForm] = useState<{
    name: string;
    vendor: LlmVendor;
    protocol: LlmProtocol;
    base_url: string;
    api_key: string;
    default_model: string;
    models: string[];
    is_enabled: boolean;
    is_default: boolean;
  }>({
    name: "",
    vendor: "custom",
    protocol: "openai_compatible",
    base_url: "http://127.0.0.1:11434/v1",
    api_key: "",
    default_model: "qwen3:14b",
    models: ["qwen3:14b", "deepseek-r1:14b"],
    is_enabled: true,
    is_default: false,
  });
  const [customRemoteModels, setCustomRemoteModels] = useState<string[]>([]);
  const [customFetching, setCustomFetching] = useState(false);
  const [customFetchError, setCustomFetchError] = useState<string | null>(null);
  const [failoverStatus, setFailoverStatus] = useState<LlmFailoverStatus | null>(null);
  const [failoverDraft, setFailoverDraft] = useState<LlmFailoverConfig>({
    auto_failover: true,
    failover_in_chat: true,
    attempt_timeout_sec: 35,
    cooldown_sec: 180,
  });
  const [savingFailover, setSavingFailover] = useState(false);
  const [featureRoutes, setFeatureRoutes] = useState<LlmFeatureRouteItem[]>([]);
  const [savingFeatureKey, setSavingFeatureKey] = useState<string | null>(null);
  const [showFeatureRouting, setShowFeatureRouting] = useState(false);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.is_enabled),
    [providers]
  );

  const loadAll = async () => {
    try {
      const [provs, pres, fo, routes] = await Promise.all([
        api.listLlmProviders(),
        api.listLlmPresets(),
        api.getLlmFailover().catch(() => null),
        api.getLlmFeatureRouting().catch(() => [] as LlmFeatureRouteItem[]),
      ]);
      setProviders(provs);
      setPresets(pres);
      if (fo) {
        setFailoverStatus(fo);
        setFailoverDraft(fo.config);
      }
      setFeatureRoutes(routes);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateFeatureRoute = async (
    feature: string,
    patch: { enabled: boolean; provider_id: string | null; model: string | null }
  ) => {
    setSavingFeatureKey(feature);
    try {
      const updated = await api.updateLlmFeatureRouting([
        {
          feature,
          enabled: patch.enabled,
          provider_id: patch.provider_id,
          model: patch.model,
        },
      ]);
      setFeatureRoutes(updated);
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingFeatureKey(null);
    }
  };

  const handleSaveFailover = async (nextCfg?: LlmFailoverConfig) => {
    const payload = nextCfg ?? failoverDraft;
    setSavingFailover(true);
    try {
      const updated = await api.updateLlmFailover(payload);
      setFailoverStatus(updated);
      setFailoverDraft(updated.config);
      setNotice(tx("已更新自动故障切换与超时策略", "Updated auto-failover & timeout settings"));
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingFailover(false);
    }
  };

  const handleResetCooldown = async () => {
    try {
      const updated = await api.resetLlmFailoverCooldown();
      setFailoverStatus(updated);
      setNotice(tx("已重置所有模型的失败冷却状态", "Reset all model cooldown timers"));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const openEditor = (p: LlmProvider, forceOpen = false) => {
    if (!forceOpen && expandedId === p.id) {
      setExpandedId(null);
      setDraft(null);
      return;
    }
    const extra = p.extra || {};
    const qTok = Number(extra.quota_monthly_tokens || 0);
    const qUsd = Number(extra.quota_monthly_usd || 0);
    setExpandedId(p.id);
    setRevealKeyId(null);
    setDraft({
      name: p.name,
      protocol: p.protocol,
      base_url: p.base_url,
      api_key: "",
      clear_api_key: false,
      default_model: p.default_model,
      models: p.models.length > 0 ? p.models : [p.default_model],
      is_enabled: p.is_enabled,
      is_default: p.is_default,
      quota_monthly_tokens: qTok > 0 ? String(qTok) : "",
      quota_monthly_usd: qUsd > 0 ? String(qUsd) : "",
    });
  };

  const handleSaveProvider = async (p: LlmProvider) => {
    if (!draft) return;
    const defaultModel = draft.default_model.trim() || draft.models[0] || p.default_model;
    const models = Array.from(new Set([defaultModel, ...draft.models].filter(Boolean)));
    const nextExtra: Record<string, unknown> = { ...(p.extra || {}) };
    const parsedTok = Math.max(0, Math.floor(Number(draft.quota_monthly_tokens) || 0));
    const parsedUsd = Math.max(0, Number(draft.quota_monthly_usd) || 0);
    if (parsedTok > 0) {
      nextExtra.quota_monthly_tokens = parsedTok;
    } else {
      delete nextExtra.quota_monthly_tokens;
    }
    if (parsedUsd > 0) {
      nextExtra.quota_monthly_usd = parsedUsd;
    } else {
      delete nextExtra.quota_monthly_usd;
    }
    try {
      await api.updateLlmProvider(p.id, {
        name: draft.name.trim() || p.name,
        protocol: draft.protocol,
        base_url: draft.base_url.trim(),
        models,
        default_model: defaultModel,
        api_key: draft.api_key.trim() || undefined,
        clear_api_key: draft.clear_api_key,
        is_enabled: draft.api_key.trim() ? true : draft.is_enabled,
        is_default: draft.is_default,
        extra: nextExtra,
      });
      setNotice(tx(`已保存 ${draft.name} 配置（默认模型：${defaultModel}）`, `Saved ${draft.name} (default: ${defaultModel})`));
      setExpandedId(null);
      setDraft(null);
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickToggle = async (p: LlmProvider) => {
    try {
      await api.updateLlmProvider(p.id, { is_enabled: !p.is_enabled });
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSetDefault = async (p: LlmProvider) => {
    try {
      await api.updateLlmProvider(p.id, { is_default: true, is_enabled: true });
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickSwitchModel = async (p: LlmProvider, newModel: string) => {
    if (!newModel || newModel === p.default_model) return;
    try {
      await api.updateLlmProvider(p.id, { default_model: newModel });
      setNotice(
        tx(`已切换 ${p.name} 默认模型为 ${newModel}`, `Switched ${p.name} default model to ${newModel}`)
      );
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTest = async (p: LlmProvider) => {
    setTestingId(p.id);
    try {
      const modelOverride = expandedId === p.id && draft ? draft.default_model : undefined;
      const res = await api.testLlmProvider(p.id, modelOverride);
      setTestResults((prev) => ({ ...prev, [p.id]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: {
          ok: false,
          provider_id: p.id,
          model: p.default_model,
          latency_ms: 0,
          reply_preview: null,
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleFetchModels = async (p: LlmProvider, autoExpand = false) => {
    if (autoExpand && expandedId !== p.id) {
      openEditor(p, true);
    }
    setFetchingId(p.id);
    setFetchErrorsMap((prev) => ({ ...prev, [p.id]: null }));
    try {
      const useDraft = expandedId === p.id && draft;
      const overrides = useDraft
        ? {
            protocol: draft.protocol,
            base_url: draft.base_url.trim() || undefined,
            api_key: draft.api_key.trim() || undefined,
          }
        : undefined;
      const res = await api.fetchLlmModels(p.id, overrides);
      if (res.ok && res.models.length > 0) {
        setRemoteModelsMap((prev) => ({ ...prev, [p.id]: res.models }));
        setNotice(
          tx(
            `已从 ${p.name} 拉取 ${res.models.length} 个在线模型，请在下方勾选需要的模型并指定默认模型`,
            `Fetched ${res.models.length} models from ${p.name}. Pick your desired models below.`
          )
        );
      } else {
        setFetchErrorsMap((prev) => ({
          ...prev,
          [p.id]: res.error || tx("接口未返回可用模型列表", "Endpoint returned no models"),
        }));
      }
    } catch (err) {
      setFetchErrorsMap((prev) => ({
        ...prev,
        [p.id]: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setFetchingId(null);
    }
  };

  const handleFetchCustomModels = async () => {
    if (!customForm.base_url.trim()) {
      setCustomFetchError(tx("请先填写 Base URL", "Please enter Base URL first"));
      return;
    }
    setCustomFetching(true);
    setCustomFetchError(null);
    try {
      const res = await api.fetchLlmModelsStateless({
        protocol: customForm.protocol,
        base_url: customForm.base_url.trim(),
        api_key: customForm.api_key.trim() || undefined,
      });
      if (res.ok && res.models.length > 0) {
        setCustomRemoteModels(res.models);
        // Auto-select first fetched model if current default is placeholder
        if (!res.models.includes(customForm.default_model)) {
          setCustomForm((prev) => ({
            ...prev,
            default_model: res.models[0],
            models: Array.from(new Set([res.models[0], ...res.models.slice(0, 5)])),
          }));
        }
        setNotice(
          tx(
            `已拉取 ${res.models.length} 个在线模型，请勾选并选择默认模型`,
            `Fetched ${res.models.length} online models. Pick models below.`
          )
        );
      } else {
        setCustomFetchError(res.error || tx("未能拉取到模型列表", "No models returned"));
      }
    } catch (err) {
      setCustomFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      setCustomFetching(false);
    }
  };

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customForm.name.trim() || !customForm.base_url.trim()) return;
    const defaultModel = customForm.default_model.trim() || customForm.models[0] || "gpt-4o-mini";
    const models = Array.from(new Set([defaultModel, ...customForm.models].filter(Boolean)));
    try {
      await api.createLlmProvider({
        name: customForm.name.trim(),
        vendor: customForm.vendor,
        protocol: customForm.protocol,
        base_url: customForm.base_url.trim(),
        models,
        default_model: defaultModel,
        api_key: customForm.api_key.trim() || undefined,
        is_enabled: customForm.is_enabled,
        is_default: customForm.is_default,
      });
      setShowAddCustom(false);
      setCustomRemoteModels([]);
      setCustomFetchError(null);
      setCustomForm({
        name: "",
        vendor: "custom",
        protocol: "openai_compatible",
        base_url: "http://127.0.0.1:11434/v1",
        api_key: "",
        default_model: "qwen2.5:14b",
        models: ["qwen2.5:14b", "llama3.2"],
        is_enabled: true,
        is_default: false,
      });
      setNotice(tx("已添加自定义大模型 API", "Custom LLM API provider added"));
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (p: LlmProvider) => {
    try {
      await api.deleteLlmProvider(p.id);
      if (expandedId === p.id) {
        setExpandedId(null);
        setDraft(null);
      }
      await loadAll();
      onChanged?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section
      id="llm-config-section"
      className="space-y-4 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Cpu className="h-4 w-4 text-indigo-400" />
            {t("llm.sectionTitle")}
          </div>
          <p className="text-xs text-slate-400">{t("llm.sectionSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddCustom((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("llm.addCustom")}
        </button>
      </div>

      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span>{t("llm.securityHint")}</span>
        </div>
        <div className="flex items-start gap-2 text-indigo-300/90">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
          <span>
            {tx(
              "联动生效范围：设为「默认模型」且已启用的配置，除用于 AI 对话外，还将自动赋能「全局收件箱分诊（含微信消息）」、「Obsidian 网页剪藏要点摘要」及「投研快讯催化分析」（未配置或异常时自动降级为本地规则）。",
              "Connected AI features: Your enabled Default provider powers AI Chat AND automatically upgrades Global Inbox triage (incl. WeChat), Obsidian Web Clipper summaries, and Investing catalyst analysis (auto-falls back to local rules if unconfigured)."
            )}
          </span>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-indigo-300/70 hover:text-indigo-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Auto-Failover & Cooldown Policy Card */}
      <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" />
            <span className="font-semibold text-slate-100">
              {tx("超时自动切换（Auto-Failover）", "Auto-Failover on Timeout / Error")}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                failoverDraft.auto_failover
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {failoverDraft.auto_failover ? tx("已开启", "Enabled") : tx("已关闭", "Disabled")}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {failoverStatus?.candidates.some((c) => c.cooled_down) && (
              <button
                type="button"
                onClick={() => void handleResetCooldown()}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
              >
                <RefreshCw className="h-3 w-3" />
                {tx("重置冷却", "Reset Cooldown")}
              </button>
            )}
            <button
              type="button"
              disabled={savingFailover}
              onClick={() => void handleSaveFailover()}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-50"
            >
              <Save className="h-3 w-3" />
              {savingFailover ? tx("保存中...", "Saving...") : tx("保存策略", "Save Policy")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2">
            <input
              type="checkbox"
              checked={failoverDraft.auto_failover}
              onChange={(e) => {
                const next = { ...failoverDraft, auto_failover: e.target.checked };
                setFailoverDraft(next);
                void handleSaveFailover(next);
              }}
              className="accent-indigo-500"
            />
            <span className="text-[11px] text-slate-200">
              {tx("内置 AI 场景自动切备用模型", "Failover in built-in AI tasks")}
            </span>
          </label>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2">
            <input
              type="checkbox"
              checked={failoverDraft.failover_in_chat}
              onChange={(e) => {
                const next = { ...failoverDraft, failover_in_chat: e.target.checked };
                setFailoverDraft(next);
                void handleSaveFailover(next);
              }}
              className="accent-indigo-500"
            />
            <span className="text-[11px] text-slate-200">
              {tx("AI 对话首字超时自动切换", "Pre-stream failover in AI Chat")}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-400">
              {tx("单次超时(秒)", "Attempt timeout(s)")}
            </span>
            <input
              type="number"
              min={10}
              max={120}
              value={failoverDraft.attempt_timeout_sec}
              onChange={(e) =>
                setFailoverDraft((prev) => ({
                  ...prev,
                  attempt_timeout_sec: Math.max(10, Math.min(120, Number(e.target.value) || 35)),
                }))
              }
              className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-400">
              {tx("失败冷却(秒)", "Cooldown(s)")}
            </span>
            <input
              type="number"
              min={30}
              max={900}
              value={failoverDraft.cooldown_sec}
              onChange={(e) =>
                setFailoverDraft((prev) => ({
                  ...prev,
                  cooldown_sec: Math.max(30, Math.min(900, Number(e.target.value) || 180)),
                }))
              }
              className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>
        </div>

        {failoverStatus && failoverStatus.candidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
            <span className="text-slate-400">{tx("当前候选切换顺序：", "Failover order:")}</span>
            {failoverStatus.candidates.map((cand, idx) => (
              <span
                key={`${cand.provider_id || "env"}-${cand.model}`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                  cand.cooled_down
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                    : idx === 0
                      ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                      : "border-slate-700 bg-slate-900 text-slate-300"
                }`}
              >
                <span className="text-slate-500">#{idx + 1}</span>
                <span>
                  {cand.provider_name}/{cand.model}
                </span>
                {cand.is_alternate_model && (
                  <span className="rounded bg-slate-800 px-1 text-[9px] text-slate-400">
                    {tx("同源备用", "alt")}
                  </span>
                )}
                {cand.cooled_down && (
                  <span className="text-[9px] text-amber-300">
                    ({tx("冷却中", "cool")} {cand.cooldown_remaining_sec}s)
                  </span>
                )}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Per-Module AI Empowerment Model Selector & Toggle (Collapsed by default) */}
      {featureRoutes.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
          <button
            type="button"
            onClick={() => setShowFeatureRouting((prev) => !prev)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              {showFeatureRouting ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
              <Sparkles className="h-4 w-4 text-indigo-400" />
              <span className="font-semibold text-slate-100">
                {tx("AI 自动赋能模块配置（自由选模型 / 可不开启）", "AI Module Model Routing & Toggles")}
              </span>
              <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                {tx(
                  `已开启 ${featureRoutes.filter((r) => r.enabled).length} / ${featureRoutes.length}`,
                  `${featureRoutes.filter((r) => r.enabled).length} / ${featureRoutes.length} On`
                )}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {showFeatureRouting
                ? tx("收起配置", "Collapse")
                : tx("点击展开各场景开关与模型绑定", "Expand to configure")}
            </span>
          </button>

          {showFeatureRouting && (
            <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3">
              <div className="text-[11px] text-slate-400">
                {tx(
                  "每个场景可独立关闭，或指定任意已启用的大模型",
                  "Toggle each module independently or bind any enabled model"
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {featureRoutes.map((route) => {
                  const selectValue =
                    route.provider_id && route.model
                      ? `${route.provider_id}::${route.model}`
                      : "__default__";
                  const isBusy = savingFeatureKey === route.feature;
                  return (
                    <div
                      key={route.feature}
                      className={`flex flex-col justify-between gap-2 rounded-lg border p-2.5 transition ${
                        route.enabled
                          ? "border-slate-800 bg-slate-900/70"
                          : "border-slate-800/60 bg-slate-950/50 opacity-75"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100">
                            {tx(route.name_zh, route.name_en)}
                          </div>
                          <div className="mt-0.5 text-[10px] leading-relaxed text-slate-400">
                            {tx(route.desc_zh, route.desc_en)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleUpdateFeatureRoute(route.feature, {
                              enabled: !route.enabled,
                              provider_id: route.provider_id,
                              model: route.model,
                            })
                          }
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium transition disabled:opacity-50 ${
                            route.enabled
                              ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                              : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                          }`}
                        >
                          {route.enabled ? tx("已开启", "On") : tx("不开启", "Off")}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          disabled={!route.enabled || isBusy}
                          value={selectValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === "__default__") {
                              void handleUpdateFeatureRoute(route.feature, {
                                enabled: route.enabled,
                                provider_id: null,
                                model: null,
                              });
                            } else {
                              const [provId, ...modelParts] = val.split("::");
                              const modelName = modelParts.join("::");
                              void handleUpdateFeatureRoute(route.feature, {
                                enabled: route.enabled,
                                provider_id: provId || null,
                                model: modelName || null,
                              });
                            }
                          }}
                          className="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 outline-none focus:border-indigo-500 disabled:opacity-45"
                        >
                          <option value="__default__">
                            {tx("跟随全局默认模型", "Follow Global Default")}
                            {route.effective_mode === "default" && route.effective_model
                              ? ` (${route.effective_provider_name} · ${route.effective_model})`
                              : ""}
                          </option>
                          {enabledProviders.map((prov) => (
                            <optgroup key={prov.id} label={prov.name}>
                              {prov.models.map((m) => (
                                <option key={`${prov.id}::${m}`} value={`${prov.id}::${m}`}>
                                  {prov.name} · {m}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add Custom API Form */}
      {showAddCustom && (
        <form
          onSubmit={handleCreateCustom}
          className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-950/80 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-100">{t("llm.customTitle")}</div>
              <p className="text-[11px] text-slate-400">{t("llm.customPresetHint")}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CUSTOM_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setCustomRemoteModels([]);
                    setCustomFetchError(null);
                    setCustomForm((prev) => ({
                      ...prev,
                      name: tpl.name,
                      protocol: tpl.protocol,
                      base_url: tpl.base_url,
                      models: tpl.models,
                      default_model: tpl.default_model,
                    }));
                  }}
                  className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-300"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">{t("llm.name")}</span>
              <input
                required
                value={customForm.name}
                onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                placeholder="e.g. Local Ollama / OpenRouter / OneAPI"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">{t("llm.protocol")}</span>
              <select
                value={customForm.protocol}
                onChange={(e) =>
                  setCustomForm({ ...customForm, protocol: e.target.value as LlmProtocol })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              >
                <option value="openai_compatible">{t("llm.protocolOpenai")}</option>
                <option value="anthropic">{t("llm.protocolAnthropic")}</option>
                <option value="gemini">{t("llm.protocolGemini")}</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">{t("llm.baseUrl")}</span>
              <input
                required
                value={customForm.base_url}
                onChange={(e) => setCustomForm({ ...customForm, base_url: e.target.value })}
                placeholder="https://api.example.com/v1"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">{t("llm.apiKey")}</span>
              <input
                type="password"
                value={customForm.api_key}
                onChange={(e) => setCustomForm({ ...customForm, api_key: e.target.value })}
                placeholder="sk-... (Ollama local can be empty)"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
          </div>

          <InteractiveModelPicker
            selectedModels={customForm.models}
            defaultModel={customForm.default_model}
            remoteModels={customRemoteModels}
            fetching={customFetching}
            fetchError={customFetchError}
            onFetch={() => void handleFetchCustomModels()}
            onChangeSelected={(models) => setCustomForm((prev) => ({ ...prev, models }))}
            onChangeDefault={(default_model) =>
              setCustomForm((prev) => ({ ...prev, default_model }))
            }
          />

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAddCustom(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              {t("llm.cancel")}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <Save className="h-3.5 w-3.5" />
              {t("llm.create")}
            </button>
          </div>
        </form>
      )}

      {/* Provider Cards Grid */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {providers.map((p) => {
          const badge = VENDOR_BADGE[p.vendor] ?? VENDOR_BADGE.custom;
          const isOpen = expandedId === p.id;
          const testRes = testResults[p.id];
          const preset = presets.find((x) => x.vendor === p.vendor);
          const consoleLink = resolveProviderConsoleLink(p, preset);
          const remoteModels = remoteModelsMap[p.id] || [];
          const fetchErr = fetchErrorsMap[p.id] || null;

          return (
            <div
              key={p.id}
              className={`rounded-xl border p-3.5 transition ${
                p.is_default
                  ? "border-indigo-500/60 bg-slate-950/75"
                  : p.is_enabled
                    ? "border-emerald-500/35 bg-slate-950/60"
                    : "border-slate-800 bg-slate-950/45"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-100">{p.name}</span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.color}`}
                    >
                      {badge.label}
                    </span>
                    {p.is_default && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                        <Star className="h-2.5 w-2.5" />
                        {t("llm.defaultBadge")}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    {!isOpen && p.models.length > 1 ? (
                      <select
                        value={p.default_model}
                        onChange={(e) => void handleQuickSwitchModel(p, e.target.value)}
                        title={tx("快速切换默认模型", "Quickly switch default model")}
                        className="max-w-[200px] rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-200 outline-none hover:border-indigo-500/50 focus:border-indigo-500"
                      >
                        {p.models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-mono text-slate-300">{p.default_model}</span>
                    )}
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <KeyRound className="h-3 w-3 text-slate-500" />
                      {p.has_api_key ? (
                        <span className="font-mono text-emerald-400">{p.api_key_masked}</span>
                      ) : (
                        <span className="text-slate-500">{t("llm.keyMissing")}</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleQuickToggle(p)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                      p.is_enabled
                        ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                        : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    }`}
                  >
                    {p.is_enabled ? t("llm.enabled") : t("llm.disabled")}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditor(p)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-indigo-500/50"
                  >
                    {isOpen ? t("llm.close") : t("llm.configure")}
                  </button>
                </div>
              </div>

              {/* Compact Quick Actions Row */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={testingId === p.id}
                  onClick={() => void handleTest(p)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300 disabled:opacity-50"
                >
                  <Zap className="h-3 w-3 text-amber-400" />
                  {testingId === p.id ? t("llm.testing") : t("llm.testConn")}
                </button>
                <button
                  type="button"
                  disabled={fetchingId === p.id}
                  onClick={() => void handleFetchModels(p, true)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300 disabled:opacity-50"
                >
                  <Download className="h-3 w-3 text-indigo-400" />
                  {fetchingId === p.id ? t("llm.fetching") : tx("拉取选模型", "Pick Models")}
                </button>
                {consoleLink && (
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(consoleLink.url)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-sky-300 hover:border-sky-500/40 hover:bg-sky-500/10"
                    title={consoleLink.url}
                  >
                    <ExternalLink className="h-3 w-3" />
                    {consoleLink.isOfficialPortal
                      ? tx("前往官网开通", "Get API Key")
                      : tx("打开服务页", "Open Endpoint")}
                  </button>
                )}
                {!p.is_default && p.is_enabled && (
                  <button
                    type="button"
                    onClick={() => void handleSetDefault(p)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300"
                  >
                    <Sparkles className="h-3 w-3 text-indigo-400" />
                    {t("llm.setDefault")}
                  </button>
                )}
                <span className="ml-auto truncate font-mono text-[10px] text-slate-500">
                  {p.models.length} {tx("个模型", "models")}
                </span>
              </div>

              {/* Live Test Result */}
              {testRes && (
                <div
                  className={`mt-2 flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    testRes.ok
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {testRes.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <div className="min-w-0 break-all">
                    {testRes.ok
                      ? `${testRes.model} · ${testRes.latency_ms}ms · ${testRes.reply_preview}`
                      : testRes.error}
                  </div>
                </div>
              )}

              {/* Expanded Editor */}
              {isOpen && draft && (
                <div className="mt-3 space-y-3 border-t border-slate-800 pt-3 text-xs">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">{t("llm.name")}</span>
                      <input
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">{t("llm.protocol")}</span>
                      <select
                        value={draft.protocol}
                        onChange={(e) =>
                          setDraft({ ...draft, protocol: e.target.value as LlmProtocol })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                      >
                        <option value="openai_compatible">{t("llm.protocolOpenai")}</option>
                        <option value="anthropic">{t("llm.protocolAnthropic")}</option>
                        <option value="gemini">{t("llm.protocolGemini")}</option>
                      </select>
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">{t("llm.baseUrl")}</span>
                    <input
                      value={draft.base_url}
                      onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                    />
                  </label>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">{t("llm.apiKey")}</span>
                      <div className="flex items-center gap-2.5">
                        {consoleLink && (
                          <button
                            type="button"
                            onClick={() => void openExternalUrl(consoleLink.url)}
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-400 hover:text-sky-300"
                            title={consoleLink.url}
                          >
                            <ExternalLink className="h-3 w-3" />
                            {consoleLink.isOfficialPortal
                              ? tx("前往官网申请 API Key", "Get API Key on Official Site")
                              : tx("打开服务端点", "Open Endpoint")}
                          </button>
                        )}
                        {p.has_api_key && (
                          <label className="inline-flex items-center gap-1 text-[10px] text-rose-300">
                            <input
                              type="checkbox"
                              checked={draft.clear_api_key}
                              onChange={(e) =>
                                setDraft({ ...draft, clear_api_key: e.target.checked })
                              }
                            />
                            {t("llm.clearKey")}
                          </label>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type={revealKeyId === p.id ? "text" : "password"}
                        value={draft.api_key}
                        onChange={(e) =>
                          setDraft({ ...draft, api_key: e.target.value, clear_api_key: false })
                        }
                        placeholder={
                          p.api_key_masked || preset?.api_key_placeholder || "sk-..."
                        }
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setRevealKeyId(revealKeyId === p.id ? null : p.id)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 text-slate-400 hover:text-slate-200"
                        aria-label="Toggle API key visibility"
                      >
                        {revealKeyId === p.id ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Interactive Online Model Fetch + Picker */}
                  <InteractiveModelPicker
                    selectedModels={draft.models}
                    defaultModel={draft.default_model}
                    remoteModels={remoteModels}
                    fetching={fetchingId === p.id}
                    fetchError={fetchErr}
                    onFetch={() => void handleFetchModels(p, false)}
                    onChangeSelected={(models) => setDraft({ ...draft, models })}
                    onChangeDefault={(default_model) => setDraft({ ...draft, default_model })}
                  />

                  {/* Optional Per-Provider Monthly Quota */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">
                        {tx("单厂商月度 Token 额度（选填）", "Provider Monthly Token Quota (opt)")}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={10000}
                        value={draft.quota_monthly_tokens}
                        onChange={(e) =>
                          setDraft({ ...draft, quota_monthly_tokens: e.target.value })
                        }
                        placeholder={tx("留空表示不限，如 5000000", "0 / blank = unlimited")}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">
                        {tx("单厂商月度预算 USD（选填）", "Provider Monthly Budget USD (opt)")}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={draft.quota_monthly_usd}
                        onChange={(e) =>
                          setDraft({ ...draft, quota_monthly_usd: e.target.value })
                        }
                        placeholder={tx("留空表示不限，如 20", "0 / blank = unlimited")}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-3 text-[11px] text-slate-300">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={draft.is_enabled}
                          onChange={(e) => setDraft({ ...draft, is_enabled: e.target.checked })}
                        />
                        {t("llm.enabled")}
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={draft.is_default}
                          onChange={(e) => setDraft({ ...draft, is_default: e.target.checked })}
                        />
                        {t("llm.setDefault")}
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {p.vendor === "custom" && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3 w-3" />
                          {t("llm.delete")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSaveProvider(p)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                      >
                        <Save className="h-3 w-3" />
                        {t("llm.save")}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
