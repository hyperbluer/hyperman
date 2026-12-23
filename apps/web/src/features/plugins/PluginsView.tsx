import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Brain,
  Clock,
  Globe,
  Mic,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  ChatToolInfo,
  EmbeddingConfig,
  HybridSearchResultItem,
  LlmProvider,
  McpServerItem,
  McpTransport,
  MemoryCategory,
  MemoryEpisode,
  PersonalSkill,
  SpeechConfig,
  UserMemory,
  WebSearchConfig,
  WebSearchProviderId,
  WebSearchTestResult,
} from "@/lib/types";

export type PluginTab = "mcp" | "skills" | "memory" | "search" | "speech";

interface Props {
  refreshSignal: number;
  initialTab?: PluginTab;
}

const SKILL_CATEGORIES: Array<{ id: string; zh: string; en: string }> = [
  { id: "work", zh: "效率办公", en: "Work" },
  { id: "investing", zh: "投资研究", en: "Investing" },
  { id: "research", zh: "深度调研", en: "Research" },
  { id: "dev", zh: "AI 编程", en: "Coding" },
  { id: "study", zh: "K12 学习", en: "Study" },
  { id: "general", zh: "通用", en: "General" },
];

const MEMORY_CATEGORIES: Array<{ id: "all" | MemoryCategory; zh: string; en: string }> = [
  { id: "all", zh: "全部", en: "All" },
  { id: "profile", zh: "画像", en: "Profile" },
  { id: "preference", zh: "偏好", en: "Preference" },
  { id: "rule", zh: "规则", en: "Rule" },
  { id: "fact", zh: "事实", en: "Fact" },
];

