import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Brain,
  Clock,
  Pin,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  EmbeddingConfig,
  HybridSearchResultItem,
  LlmProvider,
  MemoryCategory,
  MemoryEpisode,
  UserMemory,
} from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  refreshSignal?: number;
}

const CATEGORIES: Array<{ id: "all" | MemoryCategory; zh: string; en: string }> = [
  { id: "all", zh: "全部", en: "All" },
  { id: "profile", zh: "画像", en: "Profile" },
  { id: "preference", zh: "偏好", en: "Preference" },
  { id: "rule", zh: "规则", en: "Rule" },
  { id: "fact", zh: "事实", en: "Fact" },
];

export function MemoryDrawer({ open, onClose, refreshSignal }: Props) {
  const { tx } = useI18n();
  const [activeTab, setActiveTab] = useState<"longterm" | "episodes" | "hybrid">("longterm");
  const [items, setItems] = useState<UserMemory[]>([]);
  const [episodes, setEpisodes] = useState<MemoryEpisode[]>([]);
  const [hybridQuery, setHybridQuery] = useState("");
  const [hybridResults, setHybridResults] = useState<HybridSearchResultItem[]>([]);
  const [hybridUsedVector, setHybridUsedVector] = useState(false);
  const [searchingHybrid, setSearchingHybrid] = useState(false);

  const [embConfig, setEmbConfig] = useState<EmbeddingConfig | null>(null);
  const [embProviders, setEmbProviders] = useState<LlmProvider[]>([]);
  const [embEnabled, setEmbEnabled] = useState(false);
  const [embProviderId, setEmbProviderId] = useState("");
  const [embModel, setEmbModel] = useState("text-embedding-3-small");
  const [savingEmb, setSavingEmb] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  const [loading, setLoading] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<"all" | MemoryCategory>("all");
  const [searchText, setSearchText] = useState("");
  const [draftCategory, setDraftCategory] = useState<MemoryCategory>("preference");
  const [draftContent, setDraftContent] = useState("");
  const [draftImportance, setDraftImportance] = useState(4);
  const [draftPinned, setDraftPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listMemories({
        category: categoryFilter === "all" ? undefined : categoryFilter,
        q: searchText.trim() || undefined,
      });
      setItems(list);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, searchText]);

  const loadEpisodes = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listMemoryEpisodes();
      setEpisodes(list);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEmbeddingSettings = useCallback(async () => {
    try {
      const [cfg, provs] = await Promise.all([
        api.getEmbeddingConfig(),
        api.listLlmProviders(),
      ]);
      const eligible = provs.filter(
        (p) => p.is_enabled && (p.protocol === "openai_compatible" || p.protocol === "gemini")
      );
      setEmbProviders(eligible);
      setEmbConfig(cfg);
      setEmbEnabled(cfg.enabled);
      setEmbProviderId(cfg.provider_id || eligible[0]?.id || "");
      setEmbModel(cfg.model || "text-embedding-3-small");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    if (activeTab === "longterm") void loadMemories();
    else if (activeTab === "episodes") void loadEpisodes();
    else if (activeTab === "hybrid") void loadEmbeddingSettings();
  }, [open, activeTab, loadMemories, loadEpisodes, loadEmbeddingSettings, refreshSignal]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftContent.trim() || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await api.createMemory({
        category: draftCategory,
        content: draftContent.trim(),
        importance: draftImportance,
        pinned: draftPinned,
      });
      setDraftContent("");
      setDraftPinned(false);
      await loadMemories();
      setFeedback(tx("已保存到长期记忆", "Saved to long-term memory"));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async (m: UserMemory) => {
    try {
      const updated = await api.updateMemory(m.id, { pinned: !m.pinned });
      setItems((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.importance - a.importance)
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteMemory(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteEpisode = async (id: string) => {
    try {
      await api.deleteMemoryEpisode(id);
      setEpisodes((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleHybridSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hybridQuery.trim() || searchingHybrid) return;
    setSearchingHybrid(true);
    setFeedback(null);
    try {
      const res = await api.hybridSearchMemories(hybridQuery.trim(), 12);
      setHybridResults(res.results);
      setHybridUsedVector(res.used_vector);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSearchingHybrid(false);
    }
  };

  const handleSaveEmbeddingConfig = async () => {
    setSavingEmb(true);
    setFeedback(null);
    try {
      const saved = await api.updateEmbeddingConfig({
        enabled: embEnabled,
        provider_id: embProviderId || null,
        model: embModel.trim() || null,
      });
      setEmbConfig(saved);
      setFeedback(
        saved.enabled
          ? tx("已启用并保存 Embedding 向量检索配置", "Embedding vector search config saved")
          : tx("已关闭向量检索（将使用纯 FTS5 全文检索）", "Vector search disabled (FTS5 mode)")
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEmb(false);
    }
  };

  const handleReindexVectors = async () => {
    setReindexing(true);
    setFeedback(null);
    try {
      const res = await api.reindexMemoryVectors();
      await loadEmbeddingSettings();
      setFeedback(
        tx(
          `向量索引重建完成，共更新 ${res.indexed} 条向量`,
          `Reindexed ${res.indexed} memory/episode vector(s)`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setReindexing(false);
    }
  };

  const handleSyncObsidian = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.syncMemoriesObsidian();
      setFeedback(
        tx(
          `已同步 ${res.memory_count} 条记忆到 Obsidian：${res.rel_path}`,
          `Synced ${res.memory_count} memories to Obsidian: ${res.rel_path}`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          paddingTop: "env(safe-area-inset-top, 0px)",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
        className="flex h-full w-full max-w-lg flex-col border-l border-slate-800 bg-slate-950 text-xs text-slate-200 shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3 py-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-200 active:scale-95 md:hidden"
              aria-label={tx("返回", "Back")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{tx("返回", "Back")}</span>
            </button>
            <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 sm:flex">
              <Brain className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-100">
                {tx("三层个人记忆中心", "Personal Memory Center")}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {tx(
                  "长期画像偏好 · 中期情景摘要 · 混合语义检索",
                  "Long-term Profile · Episodic Summaries · Hybrid Retrieval"
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncObsidian()}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              title={tx("导出同步至 Obsidian Hyperman/Memory.md", "Sync to Obsidian Memory.md")}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {syncing ? tx("同步中...", "Syncing...") : tx("同步 Obsidian", "Sync Obsidian")}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={tx("关闭", "Close")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-800 bg-slate-950 px-3.5 py-2">
          <button
            type="button"
            onClick={() => setActiveTab("longterm")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
              activeTab === "longterm"
                ? "bg-indigo-600/25 text-indigo-300"
                : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
            }`}
          >
            <Brain className="h-3.5 w-3.5" />
            {tx("长期记忆", "Long-Term")}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("episodes")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
              activeTab === "episodes"
                ? "bg-indigo-600/25 text-indigo-300"
                : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            {tx("中期情景", "Episodes")}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("hybrid")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
              activeTab === "hybrid"
                ? "bg-indigo-600/25 text-indigo-300"
                : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {tx("混合检索", "Hybrid Search")}
          </button>
        </div>

        {feedback && (
          <div className="mx-3.5 mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
            <span className="break-all">{feedback}</span>
            <button type="button" onClick={() => setFeedback(null)} className="text-slate-400">
              ✕
            </button>
          </div>
        )}

        {activeTab === "longterm" && (
          <>
            <form
              onSubmit={handleAdd}
              className="space-y-2 border-b border-slate-800 bg-slate-900/40 p-3.5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as MemoryCategory)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="profile">{tx("个人/家庭画像", "Profile")}</option>
                  <option value="preference">{tx("偏好与习惯", "Preference")}</option>
                  <option value="rule">{tx("交互规则", "Rule")}</option>
                  <option value="fact">{tx("长期事实", "Fact")}</option>
                </select>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <span>{tx("重要性", "Importance")}</span>
                  <select
                    value={draftImportance}
                    onChange={(e) => setDraftImportance(Number(e.target.value))}
                    className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-100"
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {n}/5
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={draftPinned}
                    onChange={(e) => setDraftPinned(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  {tx("置顶核心记忆", "Pin Core")}
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  placeholder={tx(
                    "例如：回复优先给结论再展开；孩子目前小学五年级数学偏弱…",
                    "e.g. Prefer concise answers first; child is in Grade 5..."
                  )}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={!draftContent.trim() || saving}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tx("添加", "Add")}
                </button>
              </div>
            </form>

            <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center gap-1">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategoryFilter(c.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] transition ${
                      categoryFilter === c.id
                        ? "bg-indigo-600/25 font-medium text-indigo-300"
                        : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                    }`}
                  >
                    {tx(c.zh, c.en)}
                  </button>
                ))}
              </div>
              <div className="relative ml-auto min-w-[140px] flex-1 sm:max-w-[180px]">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={tx("搜索记忆...", "Search...")}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1 pl-7 pr-2 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {loading ? (
                <div className="py-10 text-center text-slate-500">
                  {tx("加载中...", "Loading...")}
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
                  {tx(
                    "暂无长期记忆。你可以手动添加，或在智能体对话中直接说「记住我偏好…」。",
                    "No memories yet. Add one above or ask the Agent to remember a preference."
                  )}
                </div>
              ) : (
                items.map((m) => (
                  <div
                    key={m.id}
                    className={`space-y-1.5 rounded-xl border p-3 transition ${
                      m.pinned
                        ? "border-indigo-500/45 bg-indigo-500/10"
                        : "border-slate-800 bg-slate-900/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-100">
                        {m.content}
                      </p>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(m)}
                          className={`rounded p-1 transition ${
                            m.pinned
                              ? "bg-indigo-500/25 text-indigo-300"
                              : "text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                          }`}
                          title={m.pinned ? tx("取消置顶", "Unpin") : tx("置顶核心记忆", "Pin Core")}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(m.id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                          title={tx("删除记忆", "Delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                      <span className="rounded border border-slate-700 bg-slate-950/70 px-1.5 py-0.5 font-mono uppercase">
                        {m.category}
                      </span>
                      <span className="font-mono text-indigo-300">P{m.importance}</span>
                      {m.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-slate-800/80 px-1.5 py-0.5 text-slate-300"
                        >
                          #{tag}
                        </span>
                      ))}
                      <span className="ml-auto font-mono text-slate-500">
                        {m.updated_at.slice(0, 10)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === "episodes" && (
          <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
            {loading ? (
              <div className="py-10 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
            ) : episodes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
                {tx(
                  "暂无中期情景摘要。长对话触发上下文压缩时会自动沉淀于此。",
                  "No episodic summaries yet. Compacting long chats records them automatically."
                )}
              </div>
            ) : (
              episodes.map((ep) => (
                <div
                  key={ep.id}
                  className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-100">{ep.title}</div>
                      <div className="font-mono text-[10px] text-slate-500">{ep.period_date}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteEpisode(ep.id)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-300">
                    {ep.summary}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "hybrid" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Embedding Vector Config Card */}
            <div className="space-y-2 border-b border-slate-800 bg-slate-900/55 p-3.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-200">
                  <input
                    type="checkbox"
                    checked={embEnabled}
                    onChange={(e) => setEmbEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  {tx("启用 Embedding 向量混合检索 (RRF)", "Enable Embedding Hybrid Search (RRF)")}
                </label>
                <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {tx("已索引", "Vectors")}: {embConfig?.indexed_vectors ?? 0}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={embProviderId}
                  onChange={(e) => setEmbProviderId(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                >
                  {embProviders.length === 0 ? (
                    <option value="">
                      {tx("请先启用 OpenAI 兼容或 Gemini 提供商", "Enable OpenAI-compatible/Gemini first")}
                    </option>
                  ) : (
                    embProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.protocol})
                      </option>
                    ))
                  )}
                </select>
                <input
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder="text-embedding-3-small / bge-m3"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {["text-embedding-3-small", "bge-m3", "nomic-embed-text", "text-embedding-004"].map(
                  (preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setEmbModel(preset)}
                      className="rounded border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:border-indigo-500/40 hover:text-indigo-300"
                    >
                      {preset}
                    </button>
                  )
                )}
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingEmb}
                    onClick={() => void handleSaveEmbeddingConfig()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Save className="h-3 w-3" />
                    {savingEmb ? tx("保存中...", "Saving...") : tx("保存配置", "Save")}
                  </button>
                  <button
                    type="button"
                    disabled={reindexing || !embConfig?.enabled}
                    onClick={() => void handleReindexVectors()}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-45"
                    title={tx(
                      "为全部长期记忆和情景摘要生成/刷新向量索引",
                      "Build/refresh vectors for all memories & episodes"
                    )}
                  >
                    <RefreshCw className={`h-3 w-3 ${reindexing ? "animate-spin" : ""}`} />
                    {reindexing ? tx("索引中...", "Indexing...") : tx("重建索引", "Reindex")}
                  </button>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleHybridSearch}
              className="flex gap-2 border-b border-slate-800 bg-slate-900/40 p-3.5"
            >
              <input
                value={hybridQuery}
                onChange={(e) => setHybridQuery(e.target.value)}
                placeholder={tx(
                  "跨长期记忆、情景摘要与 Obsidian 笔记混合检索…",
                  "Hybrid search across Memories, Episodes & Obsidian..."
                )}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={!hybridQuery.trim() || searchingHybrid}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
              >
                <Search className="h-3.5 w-3.5" />
                {searchingHybrid ? tx("检索中...", "Searching...") : tx("检索", "Search")}
              </button>
            </form>
            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {hybridResults.length > 0 && (
                <div className="text-[10px] text-slate-400">
                  {hybridUsedVector
                    ? tx("已启用 FTS5 + 向量 RRF 混合排序", "FTS5 + Vector RRF Hybrid Ranking")
                    : tx(
                        "当前为纯 FTS5 全文检索（配置 Embedding 模型后自动启用向量融合）",
                        "FTS5 Full-Text mode (configure an Embedding model to enable vector fusion)"
                      )}
                </div>
              )}
              {hybridResults.map((r) => (
                <div
                  key={`${r.entity_type}:${r.entity_id}`}
                  className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="rounded border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-indigo-300">
                      {r.entity_type}
                    </span>
                    <span className="truncate font-medium text-slate-100">{r.title}</span>
                    <span className="ml-auto rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                      {r.retrieval_mode} · {r.score.toFixed(4)}
                    </span>
                  </div>
                  <p className="line-clamp-3 text-[11px] leading-relaxed text-slate-400">
                    {r.snippet}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