export function PluginsView({ refreshSignal, initialTab }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<PluginTab>(initialTab || "mcp");
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // --- Tab 1: MCP & Tools ---
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [tools, setTools] = useState<ChatToolInfo[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpSearch, setMcpSearch] = useState("");
  const [toolSearch, setToolSearch] = useState("");
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgsText, setMcpArgsText] = useState("-y @modelcontextprotocol/server-filesystem /tmp");
  const [mcpUrl, setMcpUrl] = useState("http://127.0.0.1:8080/mcp");
  const [mcpToolMode, setMcpToolMode] = useState<"read" | "write">("write");
  const [creatingMcp, setCreatingMcp] = useState(false);

  // --- Tab 2: Skills ---
  const [skills, setSkills] = useState<PersonalSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillSearch, setSkillSearch] = useState("");
  const [skillCatFilter, setSkillCatFilter] = useState<string>("all");
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState("");
  const [skillSlug, setSkillSlug] = useState("");
  const [skillCategory, setSkillCategory] = useState("work");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillTemplate, setSkillTemplate] = useState("");
  const [savingSkill, setSavingSkill] = useState(false);
  const [syncingSkills, setSyncingSkills] = useState(false);

  // --- Tab 3: Memory ---
  const [memSubTab, setMemSubTab] = useState<"longterm" | "episodes" | "hybrid">("longterm");
  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [episodes, setEpisodes] = useState<MemoryEpisode[]>([]);
  const [memLoading, setMemLoading] = useState(false);
  const [memCatFilter, setMemCatFilter] = useState<"all" | MemoryCategory>("all");
  const [memSearch, setMemSearch] = useState("");
  const [draftMemCat, setDraftMemCat] = useState<MemoryCategory>("preference");
  const [draftMemContent, setDraftMemContent] = useState("");
  const [draftMemImportance, setDraftMemImportance] = useState(4);
  const [draftMemPinned, setDraftMemPinned] = useState(false);
  const [savingMem, setSavingMem] = useState(false);
  const [syncingMem, setSyncingMem] = useState(false);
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
  const [reindexingEmb, setReindexingEmb] = useState(false);

  // --- Tab 4: Web Search ---
  const [searchCfg, setSearchCfg] = useState<WebSearchConfig | null>(null);
  const [searchProvider, setSearchProvider] = useState<WebSearchProviderId>("auto");
  const [searxngUrl, setSearxngUrl] = useState("");
  const [maxResults, setMaxResults] = useState(5);
  const [baiduKey, setBaiduKey] = useState("");
  const [bochaKey, setBochaKey] = useState("");
  const [zhipuKey, setZhipuKey] = useState("");
  const [tavilyKey, setTavilyKey] = useState("");
  const [braveKey, setBraveKey] = useState("");
  const [savingSearch, setSavingSearch] = useState(false);
  const [testQuery, setTestQuery] = useState("Hyperman AI");
  const [testingSearch, setTestingSearch] = useState(false);
  const [testResult, setTestResult] = useState<WebSearchTestResult | null>(null);

  // --- Tab 5: Voice STT ---
  const [speechCfg, setSpeechCfg] = useState<SpeechConfig | null>(null);
  const [speechMode, setSpeechMode] = useState<"auto" | "openai_whisper" | "local_whisper">("auto");
  const [speechApiBase, setSpeechApiBase] = useState("");
  const [speechModel, setSpeechModel] = useState("whisper-1");
  const [speechLang, setSpeechLang] = useState("zh");
  const [speechApiKey, setSpeechApiKey] = useState("");
  const [savingSpeech, setSavingSpeech] = useState(false);

  // Loaders
  const loadMcp = useCallback(async () => {
    setMcpLoading(true);
    try {
      const [srvList, toolList] = await Promise.all([api.listMcpServers(), api.listChatTools()]);
      setServers(srvList);
      setTools(toolList);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpLoading(false);
    }
  }, []);

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      setSkills(await api.listSkills());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillsLoading(false);
    }
  }, []);

  const loadMemories = useCallback(async () => {
    setMemLoading(true);
    try {
      const list = await api.listMemories({
        category: memCatFilter === "all" ? undefined : memCatFilter,
        q: memSearch.trim() || undefined,
      });
      setMemories(list);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setMemLoading(false);
    }
  }, [memCatFilter, memSearch]);

  const loadEpisodes = useCallback(async () => {
    setMemLoading(true);
    try {
      setEpisodes(await api.listMemoryEpisodes());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setMemLoading(false);
    }
  }, []);

  const loadEmbeddingSettings = useCallback(async () => {
    try {
      const [cfg, provs] = await Promise.all([api.getEmbeddingConfig(), api.listLlmProviders()]);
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

  const loadWebSearch = useCallback(async () => {
    try {
      const wsCfg = await api.getWebSearchConfig();
      setSearchCfg(wsCfg);
      setSearchProvider(wsCfg.provider);
      setSearxngUrl(wsCfg.searxng_url || "");
      setMaxResults(wsCfg.max_results || 5);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadSpeech = useCallback(async () => {
    try {
      const sttCfg = await api.getSpeechConfig();
      setSpeechCfg(sttCfg);
      setSpeechMode(sttCfg.mode);
      setSpeechApiBase(sttCfg.api_base || "");
      setSpeechModel(sttCfg.model || "whisper-1");
      setSpeechLang(sttCfg.language || "zh");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (tab === "mcp") void loadMcp();
    else if (tab === "skills") void loadSkills();
    else if (tab === "memory") {
      if (memSubTab === "longterm") void loadMemories();
      else if (memSubTab === "episodes") void loadEpisodes();
      else void loadEmbeddingSettings();
    } else if (tab === "search") void loadWebSearch();
    else if (tab === "speech") void loadSpeech();
  }, [
    tab,
    memSubTab,
    refreshSignal,
    loadMcp,
    loadSkills,
    loadMemories,
    loadEpisodes,
    loadEmbeddingSettings,
    loadWebSearch,
    loadSpeech,
  ]);

  // --- MCP Handlers ---
  const filteredServers = useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    if (!q) return servers;
    const tokens = q.split(/\s+/).filter(Boolean);
    return servers.filter((srv) => {
      const hay = [
        srv.name,
        srv.slug,
        srv.transport,
        srv.url || "",
        srv.command || "",
        ...(srv.args || []),
        ...srv.tools.map((t) => `${t.name} ${t.description}`),
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [servers, mcpSearch]);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    const tokens = q.split(/\s+/).filter(Boolean);
    return tools.filter((t) => {
      const hay = `${t.label} ${t.name} ${t.description} ${t.source || ""}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [tools, toolSearch]);

  const handleToggleTool = async (toolName: string) => {
    const nextTools = tools.map((t) =>
      t.name === toolName ? { ...t, enabled: !(t.enabled ?? true) } : t
    );
    setTools(nextTools);
    const disabled = nextTools.filter((t) => t.enabled === false).map((t) => t.name);
    try {
      await api.updateChatToolsConfig(disabled);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
      void loadMcp();
    }
  };

  const handleCreateMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || creatingMcp) return;
    setCreatingMcp(true);
    setFeedback(null);
    try {
      const parsedArgs = mcpArgsText
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api.createMcpServer({
        name: mcpName.trim(),
        transport: mcpTransport,
        command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
        args: mcpTransport === "stdio" ? parsedArgs : [],
        url: mcpTransport === "http" ? mcpUrl.trim() : null,
        tool_mode: mcpToolMode,
        enabled: true,
      });
      setMcpName("");
      setServers((prev) => [created, ...prev]);
      setFeedback(
        tx(
          `已添加 MCP 服务「${created.name}」，点击右侧「发现工具」即可拉取其能力。`,
          `Added MCP server "${created.name}". Click Discover to fetch its tools.`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingMcp(false);
    }
  };

  const handleDiscoverMcp = async (id: string) => {
    setDiscoveringId(id);
    setFeedback(null);
    try {
      const updated = await api.discoverMcpServer(id);
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setTools(await api.listChatTools());
      setFeedback(
        tx(
          `已从「${updated.name}」发现 ${updated.tools.length} 个 MCP 工具`,
          `Discovered ${updated.tools.length} tool(s) from "${updated.name}"`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscoveringId(null);
    }
  };

  const handleToggleMcpEnabled = async (srv: McpServerItem) => {
    try {
      const updated = await api.updateMcpServer(srv.id, { enabled: !srv.enabled });
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setTools(await api.listChatTools());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteMcp = async (id: string) => {
    try {
      await api.deleteMcpServer(id);
      setServers((prev) => prev.filter((s) => s.id !== id));
      setTools(await api.listChatTools());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  // --- Skills Handlers ---
  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return skills.filter((sk) => {
      if (skillCatFilter !== "all" && sk.category !== skillCatFilter) return false;
      if (tokens.length === 0) return true;
      const hay = `${sk.name} ${sk.slug} ${sk.description || ""} ${sk.category} ${sk.prompt_template}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [skills, skillSearch, skillCatFilter]);

  const resetSkillForm = () => {
    setEditingSkillId(null);
    setSkillName("");
    setSkillSlug("");
    setSkillCategory("work");
    setSkillDesc("");
    setSkillTemplate("");
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim() || !skillTemplate.trim() || savingSkill) return;
    setSavingSkill(true);
    setFeedback(null);
    try {
      if (editingSkillId) {
        await api.updateSkill(editingSkillId, {
          name: skillName.trim(),
          slug: skillSlug.trim() || undefined,
          category: skillCategory,
          description: skillDesc.trim() || null,
          prompt_template: skillTemplate.trim(),
        });
        setFeedback(tx("技能已更新。", "Skill updated."));
      } else {
        await api.createSkill({
          name: skillName.trim(),
          slug: skillSlug.trim() || undefined,
          category: skillCategory,
          description: skillDesc.trim() || null,
          prompt_template: skillTemplate.trim(),
          enabled: true,
        });
        setFeedback(
          tx("已添加新技能，在 AI 对话输入 / 即可快捷呼出。", "Skill created! Type / in Chat to use.")
        );
      }
      resetSkillForm();
      await loadSkills();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSkill(false);
    }
  };

  const handleToggleSkillEnabled = async (sk: PersonalSkill) => {
    try {
      const updated = await api.updateSkill(sk.id, { enabled: !sk.enabled });
      setSkills((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSkill = async (sk: PersonalSkill) => {
    try {
      await api.deleteSkill(sk.id);
      if (editingSkillId === sk.id) resetSkillForm();
      setSkills((prev) => prev.filter((x) => x.id !== sk.id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncSkillsNotes = async () => {
    setSyncingSkills(true);
    setFeedback(null);
    try {
      const res = await api.syncSkillsObsidian();
      setFeedback(
        tx(
          `已同步 ${res.synced} 个技能到「知识笔记 / ${res.subdir}/」目录。`,
          `Synced ${res.synced} skill(s) to Notes / ${res.subdir}/.`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingSkills(false);
    }
  };

  // --- Memory Handlers ---
  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftMemContent.trim() || savingMem) return;
    setSavingMem(true);
    setFeedback(null);
    try {
      await api.createMemory({
        category: draftMemCat,
        content: draftMemContent.trim(),
        importance: draftMemImportance,
        pinned: draftMemPinned,
      });
      setDraftMemContent("");
      setDraftMemPinned(false);
      await loadMemories();
      setFeedback(tx("已保存到长期记忆。", "Saved to long-term memory."));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMem(false);
    }
  };

  const handleToggleMemPin = async (m: UserMemory) => {
    try {
      const updated = await api.updateMemory(m.id, { pinned: !m.pinned });
      setMemories((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.importance - a.importance)
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteMem = async (id: string) => {
    try {
      await api.deleteMemory(id);
      setMemories((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteEp = async (id: string) => {
    try {
      await api.deleteMemoryEpisode(id);
      setEpisodes((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncMemObsidian = async () => {
    setSyncingMem(true);
    setFeedback(null);
    try {
      const res = await api.syncMemoriesObsidian();
      setFeedback(
        tx(
          `已同步 ${res.memory_count} 条记忆到知识笔记：${res.rel_path}`,
          `Synced ${res.memory_count} memories to Notes: ${res.rel_path}`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMem(false);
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

  const handleSaveEmbedding = async () => {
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
          ? tx("已启用并保存 Embedding 向量检索配置。", "Embedding vector search saved.")
          : tx("已关闭向量检索（使用纯 FTS5 全文检索）。", "Vector search disabled (FTS5 mode).")
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEmb(false);
    }
  };

  const handleReindexEmb = async () => {
    setReindexingEmb(true);
    setFeedback(null);
    try {
      const res = await api.reindexMemoryVectors();
      await loadEmbeddingSettings();
      setFeedback(
        tx(
          `向量索引重建完成，共更新 ${res.indexed} 条向量。`,
          `Reindexed ${res.indexed} memory/episode vector(s).`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setReindexingEmb(false);
    }
  };

  // --- Web Search Handlers ---
  const handleSaveWebSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSearch(true);
    setFeedback(null);
    try {
      const apiKeys: Record<string, string | null> = {};
      if (baiduKey.trim()) apiKeys.baidu = baiduKey.trim();
      if (bochaKey.trim()) apiKeys.bocha = bochaKey.trim();
      if (zhipuKey.trim()) apiKeys.zhipu = zhipuKey.trim();
      if (tavilyKey.trim()) apiKeys.tavily = tavilyKey.trim();
      if (braveKey.trim()) apiKeys.brave = braveKey.trim();
      const updated = await api.updateWebSearchConfig({
        provider: searchProvider,
        searxng_url: searxngUrl.trim(),
        max_results: maxResults,
        api_keys: Object.keys(apiKeys).length ? apiKeys : undefined,
      });
      setSearchCfg(updated);
      setBaiduKey("");
      setBochaKey("");
      setZhipuKey("");
      setTavilyKey("");
      setBraveKey("");
      setFeedback(
        tx(
          "联网搜索配置已保存（API Key 仅隔离存于 0600 密钥文件）。",
          "Web search config saved (keys isolated in 0600 file)."
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSearch(false);
    }
  };

  const handleClearSearchKey = async (provId: string) => {
    setSavingSearch(true);
    try {
      const updated = await api.updateWebSearchConfig({ api_keys: { [provId]: "" } });
      setSearchCfg(updated);
      setFeedback(tx(`已清除 ${provId} API Key`, `Cleared ${provId} API key`));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSearch(false);
    }
  };

  const handleTestWebSearch = async () => {
    if (!testQuery.trim() || testingSearch) return;
    setTestingSearch(true);
    setTestResult(null);
    setFeedback(null);
    try {
      const res = await api.testWebSearch({
        query: testQuery.trim(),
        max_results: 3,
        provider: searchProvider === "auto" ? undefined : searchProvider,
      });
      setTestResult(res);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingSearch(false);
    }
  };

  // --- Speech STT Handlers ---
  const handleSaveSpeech = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSpeech(true);
    setFeedback(null);
    try {
      const updated = await api.updateSpeechConfig({
        mode: speechMode,
        api_base: speechApiBase.trim(),
        model: speechModel.trim() || "whisper-1",
        language: speechLang.trim() || "zh",
        api_key: speechApiKey.trim() ? speechApiKey.trim() : undefined,
      });
      setSpeechCfg(updated);
      setSpeechApiKey("");
      setFeedback(
        tx(
          "语音转写配置已保存（API Key 隔离存于 0600 密钥文件）。",
          "Speech STT config saved."
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSpeech(false);
    }
  };

  const enabledToolsCount = tools.filter((t) => t.enabled !== false).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Plug className="h-5 w-5 text-emerald-400" />
            {tx("AI 插件中心", "AI Plugins Hub")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "集中管理外部 MCP 扩展、个人技能库、三层记忆、联网搜索与语音转写配置",
              "Central hub for MCP servers, Personal Skills, Personal Memory, Web Search & Voice STT"
            )}
          </p>
        </div>
      </div>

      {/* 5 Secondary Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/90 pb-2">
        {(
          [
            ["mcp", tx("MCP", "MCP"), Plug],
            ["skills", tx("技能", "Skills"), Wand2],
            ["memory", tx("记忆", "Memory"), Brain],
            ["search", tx("联网搜索", "Web Search"), Globe],
            ["speech", tx("语音转写", "Voice STT"), Mic],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              tab === id
                ? "bg-indigo-600 text-white shadow-sm"
                : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          <span className="break-all">{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-slate-400">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: MCP & Tools */}
      {tab === "mcp" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-100">
                {tx(`外部 MCP 服务 (${servers.length})`, `External MCP Servers (${servers.length})`)}
              </div>
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={mcpSearch}
                  onChange={(e) => setMcpSearch(e.target.value)}
                  placeholder={tx("搜索 MCP 服务或工具...", "Filter MCP servers/tools...")}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <form
              onSubmit={handleCreateMcp}
              className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  required
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder={tx("服务名称（如 Filesystem）", "Server name (e.g. GitHub)")}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
                <select
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as McpTransport)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="http">Streamable HTTP</option>
                </select>
                <select
                  value={mcpToolMode}
                  onChange={(e) => setMcpToolMode(e.target.value as "read" | "write")}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="write">{tx("默认需二次确认", "Confirm writes (safe)")}</option>
                  <option value="read">{tx("全部视为只读直行", "Treat as read-only")}</option>
                </select>
              </div>
              {mcpTransport === "stdio" ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                    placeholder="npx / uvx / python3"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                  />
                  <input
                    value={mcpArgsText}
                    onChange={(e) => setMcpArgsText(e.target.value)}
                    placeholder="-y @modelcontextprotocol/server-filesystem /path"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500 sm:col-span-2"
                  />
                </div>
              ) : (
                <input
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080/mcp"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                />
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  {tx("凭据隔离存于 0600 文件，不落库", "Secrets isolated in 0600 file")}
                </span>
                <button
                  type="submit"
                  disabled={!mcpName.trim() || creatingMcp}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingMcp ? tx("添加中...", "Adding...") : tx("添加 MCP", "Add MCP")}
                </button>
              </div>
            </form>

            <div className="space-y-2">
              {mcpLoading ? (
                <div className="py-8 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
              ) : filteredServers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-slate-500">
                  {mcpSearch.trim()
                    ? tx("没有匹配的 MCP 服务", "No matching MCP servers")
                    : tx("尚未挂载外部 MCP Server，可在上方新增 stdio 或 HTTP 服务。", "No external MCP servers configured yet.")}
                </div>
              ) : (
                filteredServers.map((srv) => (
                  <div
                    key={srv.id}
                    className={`space-y-1.5 rounded-xl border p-3 transition ${
                      srv.enabled
                        ? "border-slate-800 bg-slate-950/60"
                        : "border-slate-800/60 bg-slate-950/30 opacity-65"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={srv.enabled}
                        onChange={() => void handleToggleMcpEnabled(srv)}
                        className="h-3.5 w-3.5 accent-indigo-500"
                      />
                      <span className="font-semibold text-slate-100">{srv.name}</span>
                      <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-400">
                        {srv.transport}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] ${
                          srv.last_status === "ok"
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : srv.last_status === "error"
                              ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                              : "border-slate-700 bg-slate-900 text-slate-400"
                        }`}
                      >
                        {srv.last_status === "ok" ? `${srv.tools.length} tools` : srv.last_status}
                      </span>
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          disabled={discoveringId === srv.id}
                          onClick={() => void handleDiscoverMcp(srv.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${discoveringId === srv.id ? "animate-spin" : ""}`}
                          />
                          {tx("发现工具", "Discover")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMcp(srv.id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                          title={tx("删除 MCP 服务", "Delete MCP server")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-400">
                      {srv.transport === "http"
                        ? srv.url
                        : `${srv.command || ""} ${(srv.args || []).join(" ")}`}
                    </div>
                    {srv.last_error && (
                      <div className="rounded bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300">
                        {srv.last_error}
                      </div>
                    )}
                    {srv.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {srv.tools.map((t) => (
                          <span
                            key={t.namespaced_name}
                            className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                            title={t.description}
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="hm-surface-card flex max-h-[680px] flex-col space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                <Wrench className="h-3.5 w-3.5 text-indigo-400" />
                <span>
                  {tx(
                    `智能体工具开关 (${enabledToolsCount}/${tools.length})`,
                    `Agent Tools (${enabledToolsCount}/${tools.length})`
                  )}
                </span>
              </div>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder={tx("模糊搜索内置或 MCP 工具...", "Fuzzy search built-in or MCP tools...")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
              />
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
              {filteredTools.map((tool) => {
                const isEnabled = tool.enabled !== false;
                return (
                  <label
                    key={tool.name}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 transition ${
                      isEnabled
                        ? "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                        : "border-slate-900 bg-slate-950/30 opacity-55"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isEnabled}
                      onChange={() => void handleToggleTool(tool.name)}
                      className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-medium text-slate-100">{tool.label}</span>
                        <span className="font-mono text-[10px] text-slate-500">{tool.name}</span>
                        <span
                          className={`rounded border px-1 py-0.5 text-[9px] ${
                            tool.mode === "write"
                              ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                              : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          }`}
                        >
                          {tool.mode === "write" ? tx("写入", "write") : tx("只读", "read")}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-[10px] text-slate-400">{tool.description}</p>
                    </div>
                  </label>
                );
              })}
              {filteredTools.length === 0 && (
                <div className="py-6 text-center text-slate-500">
                  {tx("未找到匹配的工具", "No matching tools")}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Personal Skills */}
      {tab === "skills" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveSkill(e)}
            className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-5"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-100">
                {editingSkillId ? tx("编辑个人技能", "Edit Personal Skill") : tx("新建个人技能", "Create Personal Skill")}
              </span>
              {editingSkillId && (
                <button
                  type="button"
                  onClick={resetSkillForm}
                  className="text-[11px] text-slate-400 hover:text-slate-200"
                >
                  {tx("取消编辑", "Cancel")}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                required
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder={tx("技能名称 *", "Skill name *")}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
              <input
                value={skillSlug}
                onChange={(e) => setSkillSlug(e.target.value)}
                placeholder={tx("/指令名（选填）", "/slug (optional)")}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={skillCategory}
                onChange={(e) => setSkillCategory(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              >
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {tx(c.zh, c.en)}
                  </option>
                ))}
              </select>
              <input
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder={tx("一句话简介（选填）", "Short description (optional)")}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </div>
            <textarea
              required
              rows={6}
              value={skillTemplate}
              onChange={(e) => setSkillTemplate(e.target.value)}
              placeholder={tx(
                "提示词模板，可用 {{input}} 表示对话中传入的内容...",
                "Prompt template; use {{input}} for future user input..."
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100 outline-none focus:border-indigo-500"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={syncingSkills}
                onClick={() => void handleSyncSkillsNotes()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-indigo-500/50 disabled:opacity-50"
              >
                <BookOpen className="h-3.5 w-3.5 text-violet-400" />
                {syncingSkills ? tx("同步中...", "Syncing...") : tx("同步到知识笔记", "Sync to Notes")}
              </button>
              <button
                type="submit"
                disabled={savingSkill || !skillName.trim() || !skillTemplate.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSkill
                  ? tx("保存中...", "Saving...")
                  : editingSkillId
                    ? tx("保存修改", "Save")
                    : tx("添加技能", "Add Skill")}
              </button>
            </div>
          </form>

          <div className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={skillSearch}
                  onChange={(e) => setSkillSearch(e.target.value)}
                  placeholder={tx("模糊搜索技能名称、/指令或模板内容...", "Search skills by name, /slug or template...")}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
              <select
                value={skillCatFilter}
                onChange={(e) => setSkillCatFilter(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
              >
                <option value="all">{tx("全部分类", "All Categories")}</option>
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {tx(c.zh, c.en)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              {skillsLoading ? (
                <div className="py-8 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
              ) : filteredSkills.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-slate-500">
                  {tx("未找到匹配的技能", "No matching skills")}
                </div>
              ) : (
                filteredSkills.map((sk) => (
                  <div
                    key={sk.id}
                    className={`space-y-1.5 rounded-xl border p-3 transition ${
                      sk.enabled
                        ? "border-slate-800 bg-slate-950/60"
                        : "border-slate-800/60 bg-slate-950/30 opacity-60"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-100">{sk.name}</span>
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                        /{sk.slug}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                        {sk.category}
                      </span>
                      {sk.is_builtin && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          {tx("内置", "Built-in")}
                        </span>
                      )}
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleSkillEnabled(sk)}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                            sk.enabled
                              ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                              : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                          }`}
                        >
                          {sk.enabled ? tx("已开启", "On") : tx("已关闭", "Off")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSkillId(sk.id);
                            setSkillName(sk.name);
                            setSkillSlug(sk.slug);
                            setSkillCategory(sk.category);
                            setSkillDesc(sk.description || "");
                            setSkillTemplate(sk.prompt_template);
                          }}
                          className="rounded px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                        >
                          {tx("编辑", "Edit")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSkill(sk)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                          title={tx("删除技能", "Delete skill")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {sk.description && (
                      <p className="text-[11px] text-slate-400">{sk.description}</p>
                    )}
                    <pre className="line-clamp-3 whitespace-pre-wrap rounded-lg bg-slate-900/70 p-2 font-mono text-[10px] text-slate-400">
                      {sk.prompt_template}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Personal Memory */}
      {tab === "memory" && (
        <div className="hm-surface-card space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["longterm", tx("长期记忆", "Long-Term"), Brain],
                  ["episodes", tx("中期情景", "Episodes"), Clock],
                  ["hybrid", tx("语义检索与向量配置", "Hybrid & Embeddings"), Sparkles],
                ] as const
              ).map(([sid, slabel, SIcon]) => (
                <button
                  key={sid}
                  type="button"
                  onClick={() => setMemSubTab(sid)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
                    memSubTab === sid
                      ? "bg-indigo-600/25 text-indigo-300"
                      : "border border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <SIcon className="h-3.5 w-3.5" />
                  {slabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={syncingMem}
              onClick={() => void handleSyncMemObsidian()}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <BookOpen className="h-3.5 w-3.5" />
              {syncingMem ? tx("同步中...", "Syncing...") : tx("同步至知识笔记 Memory.md", "Sync Memory.md")}
            </button>
          </div>

          {memSubTab === "longterm" && (
            <div className="space-y-3">
              <form
                onSubmit={(e) => void handleAddMemory(e)}
                className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={draftMemCat}
                    onChange={(e) => setDraftMemCat(e.target.value as MemoryCategory)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="profile">{tx("个人画像", "Profile")}</option>
                    <option value="preference">{tx("使用偏好", "Preference")}</option>
                    <option value="rule">{tx("交互规则", "Rule")}</option>
                    <option value="fact">{tx("重要事实", "Fact")}</option>
                  </select>
                  <select
                    value={draftMemImportance}
                    onChange={(e) => setDraftMemImportance(Number(e.target.value))}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none"
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {tx(`重要性 ${n}/5`, `Importance ${n}/5`)}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={draftMemPinned}
                      onChange={(e) => setDraftMemPinned(e.target.checked)}
                    />
                    {tx("常驻置顶", "Pin")}
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    value={draftMemContent}
                    onChange={(e) => setDraftMemContent(e.target.value)}
                    placeholder={tx(
                      "新增一条长期记忆（如：回复尽量简明、默认用中文分点输出...）",
                      "Add a long-term memory (e.g., Keep answers concise in bullet points...)"
                    )}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={savingMem || !draftMemContent.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {tx("记住", "Save")}
                  </button>
                </div>
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                  <input
                    value={memSearch}
                    onChange={(e) => setMemSearch(e.target.value)}
                    placeholder={tx("搜索记忆内容...", "Search memories...")}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {MEMORY_CATEGORIES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setMemCatFilter(c.id)}
                      className={`rounded-lg px-2 py-1 text-[11px] transition ${
                        memCatFilter === c.id
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {tx(c.zh, c.en)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {memLoading ? (
                  <div className="py-8 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
                ) : memories.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-slate-500">
                    {tx("暂无长期记忆记录。", "No long-term memories yet.")}
                  </div>
                ) : (
                  memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">
                            {m.category}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                            {tx(`重要性 ${m.importance}/5`, `Imp ${m.importance}/5`)}
                          </span>
                          {m.pinned && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                              {tx("置顶", "Pinned")}
                            </span>
                          )}
                        </div>
                        <div className="text-xs leading-relaxed text-slate-200">{m.content}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleMemPin(m)}
                        className={`rounded p-1 transition ${
                          m.pinned
                            ? "text-amber-400 hover:bg-slate-800"
                            : "text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                        }`}
                        title={m.pinned ? tx("取消置顶", "Unpin") : tx("置顶记忆", "Pin")}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMem(m.id)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        title={tx("删除记忆", "Delete")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {memSubTab === "episodes" && (
            <div className="space-y-2">
              {memLoading ? (
                <div className="py-8 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
              ) : episodes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-slate-500">
                  {tx("暂无中期情景摘要记录。", "No episodic memory summaries yet.")}
                </div>
              ) : (
                episodes.map((ep) => (
                  <div
                    key={ep.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-100">{ep.title}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {ep.period_date}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
                        {ep.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteEp(ep.id)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {memSubTab === "hybrid" && (
            <div className="space-y-3">
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 font-medium text-slate-100">
                    <input
                      type="checkbox"
                      checked={embEnabled}
                      onChange={(e) => setEmbEnabled(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    {tx("启用 Embedding 向量语义检索（FTS5 + 向量 RRF 融合）", "Enable Embedding Vector Search (FTS5 + Vector RRF)")}
                  </label>
                  {embConfig && (
                    <span className="font-mono text-[10px] text-slate-400">
                      {tx(`已索引向量：${embConfig.indexed_vectors}`, `Vectors: ${embConfig.indexed_vectors}`)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    value={embProviderId}
                    onChange={(e) => setEmbProviderId(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                  >
                    <option value="">{tx("自动复用兼容厂商", "Auto-pick compatible provider")}</option>
                    {embProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.protocol})
                      </option>
                    ))}
                  </select>
                  <input
                    value={embModel}
                    onChange={(e) => setEmbModel(e.target.value)}
                    placeholder="text-embedding-3-small"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={reindexingEmb}
                    onClick={() => void handleReindexEmb()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-indigo-500/50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${reindexingEmb ? "animate-spin" : ""}`} />
                    {reindexingEmb ? tx("重建中...", "Reindexing...") : tx("重建向量索引", "Reindex Vectors")}
                  </button>
                  <button
                    type="button"
                    disabled={savingEmb}
                    onClick={() => void handleSaveEmbedding()}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingEmb ? tx("保存中...", "Saving...") : tx("保存配置", "Save Config")}
                  </button>
                </div>
              </div>

              <form onSubmit={(e) => void handleHybridSearch(e)} className="flex gap-2">
                <input
                  value={hybridQuery}
                  onChange={(e) => setHybridQuery(e.target.value)}
                  placeholder={tx("测试混合语义检索（搜索记忆、情景与笔记）...", "Test hybrid semantic retrieval...")}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={searchingHybrid || !hybridQuery.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Search className="h-3.5 w-3.5" />
                  {tx("检索", "Search")}
                </button>
              </form>

              {hybridResults.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">
                    {hybridUsedVector
                      ? tx("已启用 FTS5 + 向量混合召回", "FTS5 + Vector hybrid recall")
                      : tx("当前使用 FTS5 全文召回", "FTS5 keyword recall")}
                  </div>
                  {hybridResults.map((r) => (
                    <div
                      key={`${r.entity_type}-${r.entity_id}`}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                          {r.entity_type}
                        </span>
                        <span className="font-medium text-slate-100">{r.title}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{r.snippet}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Web Search */}
      {tab === "search" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveWebSearch(e)}
            className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-7"
          >
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-[11px] text-emerald-200">
              <div className="font-semibold">
                {tx("开箱即用 · 国产增强 + 免 Key 自动兜底", "Out-of-the-Box Search with Optional API Boost")}
              </div>
              <p className="mt-1 leading-relaxed text-emerald-200/80">
                {tx(
                  "不填任何 API Key 即可直接联网搜索（中文优先 Bing 中国版，自动兜底 Bing RSS / DuckDuckGo）。填写国产百度千帆 / 博查 / 智谱，或 Tavily / Brave / 自建 SearXNG 后将优先调用以获得更高精度。",
                  "Works with zero API keys (Bing CN, Bing RSS & DuckDuckGo fallback). Add Baidu Qianfan, Bocha, Zhipu, Tavily, Brave, or SearXNG for enhanced precision."
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("默认搜索引擎", "Default Engine")}</span>
                <select
                  value={searchProvider}
                  onChange={(e) => setSearchProvider(e.target.value as WebSearchProviderId)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="auto">{tx("自动（优先已配置 API，免 Key 兜底）", "Auto (API first, zero-key fallback)")}</option>
                  <option value="baidu">{tx("百度千帆 AI 搜索（国产推荐）", "Baidu Qianfan AI Search (CN)")}</option>
                  <option value="bocha">{tx("博查 Bocha（国产）", "Bocha AI Search (CN)")}</option>
                  <option value="zhipu">{tx("智谱 Web Search（国产）", "Zhipu Web Search (CN)")}</option>
                  <option value="tavily">Tavily</option>
                  <option value="brave">Brave Search</option>
                  <option value="searxng">SearXNG</option>
                  <option value="bing_cn">{tx("Bing 中国版（免 Key）", "Bing CN (Free)")}</option>
                  <option value="bing_rss">Bing RSS ({tx("免 Key", "Free")})</option>
                  <option value="duckduckgo">DuckDuckGo ({tx("免 Key", "Free")})</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("单次返回条数", "Max Results")}</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={maxResults}
                  onChange={(e) => setMaxResults(Number(e.target.value) || 5)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </label>
            </div>

            <div className="space-y-2 border-t border-slate-800/80 pt-2.5">
              <div className="text-[11px] font-medium text-slate-300">
                {tx("可选增强引擎凭据（隔离存于 ~/.hyperman/search_secrets.json）", "Optional API Keys (isolated in search_secrets.json)")}
              </div>
              {(
                [
                  ["baidu", tx("百度千帆 API Key（qianfan.baidubce.com）", "Baidu Qianfan API Key"), baiduKey, setBaiduKey],
                  ["bocha", tx("博查 Bocha API Key（bochaai.com）", "Bocha API Key"), bochaKey, setBochaKey],
                  ["zhipu", tx("智谱 BigModel API Key（可复用智谱大模型 Key）", "Zhipu BigModel API Key"), zhipuKey, setZhipuKey],
                  ["tavily", "Tavily API Key", tavilyKey, setTavilyKey],
                  ["brave", "Brave Search API Key", braveKey, setBraveKey],
                ] as const
              ).map(([pid, label, val, setter]) => {
                const statusItem = searchCfg?.providers.find((p) => p.id === pid);
                return (
                  <div key={pid} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">{label}</span>
                      {statusItem?.configured ? (
                        <span className="flex items-center gap-1.5 text-[10px] text-emerald-300">
                          <span>{statusItem.key_preview}</span>
                          <button
                            type="button"
                            onClick={() => void handleClearSearchKey(pid)}
                            className="text-rose-400 hover:underline"
                          >
                            {tx("清除", "Clear")}
                          </button>
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500">{tx("未配置", "Not set")}</span>
                      )}
                    </div>
                    <input
                      type="password"
                      value={val}
                      onChange={(e) => setter(e.target.value)}
                      placeholder={
                        statusItem?.configured
                          ? tx("留空保持现有 Key，输入新值则覆盖", "Leave blank to keep existing key")
                          : tx("选填 API Key", "Optional API key")
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                    />
                  </div>
                );
              })}

              <div className="space-y-1">
                <span className="text-[11px] text-slate-300">
                  {tx("自建 SearXNG 地址（选填）", "Self-hosted SearXNG URL (optional)")}
                </span>
                <input
                  value={searxngUrl}
                  onChange={(e) => setSearxngUrl(e.target.value)}
                  placeholder="https://searx.example.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSearch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSearch ? tx("保存中...", "Saving...") : tx("保存配置", "Save Config")}
              </button>
            </div>
          </form>

          <div className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs lg:col-span-5">
            <div className="font-semibold text-slate-100">{tx("联网搜索连通性测试", "Live Search Test")}</div>
            <div className="flex gap-2">
              <input
                value={testQuery}
                onChange={(e) => setTestQuery(e.target.value)}
                placeholder={tx("输入测试关键词...", "Enter test query...")}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={testingSearch}
                onClick={() => void handleTestWebSearch()}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {testingSearch ? tx("测试中...", "Testing...") : tx("立即测试", "Test")}
              </button>
            </div>
            {testResult && (
              <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-[11px]">
                <div className={testResult.ok ? "text-emerald-300" : "text-rose-300"}>
                  {testResult.ok
                    ? tx(
                        `命中 ${testResult.count} 条 · 引擎：${testResult.provider} · ${testResult.latency_ms}ms`,
                        `${testResult.count} results via ${testResult.provider} (${testResult.latency_ms}ms)`
                      )
                    : testResult.error || tx("测试失败", "Test failed")}
                </div>
                {testResult.sources.map((s, idx) => (
                  <a
                    key={`${s.url}-${idx}`}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-md border border-slate-800/80 bg-slate-900/60 p-2 hover:border-indigo-500/50"
                  >
                    <div className="truncate font-medium text-indigo-300">
                      [{s.index ?? idx + 1}] {s.title}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{s.url}</div>
                    {s.snippet && (
                      <div className="mt-0.5 line-clamp-2 text-[10px] text-slate-400">{s.snippet}</div>
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: Voice STT */}
      {tab === "speech" && (
        <div className="hm-surface-card max-w-2xl space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-[11px] text-indigo-200">
            <div className="font-semibold">
              {tx("语音优先输入（桌面 / 手机 PWA 按住说话 / 微信语音条）", "Voice-First STT (Desktop, Mobile Hold-to-Talk & WeChat Voice)")}
            </div>
            <p className="mt-1 leading-relaxed text-indigo-200/80">
              {tx(
                "桌面端默认支持免 Key 实时听写；配置 OpenAI Whisper 兼容 API（如 OpenAI / Groq / 硅基流动 SenseVoice）或本机安装 mlx_whisper / whisper-cli 后，即可在手机 PWA 与微信语音条中高精度转写。",
                "Desktop supports zero-key browser dictation. Configure an OpenAI-compatible Whisper API or install mlx_whisper/whisper-cli for Mobile & WeChat voice notes."
              )}
            </p>
          </div>

          {speechCfg && (
            <div className="flex flex-wrap gap-2 text-[10px]">
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  speechCfg.whisper_api_ready
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                Whisper API: {speechCfg.whisper_api_ready ? tx("已就绪", "Ready") : tx("未配置", "Not set")}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  speechCfg.local_whisper_available
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                {tx("本地 CLI", "Local CLI")}:{" "}
                {speechCfg.local_whisper_available ? speechCfg.local_whisper_engine : tx("未检测到", "Not found")}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 ${
                  speechCfg.ffmpeg_available
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                ffmpeg: {speechCfg.ffmpeg_available ? tx("可用", "Available") : tx("未安装", "Missing")}
              </span>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveSpeech(e)} className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("转写策略", "STT Mode")}</span>
                <select
                  value={speechMode}
                  onChange={(e) =>
                    setSpeechMode(e.target.value as "auto" | "openai_whisper" | "local_whisper")
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="auto">{tx("自动（优先 Whisper API，回退本地 CLI）", "Auto (API then Local CLI)")}</option>
                  <option value="openai_whisper">OpenAI Whisper API</option>
                  <option value="local_whisper">{tx("仅本地 Whisper CLI", "Local Whisper CLI only")}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("识别语言", "Language")}</span>
                <input
                  value={speechLang}
                  onChange={(e) => setSpeechLang(e.target.value)}
                  placeholder="zh"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("自定义 Whisper Base URL（留空自动复用已启用的 OpenAI 兼容商）", "Custom Whisper Base URL (blank = reuse enabled OpenAI provider)")}
              </span>
              <input
                value={speechApiBase}
                onChange={(e) => setSpeechApiBase(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">{tx("模型名称", "Model")}</span>
              <input
                value={speechModel}
                onChange={(e) => setSpeechModel(e.target.value)}
                placeholder="whisper-1"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">{tx("专用 API Key（选填）", "Dedicated API Key (optional)")}</span>
                {speechCfg?.has_api_key && (
                  <span className="font-mono text-[10px] text-emerald-300">{speechCfg.key_preview}</span>
                )}
              </div>
              <input
                type="password"
                value={speechApiKey}
                onChange={(e) => setSpeechApiKey(e.target.value)}
                placeholder={tx("留空保持现有 Key 或自动复用大模型 Key", "Leave blank to keep or reuse LLM key")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSpeech}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSpeech ? tx("保存中...", "Saving...") : tx("保存配置", "Save Config")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
