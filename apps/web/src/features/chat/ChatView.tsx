import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bot,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  ExternalLink,
  FileText,
  Globe,
  GraduationCap,
  HeartHandshake,
  ImagePlus,
  Inbox,
  ListOrdered,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PanelLeft,
  Paperclip,
  Pencil,
  Pin,
  Plug,
  Plus,
  RotateCcw,
  Save,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  User,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import { MarkdownContent } from "@/features/chat/MarkdownContent";
import { MemoryDrawer } from "@/features/chat/MemoryDrawer";
import { SkillsDrawer } from "@/features/chat/SkillsDrawer";
import { ToolsMcpDrawer } from "@/features/chat/ToolsMcpDrawer";
import type { PluginTab } from "@/features/plugins/PluginsView";
import { api, invokeTauriCommand, isTauriRuntime, streamChatTurn } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  ChatBotPreset,
  ChatConversation,
  ChatDocAttachment,
  ChatImageInput,
  ChatMessage,
  ChatRagSource,
  ChatToolCallRecord,
  ChatToSkillDraft,
  LlmProvider,
  ModuleId,
  PersonalSkill,
  QuickAskEventPayload,
} from "@/lib/types";
import { isVoiceSupported, startVoiceCapture, type VoiceRecorderSession } from "@/lib/voice";

interface Props {
  isVisible?: boolean;
  onStreamingChange?: (active: boolean) => void;
  refreshSignal: number;
  initialConversationId?: string | null;
  pendingQuickAsk?: QuickAskEventPayload | null;
  onConsumeQuickAsk?: () => void;
  onNavigate: (
    m: ModuleId,
    extra?: { docId?: string; conversationId?: string; pluginTab?: PluginTab }
  ) => void;
}

export function ChatView({
  isVisible = true,
  onStreamingChange,
  refreshSignal,
  initialConversationId,
  pendingQuickAsk,
  onConsumeQuickAsk,
  onNavigate,
}: Props) {
  const { locale, t, tx } = useI18n();
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [bots, setBots] = useState<ChatBotPreset[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeBotId, setActiveBotId] = useState<string | null>(null);
  const [editingBot, setEditingBot] = useState<ChatBotPreset | null>(null);
  const [botDraft, setBotDraft] = useState<{
    name: string;
    description: string;
    system_prompt: string;
    temperature: number;
    startersText: string;
  } | null>(null);
  const [savingBot, setSavingBot] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [selectedModel, setSelectedModel] = useState<string>("");

  const [input, setInput] = useState("");
  const [searchConv, setSearchConv] = useState("");
  const [showSidebar, setShowSidebar] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [showParams, setShowParams] = useState(false);
  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [showToolsDrawer, setShowToolsDrawer] = useState(false);
  const [showSkillsDrawer, setShowSkillsDrawer] = useState(false);
  const [skills, setSkills] = useState<PersonalSkill[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [ragEnabled, setRagEnabled] = useState(false);
  const [lastRagSources, setLastRagSources] = useState<ChatRagSource[]>([]);
  const [pendingImages, setPendingImages] = useState<
    Array<ChatImageInput & { previewUrl: string }>
  >([]);
  const [pendingDocs, setPendingDocs] = useState<ChatDocAttachment[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [savingDocName, setSavingDocName] = useState<string | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [quickSelectionText, setQuickSelectionText] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const audioCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const voiceSessionRef = useRef<VoiceRecorderSession | null>(null);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [agentEnabled, setAgentEnabled] = useState(true);
  const [autoApproveWrites, setAutoApproveWrites] = useState(false);

  const [streaming, setStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [streamingReasoning, setStreamingReasoning] = useState("");
  const [streamingTools, setStreamingTools] = useState<ChatToolCallRecord[]>([]);
  const [streamElapsedSec, setStreamElapsedSec] = useState(0);
  const [pendingApproval, setPendingApproval] = useState<
    (ChatToolCallRecord & { approval_id: string }) | null
  >(null);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [streamingModelLabel, setStreamingModelLabel] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [compacting, setCompacting] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [distillingSkill, setDistillingSkill] = useState(false);
  const [skillDraftModal, setSkillDraftModal] = useState<
    (ChatToSkillDraft & { generatedByLlm: boolean }) | null
  >(null);
  const [savingDistilledSkill, setSavingDistilledSkill] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const messageNodeMapRef = useRef<Record<string, HTMLDivElement | null>>({});
  const autoFollowRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastUpwardGestureAtRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [showAnchorMenu, setShowAnchorMenu] = useState(false);
  const [activeUserMsgId, setActiveUserMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.is_enabled),
    [providers]
  );

  // Load Personal Skills for `/` slash autocomplete
  useEffect(() => {
    let active = true;
    void api
      .listSkills(true)
      .then((list) => {
        if (active) setSkills(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [refreshSignal, showSkillsDrawer]);

  // Consume desktop global Selection / Screenshot / Mobile Hold-to-Talk Quick Ask events
  useEffect(() => {
    if (!pendingQuickAsk) return;
    if (pendingQuickAsk.mode === "screenshot" && pendingQuickAsk.image_base64) {
      const mime = pendingQuickAsk.mime_type || "image/png";
      const previewUrl = `data:${mime};base64,${pendingQuickAsk.image_base64}`;
      setPendingImages((prev) => [
        ...prev.slice(0, 3),
        {
          data_base64: pendingQuickAsk.image_base64!,
          mime_type: mime,
          name: "screenshot.png",
          previewUrl,
        },
      ]);
      setNotice(
        tx(
          "📸 已捕获屏幕截图并附到对话框，直接提问或点选下方快捷指令即可分析。",
          "📸 Screenshot attached! Type a question or click a quick action below."
        )
      );
    } else if (pendingQuickAsk.mode === "selection") {
      const txt = (pendingQuickAsk.text || "").trim();
      if (txt) {
        setQuickSelectionText(txt);
        setNotice(
          tx(
            "✨ 已读取划词内容，可点选下方快捷动作（解释/翻译/总结）或直接输入问题。",
            "✨ Captured selected text. Pick a quick action or type your question."
          )
        );
      } else {
        setNotice(
          pendingQuickAsk.hint ||
            tx(
              "未检测到选中文本（如首次使用请在系统设置→隐私→辅助功能中勾选 Hyperman，或先复制文本再按 ⌥⇧A）。",
              "No selected text detected. Copy text first or grant macOS Accessibility permission."
            )
        );
      }
    } else if (pendingQuickAsk.mode === "voice" && pendingQuickAsk.text?.trim()) {
      setInput(pendingQuickAsk.text.trim());
      setNotice(
        tx(
          "🎙️ 语音已转写，核对后点击发送即可指挥个人助理。",
          "🎙️ Voice transcribed! Tap Send to run your request."
        )
      );
    }
    onConsumeQuickAsk?.();
  }, [pendingQuickAsk, onConsumeQuickAsk, tx]);

  // Stop active voice session on unmount
  useEffect(() => {
    return () => {
      voiceSessionRef.current?.cancel();
    };
  }, []);

  const slashQuery = useMemo(() => {
    if (!input.startsWith("/") || input.includes("\n") || input.includes(" ")) return null;
    return input.slice(1).toLowerCase();
  }, [input]);

  const matchedSlashSkills = useMemo(() => {
    if (slashQuery === null) return [];
    return skills
      .filter(
        (s) =>
          s.slug.toLowerCase().includes(slashQuery) ||
          s.name.toLowerCase().includes(slashQuery) ||
          (s.description || "").toLowerCase().includes(slashQuery)
      )
      .slice(0, 7);
  }, [skills, slashQuery]);

  const applySkill = useCallback((sk: PersonalSkill) => {
    const cleanTemplate = sk.prompt_template.replace("{{input}}", "").trim();
    setInput(cleanTemplate ? `${cleanTemplate}\n` : `/${sk.slug} `);
    setSlashIndex(0);
  }, []);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId]
  );

  const filteredConvs = useMemo(() => {
    const q = searchConv.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.last_message_preview || "").toLowerCase().includes(q)
    );
  }, [conversations, searchConv]);

  const userMessages = useMemo(
    () => messages.filter((m) => m.role === "user"),
    [messages]
  );

  const scrollToBottom = useCallback((behavior: "auto" | "smooth" = "auto") => {
    const el = messageListRef.current;
    if (!el) {
      scrollEndRef.current?.scrollIntoView({ behavior });
      return;
    }
    if (behavior === "smooth") {
      autoFollowRef.current = true;
      setIsScrolledUp(false);
      programmaticScrollUntilRef.current = Date.now() + 650;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      programmaticScrollUntilRef.current = Date.now() + 80;
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    }
  }, []);

  const syncActiveUserAnchor = useCallback(() => {
    const container = messageListRef.current;
    if (!container || userMessages.length === 0) {
      setActiveUserMsgId(null);
      return;
    }
    const containerTop = container.getBoundingClientRect().top + 48;
    let currentId: string | null = userMessages[0]?.id ?? null;
    for (const um of userMessages) {
      const node = messageNodeMapRef.current[um.id];
      if (!node) continue;
      if (node.getBoundingClientRect().top <= containerTop) {
        currentId = um.id;
      } else {
        break;
      }
    }
    setActiveUserMsgId(currentId);
  }, [userMessages]);

  const handleMessageWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < -2) {
      autoFollowRef.current = false;
      lastUpwardGestureAtRef.current = Date.now();
      const el = messageListRef.current;
      if (el && el.scrollHeight > el.clientHeight + 24) {
        setIsScrolledUp(true);
      }
    }
  }, []);

  const handleMessageTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  }, []);

  const handleMessageTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const startY = touchStartYRef.current;
    const curY = e.touches[0]?.clientY;
    if (startY !== null && curY !== undefined && curY - startY > 6) {
      // Finger dragging downward scrolls content upward toward older messages
      autoFollowRef.current = false;
      lastUpwardGestureAtRef.current = Date.now();
      const el = messageListRef.current;
      if (el && el.scrollHeight > el.clientHeight + 24) {
        setIsScrolledUp(true);
      }
    }
  }, []);

  const handleMessageScroll = useCallback(() => {
    const el = messageListRef.current;
    if (!el || el.clientHeight === 0) return;
    const now = Date.now();
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUpDelta = el.scrollTop < lastScrollTopRef.current - 2;
    const scrollingDownOrStill = el.scrollTop >= lastScrollTopRef.current;

    if (
      distanceFromBottom <= 24 &&
      scrollingDownOrStill &&
      now - lastUpwardGestureAtRef.current > 250
    ) {
      autoFollowRef.current = true;
      setIsScrolledUp(false);
    } else if (
      distanceFromBottom > 64 ||
      (scrolledUpDelta && now > programmaticScrollUntilRef.current && distanceFromBottom > 24)
    ) {
      if (now > programmaticScrollUntilRef.current || scrolledUpDelta) {
        autoFollowRef.current = false;
      }
      setIsScrolledUp(true);
    }
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  const jumpToMessage = useCallback(
    (msgId: string, closeOnMobile = true) => {
      const container = messageListRef.current;
      const node = messageNodeMapRef.current[msgId];
      if (!container || !node) return;
      autoFollowRef.current = false;
      lastUpwardGestureAtRef.current = Date.now();
      programmaticScrollUntilRef.current = Date.now() + 650;
      const containerRect = container.getBoundingClientRect();
      const nodeRect = node.getBoundingClientRect();
      const targetTop = Math.max(0, container.scrollTop + (nodeRect.top - containerRect.top) - 16);
      container.scrollTo({ top: targetTop, behavior: "smooth" });
      setActiveUserMsgId(msgId);
      setHighlightedMsgId(msgId);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedMsgId((cur) => (cur === msgId ? null : cur));
      }, 1800);
      const remainingBelow = container.scrollHeight - targetTop - container.clientHeight;
      setIsScrolledUp(remainingBelow > 40);
      if (closeOnMobile && typeof window !== "undefined" && window.innerWidth < 768) {
        setShowAnchorMenu(false);
      }
    },
    []
  );

  const stepUserAnchor = useCallback(
    (direction: -1 | 1) => {
      if (userMessages.length === 0) return;
      const curIdx = userMessages.findIndex((m) => m.id === activeUserMsgId);
      let nextIdx: number;
      if (curIdx < 0) {
        nextIdx = direction < 0 ? userMessages.length - 1 : 0;
      } else {
        nextIdx = Math.max(0, Math.min(userMessages.length - 1, curIdx + direction));
      }
      const target = userMessages[nextIdx];
      if (target) jumpToMessage(target.id, false);
    },
    [userMessages, activeUserMsgId, jumpToMessage]
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    onStreamingChange?.(streaming);
  }, [streaming, onStreamingChange]);

  useEffect(() => {
    return () => {
      onStreamingChange?.(false);
    };
  }, [onStreamingChange]);

  useEffect(() => {
    if (!isVisible) {
      setShowAnchorMenu(false);
      return;
    }
    if (autoFollowRef.current) {
      window.requestAnimationFrame(() => scrollToBottom("auto"));
    }
  }, [isVisible, scrollToBottom]);

  useEffect(() => {
    if (!showAnchorMenu || !isVisible) return;
    syncActiveUserAnchor();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAnchorMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showAnchorMenu, isVisible, syncActiveUserAnchor]);

  const loadBase = useCallback(async () => {
    try {
      const [provs, convs, botList] = await Promise.all([
        api.listLlmProviders(),
        api.listChatConversations(),
        api.listChatBots().catch(() => [] as ChatBotPreset[]),
      ]);
      setProviders(provs);
      setConversations(convs);
      setBots(botList);

      const enabled = provs.filter((p) => p.is_enabled);
      const fallbackProv = enabled.find((p) => p.is_default) ?? enabled[0] ?? null;

      setSelectedProviderId((prev) => {
        if (prev && enabled.some((p) => p.id === prev)) return prev;
        return fallbackProv?.id ?? "";
      });
      setSelectedModel((prev) => {
        if (prev) return prev;
        return fallbackProv?.default_model ?? "";
      });

      setActiveConvId((prev) => {
        if (prev && convs.some((c) => c.id === prev)) return prev;
        return convs[0]?.id ?? null;
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (initialConversationId) {
      setActiveConvId(initialConversationId);
    }
  }, [initialConversationId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase, refreshSignal]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      setShowAnchorMenu(false);
      setIsScrolledUp(false);
      autoFollowRef.current = true;
      return;
    }
    setShowAnchorMenu(false);
    setIsScrolledUp(false);
    autoFollowRef.current = true;
    let alive = true;
    void (async () => {
      try {
        const msgs = await api.listChatMessages(activeConvId);
        if (!alive) return;
        setMessages(msgs);
        window.requestAnimationFrame(() => scrollToBottom("auto"));
        const conv = conversations.find((c) => c.id === activeConvId);
        if (conv) {
          setSystemPrompt(conv.system_prompt || "");
          setTemperature(conv.temperature ?? 0.7);
          setAgentEnabled(conv.agent_enabled ?? true);
          setAutoApproveWrites(conv.auto_approve_writes ?? false);
          if (conv.provider_id && enabledProviders.some((p) => p.id === conv.provider_id)) {
            setSelectedProviderId(conv.provider_id);
            if (conv.model) setSelectedModel(conv.model);
          }
        }
      } catch (err) {
        if (alive) setNotice(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConvId]);

  useEffect(() => {
    if (autoFollowRef.current) {
      scrollToBottom("auto");
    }
  }, [
    messages.length,
    streamingContent,
    streamingReasoning,
    streamingTools.length,
    pendingApproval?.approval_id,
    scrollToBottom,
  ]);

  const handleModelSelectionChange = async (encoded: string) => {
    const [provId, ...modelParts] = encoded.split("::");
    const modelName = modelParts.join("::");
    if (!provId || !modelName) return;
    setSelectedProviderId(provId);
    setSelectedModel(modelName);
    if (activeConvId) {
      try {
        const updated = await api.updateChatConversation(activeConvId, {
          provider_id: provId,
          model: modelName,
        });
        setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } catch {
        // ignore
      }
    }
  };

  const handleNewChat = async () => {
    try {
      const created = await api.createChatConversation({
        title: t("chat.newChat"),
        provider_id: selectedProviderId || null,
        model: selectedModel || null,
        system_prompt: null,
        temperature: 0.7,
        agent_enabled: agentEnabled,
        auto_approve_writes: false,
      });
      setConversations((prev) => [created, ...prev]);
      setActiveConvId(created.id);
      setActiveBotId(null);
      setSystemPrompt("");
      setTemperature(0.7);
      setAgentEnabled(created.agent_enabled ?? true);
      setAutoApproveWrites(created.auto_approve_writes ?? false);
      setMessages([]);
      setNotice(null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStartBotChat = async (bot: ChatBotPreset) => {
    try {
      const created = await api.createChatConversation({
        title: `${bot.name} · ${tx("新对话", "New Chat")}`,
        provider_id: selectedProviderId || null,
        model: selectedModel || null,
        system_prompt: bot.system_prompt,
        temperature: bot.temperature,
      });
      setConversations((prev) => [created, ...prev]);
      setActiveConvId(created.id);
      setActiveBotId(bot.id);
      setSystemPrompt(bot.system_prompt);
      setTemperature(bot.temperature);
      setMessages([]);
      setNotice(
        tx(
          `已切换至「${bot.name}」角色对话，可在右上角「参数」或角色卡片随时修改初始上下文。`,
          `Started chat with "${bot.name}". You can edit its initial context anytime.`
        )
      );
      if (window.innerWidth < 768) setShowSidebar(false);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const openBotEditor = (bot: ChatBotPreset) => {
    setEditingBot(bot);
    setBotDraft({
      name: bot.name,
      description: bot.description,
      system_prompt: bot.system_prompt,
      temperature: bot.temperature,
      startersText: bot.starter_prompts.join("\n"),
    });
  };

  const handleSaveBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBot || !botDraft || !botDraft.system_prompt.trim()) return;
    setSavingBot(true);
    try {
      const starters = botDraft.startersText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await api.updateChatBot(editingBot.id, {
        name: botDraft.name.trim() || editingBot.name,
        description: botDraft.description.trim(),
        system_prompt: botDraft.system_prompt.trim(),
        temperature: botDraft.temperature,
        starter_prompts: starters,
      });
      setBots((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      if (activeBotId === updated.id && activeConvId) {
        setSystemPrompt(updated.system_prompt);
        setTemperature(updated.temperature);
        void api.updateChatConversation(activeConvId, {
          system_prompt: updated.system_prompt,
          temperature: updated.temperature,
        });
      }
      setEditingBot(null);
      setBotDraft(null);
      setNotice(tx(`已更新「${updated.name}」的初始上下文配置`, `Updated "${updated.name}" context`));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBot(false);
    }
  };

  const handleResetBot = async () => {
    if (!editingBot) return;
    setSavingBot(true);
    try {
      const restored = await api.resetChatBot(editingBot.id);
      setBots((prev) => prev.map((b) => (b.id === restored.id ? restored : b)));
      setBotDraft({
        name: restored.name,
        description: restored.description,
        system_prompt: restored.system_prompt,
        temperature: restored.temperature,
        startersText: restored.starter_prompts.join("\n"),
      });
      setNotice(tx(`已恢复「${restored.name}」默认初始上下文`, `Restored "${restored.name}" default context`));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBot(false);
    }
  };

  const renderBotIcon = (icon: string, cls = "h-3.5 w-3.5") => {
    if (icon === "graduation") return <GraduationCap className={`${cls} text-sky-400`} />;
    if (icon === "trending") return <TrendingUp className={`${cls} text-amber-400`} />;
    if (icon === "heart") return <HeartHandshake className={`${cls} text-rose-400`} />;
    return <Bot className={`${cls} text-indigo-400`} />;
  };

  const handleSend = async (overrideContent?: string, regenerate = false) => {
    const rawPrompt = (overrideContent ?? input).trim();
    const prompt =
      !overrideContent && quickSelectionText && rawPrompt
        ? `${rawPrompt}\n\n> ${quickSelectionText}`
        : rawPrompt;
    const attachedImages = regenerate ? [] : pendingImages;
    const attachedDocs = regenerate ? [] : pendingDocs;
    if (
      (!prompt && attachedImages.length === 0 && attachedDocs.length === 0 && !regenerate) ||
      streaming
    ) {
      return;
    }
    const effectivePrompt =
      prompt ||
      (attachedDocs.length > 0
        ? tx("请阅读并总结这份文档的核心要点。", "Please read and summarize the attached document(s).")
        : tx("请分析这张图片。", "Please analyze this image."));

    if (enabledProviders.length === 0) {
      setNotice(t("chat.unconfiguredDesc"));
      return;
    }

    let targetConvId = activeConvId;
    if (!targetConvId) {
      const created = await api.createChatConversation({
        title: effectivePrompt.slice(0, 32) || t("chat.newChat"),
        provider_id: selectedProviderId || null,
        model: selectedModel || null,
        system_prompt: systemPrompt.trim() || null,
        temperature,
      });
      setConversations((prev) => [created, ...prev]);
      setActiveConvId(created.id);
      targetConvId = created.id;
    }

    const activeProv = enabledProviders.find((p) => p.id === selectedProviderId) ?? enabledProviders[0];
    const targetModel = selectedModel || activeProv.default_model;

    if (!regenerate) {
      setInput("");
      setPendingImages([]);
      setPendingDocs([]);
      setQuickSelectionText(null);
      setLastRagSources([]);
      const optSuffixParts: string[] = [];
      if (attachedImages.length > 0) optSuffixParts.push(`[附带 ${attachedImages.length} 张图片]`);
      if (attachedDocs.length > 0) {
        optSuffixParts.push(
          `[附件文档: ${attachedDocs.map((d) => d.filename).join("、")}]`
        );
      }
      const optimisticUser: ChatMessage = {
        id: `temp_user_${Date.now()}`,
        conversation_id: targetConvId,
        role: "user",
        content:
          effectivePrompt + (optSuffixParts.length > 0 ? `\n${optSuffixParts.join(" ")}` : ""),
        reasoning_content: null,
        provider_id: null,
        provider_name: null,
        model: null,
        prompt_tokens: 0,
        completion_tokens: 0,
        latency_ms: null,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);
    } else {
      setMessages((prev) =>
        prev.length > 0 && prev[prev.length - 1].role === "assistant" ? prev.slice(0, -1) : prev
      );
    }

    autoFollowRef.current = true;
    setIsScrolledUp(false);
    setShowAnchorMenu(false);
    setNotice(null);
    setStreaming(true);
    setStreamingContent("");
    setStreamingReasoning("");
    setStreamingTools([]);
    setPendingApproval(null);
    setStreamingModelLabel(`${activeProv.name} · ${targetModel}`);

    const controller = new AbortController();
    abortRef.current = controller;

    let receivedDone = false;
    setStreamElapsedSec(0);
    try {
      await streamChatTurn(
        targetConvId,
        {
          content: effectivePrompt || "continue",
          provider_id: activeProv.id,
          model: targetModel,
          system_prompt: systemPrompt,
          temperature,
          regenerate,
          agent_enabled: agentEnabled,
          auto_approve_writes: autoApproveWrites,
          rag_enabled: ragEnabled,
          images: attachedImages.map((img) => ({
            data_base64: img.data_base64,
            mime_type: img.mime_type,
            name: img.name,
          })),
          attachments: attachedDocs.map((d) => ({
            filename: d.filename,
            content: d.content,
            char_count: d.char_count,
          })),
        },
        {
          onMeta: (meta) => {
            setStreamingModelLabel(`${meta.provider_name} · ${meta.model}`);
            if (Array.isArray(meta.rag_sources) && meta.rag_sources.length > 0) {
              setLastRagSources(meta.rag_sources);
            }
            if (typeof meta.agent_enabled === "boolean") setAgentEnabled(meta.agent_enabled);
            if (typeof meta.auto_approve_writes === "boolean") {
              setAutoApproveWrites(meta.auto_approve_writes);
            }
            if (meta.tools_fallback) {
              setNotice(
                tx(
                  `当前模型 ${meta.model} 暂不支持工具调用，已自动降级为纯对话回复。`,
                  `Model ${meta.model} does not support tool calling; fell back to plain chat.`
                )
              );
            } else if (meta.failover_from) {
              setNotice(
                tx(
                  `主模型 ${meta.failover_from} 超时或异常，已自动切换至 ${meta.provider_name} / ${meta.model}`,
                  `Primary model ${meta.failover_from} failed/timed out; switched to ${meta.provider_name} / ${meta.model}`
                )
              );
            } else if (meta.auto_compacted) {
              setNotice(
                tx(
                  "对话上下文较长，已自动压缩更早历史并保留最近 8 条消息以加速响应。",
                  "Older turns were automatically compacted into a summary to keep context fast and focused."
                )
              );
            }
            if (meta.user_message) {
              setMessages((prev) => {
                const withoutTemp = prev.filter((m) => !m.id.startsWith("temp_user_"));
                if (withoutTemp.some((m) => m.id === meta.user_message!.id)) return withoutTemp;
                return [...withoutTemp, meta.user_message!];
              });
            }
            setConversations((prev) =>
              prev.map((c) =>
                c.id === meta.conversation_id
                  ? {
                      ...c,
                      title: meta.conversation_title,
                      provider_id: meta.provider_id,
                      model: meta.model,
                      estimated_context_tokens:
                        meta.estimated_context_tokens ?? c.estimated_context_tokens,
                      context_summary:
                        meta.context_summary !== undefined
                          ? meta.context_summary
                          : c.context_summary,
                    }
                  : c
              )
            );
          },
          onReasoning: (chunk) => {
            setStreamingReasoning((prev) => prev + chunk);
          },
          onDelta: (chunk) => {
            setStreamingContent((prev) => prev + chunk);
          },
          onToolCall: (tc) => {
            setStreamingTools((prev) => {
              const idx = prev.findIndex((item) => item.id === tc.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = { ...next[idx], ...tc };
                return next;
              }
              return [...prev, tc];
            });
          },
          onToolApprovalRequired: (tc) => {
            setPendingApproval(tc);
            setStreamingTools((prev) => {
              const idx = prev.findIndex((item) => item.id === tc.id);
              const updated: ChatToolCallRecord = {
                ...tc,
                status: "awaiting_approval",
              };
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = updated;
                return next;
              }
              return [...prev, updated];
            });
          },
          onToolResult: (tc) => {
            setPendingApproval((cur) => (cur && cur.id === tc.id ? null : cur));
            setStreamingTools((prev) => {
              const idx = prev.findIndex((item) => item.id === tc.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = tc;
                return next;
              }
              return [...prev, tc];
            });
          },
          onHeartbeat: (elapsedSec) => {
            setStreamElapsedSec(elapsedSec);
          },
          onDone: (savedMsg) => {
            receivedDone = true;
            setMessages((prev) => {
              if (prev.some((x) => x.id === savedMsg.id)) return prev;
              return [...prev, savedMsg];
            });
            setStreamingContent("");
            setStreamingReasoning("");
            setStreamingTools([]);
            setPendingApproval(null);
          },
          onError: (errMsg) => {
            setNotice(errMsg);
            setPendingApproval(null);
          },
        },
        controller.signal
      );
      if (!receivedDone && targetConvId) {
        try {
          setMessages(await api.listChatMessages(targetConvId));
        } catch {
          // ignore
        }
      }
      const latestConvs = await api.listChatConversations();
      setConversations(latestConvs);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setNotice(err instanceof Error ? err.message : String(err));
      }
      // Reload messages to ensure DB state stays consistent after abort or mobile drop
      if (targetConvId) {
        try {
          setMessages(await api.listChatMessages(targetConvId));
        } catch {
          // ignore
        }
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStreamingContent("");
      setStreamingReasoning("");
      setStreamingTools([]);
      setStreamElapsedSec(0);
      setPendingApproval(null);
    }
  };

  const handleToggleAgentMode = async () => {
    const next = !agentEnabled;
    setAgentEnabled(next);
    if (activeConvId) {
      try {
        const updated = await api.updateChatConversation(activeConvId, { agent_enabled: next });
        setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } catch {
        // ignore
      }
    }
  };

  const handleToggleAutoApproveWrites = async () => {
    const next = !autoApproveWrites;
    setAutoApproveWrites(next);
    if (activeConvId) {
      try {
        const updated = await api.updateChatConversation(activeConvId, {
          auto_approve_writes: next,
        });
        setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } catch {
        // ignore
      }
    }
  };

  const handleResolveApproval = async (
    decision: "approve" | "reject",
    enableAutoApprove = false
  ) => {
    if (!pendingApproval || !activeConvId || resolvingApproval) return;
    setResolvingApproval(true);
    try {
      const res = await api.resolveChatToolApproval(activeConvId, pendingApproval.approval_id, {
        decision,
        auto_approve_writes: enableAutoApprove,
      });
      if (res.auto_approve_writes) {
        setAutoApproveWrites(true);
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, auto_approve_writes: true } : c))
        );
      }
      setPendingApproval(null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingApproval(false);
    }
  };

  const handleAttachImageFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (!list.length) return;
      for (const file of list) {
        if (file.size > 6 * 1024 * 1024) {
          setNotice(tx("单张图片请小于 6MB", "Each image must be under 6MB"));
          continue;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Read image failed"));
          reader.readAsDataURL(file);
        }).catch(() => "");
        if (!dataUrl) continue;
        const commaIdx = dataUrl.indexOf(",");
        const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        setPendingImages((prev) =>
          prev.length >= 4
            ? prev
            : [
                ...prev,
                {
                  data_base64: b64,
                  mime_type: file.type || "image/png",
                  name: file.name || "image.png",
                  previewUrl: dataUrl,
                },
              ]
        );
      }
    },
    [tx]
  );

  const handleAttachDocFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      setUploadingDoc(true);
      try {
        for (const file of list) {
          if (pendingDocs.length >= 4) break;
          const res = await api.extractChatDocument(file);
          setPendingDocs((prev) =>
            prev.length >= 4
              ? prev
              : [
                  ...prev,
                  {
                    filename: res.filename,
                    content: res.extracted_text,
                    char_count: res.char_count,
                    truncated: res.truncated,
                    parser_engine: res.parser_engine,
                  },
                ]
          );
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setUploadingDoc(false);
      }
    },
    [pendingDocs.length]
  );

  const handleSaveDocToNotes = async (doc: ChatDocAttachment) => {
    setSavingDocName(doc.filename);
    try {
      const created = await api.createObsidianDoc({
        title: doc.filename.replace(/\.[^.]+$/, ""),
        subdir: "InboxDocs",
        body: doc.content,
        tags: ["chat-attachment"],
      });
      setNotice(
        tx(
          `已将「${doc.filename}」存为知识笔记：${created.rel_path}`,
          `Saved "${doc.filename}" to Knowledge Notes: ${created.rel_path}`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDocName(null);
    }
  };

  const copyTextSafe = async (msgId: string, text: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedId(msgId);
      window.setTimeout(() => setCopiedId((cur) => (cur === msgId ? null : cur)), 1500);
    } catch {
      setNotice(tx("复制失败，请长按文本手动复制。", "Copy failed; please copy manually."));
    }
  };

  const handleCommitEditMessage = async (msg: ChatMessage) => {
    const trimmed = editingMsgText.trim();
    if (!trimmed || streaming) return;
    setEditingMsgId(null);
    setEditingMsgText("");
    if (activeConvId && !msg.id.startsWith("temp_")) {
      try {
        await api.truncateChatMessagesFrom(activeConvId, msg.id);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === msg.id);
      return idx >= 0 ? prev.slice(0, idx) : prev;
    });
    await handleSend(trimmed);
  };

  const handleFallbackAudioUpload = async (file: File) => {
    setNotice(tx("🎙️ 正在转写语音...", "🎙️ Transcribing voice..."));
    try {
      const res = await api.transcribeSpeech(file, file.name || "voice.m4a", locale.slice(0, 2));
      if (res.ok && res.text.trim()) {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${res.text.trim()}` : res.text.trim()));
        setNotice(null);
      } else {
        setNotice(
          res.error ||
            tx(
              "未识别到语音内容，请检查「工具/MCP → 语音转写」配置。",
              "Could not transcribe audio. Check Tools/MCP → Speech STT settings."
            )
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleVoiceDictation = async () => {
    if (voiceRecording && voiceSessionRef.current) {
      const session = voiceSessionRef.current;
      voiceSessionRef.current = null;
      setVoiceRecording(false);
      setNotice(tx("正在完成语音识别...", "Finishing voice transcription..."));
      const res = await session.stop();
      if (res.text.trim()) {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${res.text.trim()}` : res.text.trim()));
        setNotice(null);
      } else {
        setNotice(res.error || tx("未识别到语音内容", "No speech detected"));
      }
      return;
    }

    // On mobile HTTP LAN where iOS Safari blocks getUserMedia, fall back to native audio capture input
    if (!isVoiceSupported()) {
      audioCaptureInputRef.current?.click();
      return;
    }

    try {
      setNotice(tx("🎙️ 正在聆听，再次点击麦克风结束...", "🎙️ Listening... click mic again to finish"));
      const session = await startVoiceCapture({
        lang: locale,
        onInterim: (interim) => {
          if (interim) setInput(interim);
        },
      });
      voiceSessionRef.current = session;
      setVoiceRecording(true);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleRegenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    void handleSend(lastUser.content, true);
  };

  const handleDeleteConv = async (id: string) => {
    await api.deleteChatConversation(id);
    const next = conversations.filter((c) => c.id !== id);
    setConversations(next);
    if (activeConvId === id) {
      setActiveConvId(next[0]?.id ?? null);
      setMessages([]);
    }
  };

  const handleTogglePin = async (conv: ChatConversation) => {
    const updated = await api.updateChatConversation(conv.id, { pinned: !conv.pinned });
    setConversations((prev) =>
      prev
        .map((c) => (c.id === updated.id ? updated : c))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned))
    );
  };

  const handleCommitRename = async (id: string) => {
    if (!renameText.trim()) {
      setRenamingId(null);
      return;
    }
    const updated = await api.updateChatConversation(id, { title: renameText.trim() });
    setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    setRenamingId(null);
  };

  const handleClearMessages = async () => {
    if (!activeConvId) return;
    await api.clearChatMessages(activeConvId);
    setMessages([]);
    setShowSummary(false);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConvId
          ? {
              ...c,
              message_count: 0,
              context_summary: null,
              summary_until_msg_id: null,
              estimated_context_tokens: 0,
            }
          : c
      )
    );
  };

  const handleCompactContext = async () => {
    if (!activeConvId || compacting || streaming) return;
    setCompacting(true);
    try {
      const res = await api.compactChatConversation(activeConvId);
      if (res.compacted) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === activeConvId
              ? {
                  ...c,
                  context_summary: res.context_summary,
                  summary_until_msg_id: res.summary_until_msg_id,
                  estimated_context_tokens: res.estimated_context_tokens,
                }
              : c
          )
        );
        setShowSummary(true);
        setNotice(
          tx(
            `已压缩 ${res.compacted_messages} 条较早消息（保留最近 ${res.kept_recent_messages} 条原文），当前约 ${res.estimated_context_tokens} tokens`,
            `Compacted ${res.compacted_messages} older messages (kept ${res.kept_recent_messages} recent), ~${res.estimated_context_tokens} tokens`
          )
        );
      } else {
        setNotice(
          tx(
            `当前未压缩消息仅 ${res.kept_recent_messages} 条，暂无需压缩上下文`,
            `Only ${res.kept_recent_messages} uncompacted messages — no compaction needed yet`
          )
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setCompacting(false);
    }
  };

  const handleExportObsidian = async () => {
    if (!activeConvId) return;
    try {
      const res = await api.exportChatNote(activeConvId);
      setNotice(`${t("chat.exported")}${res.rel_path}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDistillChatToSkill = async () => {
    if (!activeConvId || distillingSkill || streaming || messages.length === 0) return;
    setDistillingSkill(true);
    setNotice(tx("正在总结当前对话并提炼为本地技能模板...", "Distilling conversation into a reusable skill..."));
    try {
      const res = await api.convertChatToSkill(activeConvId, false);
      setSkillDraftModal({
        ...res.draft,
        generatedByLlm: res.generated_by_llm,
      });
      setNotice(null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setDistillingSkill(false);
    }
  };

  const handleSaveDistilledSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillDraftModal || !skillDraftModal.name.trim() || !skillDraftModal.prompt_template.trim() || savingDistilledSkill) {
      return;
    }
    setSavingDistilledSkill(true);
    try {
      const saved = await api.createSkill({
        name: skillDraftModal.name.trim(),
        slug: skillDraftModal.slug.trim() || undefined,
        description: (skillDraftModal.description || "").trim() || null,
        category: skillDraftModal.category || "general",
        prompt_template: skillDraftModal.prompt_template.trim(),
        recommended_tools: skillDraftModal.recommended_tools || [],
        enabled: true,
      });
      setSkillDraftModal(null);
      setSkills(await api.listSkills(true));
      setNotice(
        tx(
          `已保存本地技能「${saved.name}」（/${saved.slug}），随时可在对话框输入 / 调用或在插件中心管理。`,
          `Saved local skill "${saved.name}" (/${saved.slug}). Type / in Chat to invoke anytime.`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDistilledSkill(false);
    }
  };

  const handleSaveToInbox = async (msg: ChatMessage) => {
    try {
      await api.createInbox({
        raw_content: `[AI Chat · ${msg.model || "LLM"}]\n${msg.content}`,
        source: "desktop_quick",
        content_type: "text",
        auto_triage: true,
        async_triage: true,
      });
      setNotice(t("chat.savedToInbox"));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const starterPrompts = [
    tx("帮我拆解今天最重要且最容易产出的 3 件事", "Break down my top 3 highest-impact tasks for today"),
    tx("帮我从商业模式、护城河与风险三个维度分析一个项目想法", "Analyze a startup idea by monetization, moat, and risks"),
    tx("把下面这段零散思路整理成结构清晰的行动清单", "Turn rough notes into a clear, actionable checklist"),
    tx("用简洁专业的双语风格帮我润色一封对外沟通邮件", "Polish a concise bilingual business outreach email"),
  ];

  const currentSelectValue =
    selectedProviderId && selectedModel ? `${selectedProviderId}::${selectedModel}` : "";

  return (
    <div className="flex h-[calc(100dvh-7.75rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] min-h-[360px] gap-4 md:h-[calc(100vh-5.5rem)]">
      {/* Mobile Sidebar Tap-to-Dismiss Backdrop */}
      {showSidebar && (
        <div
          className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[1px] md:hidden"
          onClick={() => setShowSidebar(false)}
        />
      )}

      {/* Left Conversations Sidebar (compact drawer on mobile) */}
      {showSidebar && (
        <aside className="hm-surface-card flex w-64 shrink-0 flex-col rounded-2xl border border-slate-800 bg-slate-900/65 p-3 max-md:fixed max-md:bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] max-md:left-2 max-md:top-[calc(env(safe-area-inset-top,0px)+5.75rem)] max-md:z-40 max-md:w-[216px] max-md:max-w-[62vw] max-md:bg-slate-900/95 max-md:p-2 max-md:shadow-2xl">
          <div className="mb-2.5 flex items-center gap-1.5 max-md:mb-2">
            <button
              type="button"
              onClick={() => {
                void handleNewChat();
                if (window.innerWidth < 768) setShowSidebar(false);
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 max-md:px-2 max-md:py-1.5 max-md:text-[11px]"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("chat.newChat")}
            </button>
            <button
              type="button"
              onClick={() => setShowSidebar(false)}
              className="rounded-xl border border-slate-800 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 md:hidden"
              aria-label="Hide sidebar"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Built-in Role Bots Quick-Launch */}
          {bots.length > 0 && (
            <div className="mb-2.5 space-y-1 border-b border-slate-800/80 pb-2.5 max-md:mb-2 max-md:pb-2">
              <div className="flex items-center justify-between px-1 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                <span>{tx("预置角色 Bot", "Role Bots")}</span>
                <span className="text-[9px] font-normal normal-case text-slate-600 max-md:hidden">
                  {tx("点选直聊 / 可改设定", "Click to chat")}
                </span>
              </div>
              <div className="space-y-1">
                {bots.map((bot) => (
                  <div
                    key={bot.id}
                    className="group flex items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-950/55 px-2 py-1.5 transition hover:border-indigo-500/45 hover:bg-slate-900/90 max-md:rounded-lg max-md:px-1.5 max-md:py-1"
                  >
                    <button
                      type="button"
                      onClick={() => void handleStartBotChat(bot)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left max-md:gap-1.5"
                      title={bot.description}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-900 max-md:h-5 max-md:w-5">
                        {renderBotIcon(bot.icon, "h-3.5 w-3.5 max-md:h-3 max-md:w-3")}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-slate-200">
                          {bot.name}
                        </span>
                        <span className="block truncate text-[9px] text-slate-500 max-md:hidden">
                          {bot.description}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openBotEditor(bot);
                      }}
                      className="shrink-0 rounded-md p-1 text-slate-500 opacity-70 transition hover:bg-slate-800 hover:text-indigo-300 group-hover:opacity-100"
                      title={tx("修改初始上下文", "Edit initial context")}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <input
            value={searchConv}
            onChange={(e) => setSearchConv(e.target.value)}
            placeholder={t("chat.searchConv")}
            className="mb-2.5 w-full rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500 max-md:mb-1.5 max-md:px-2 max-md:py-1 max-md:text-[11px]"
          />

          <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
            {filteredConvs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500 max-md:p-2.5 max-md:text-[11px]">
                {t("chat.noConversations")}
              </div>
            ) : (
              filteredConvs.map((c) => {
                const isActive = c.id === activeConvId;
                return (
                  <div
                    key={c.id}
                    onClick={() => {
                      setActiveConvId(c.id);
                      if (window.innerWidth < 768) setShowSidebar(false);
                    }}
                    className={`group cursor-pointer rounded-xl border px-2.5 py-2 transition max-md:rounded-lg max-md:px-2 max-md:py-1.5 ${
                      isActive
                        ? "border-indigo-500/45 bg-indigo-600/15"
                        : "border-transparent hover:border-slate-800 hover:bg-slate-950/60"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      {c.pinned && <Pin className="h-3 w-3 shrink-0 text-amber-400" />}
                      {renamingId === c.id ? (
                        <input
                          autoFocus
                          value={renameText}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameText(e.target.value)}
                          onBlur={() => void handleCommitRename(c.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleCommitRename(c.id);
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          className="w-full rounded border border-indigo-500 bg-slate-950 px-1.5 py-0.5 text-xs text-slate-100 outline-none"
                        />
                      ) : (
                        <span
                          className={`flex-1 truncate text-xs font-medium max-md:text-[11px] ${
                            isActive ? "text-indigo-200" : "text-slate-200"
                          }`}
                        >
                          {c.title}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-1 text-[10px] text-slate-500 max-md:mt-0.5 max-md:text-[9px]">
                      <span className="truncate font-mono">{c.model || "-"}</span>
                      <div className="hidden items-center gap-1 group-hover:flex">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleTogglePin(c);
                          }}
                          title={c.pinned ? t("chat.unpin") : t("chat.pin")}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-amber-400"
                        >
                          <Pin className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(c.id);
                            setRenameText(c.title);
                          }}
                          title={t("chat.rename")}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteConv(c.id);
                          }}
                          title={t("chat.delete")}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Main Chat Pane */}
      <div className="hm-surface-card flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/55">
        {/* Top Chat Toolbar with Model Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/50 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSidebar((v) => !v)}
              className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-slate-100"
              title={t("chat.conversations")}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
              {enabledProviders.length > 0 ? (
                <select
                  value={currentSelectValue}
                  onChange={(e) => void handleModelSelectionChange(e.target.value)}
                  className="max-w-[165px] rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-100 outline-none focus:border-indigo-500 sm:max-w-[260px] sm:px-2.5"
                  aria-label={t("chat.selectModel")}
                >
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
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate("llm")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/20"
                >
                  {t("chat.noEnabledModels")} · {t("chat.goConfigLlm")}
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              disabled={streaming}
              onClick={() => void handleToggleAgentMode()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition disabled:opacity-50 ${
                agentEnabled
                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700"
              }`}
              title={tx(
                "开启后 AI 可调用待办、提醒、收件箱、Obsidian、投研和错题本工具",
                "Allow AI to call local Todos, Reminders, Inbox, Obsidian, Investing & Study tools"
              )}
            >
              <Wrench className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {agentEnabled ? tx("智能体", "Agent") : tx("纯对话", "Chat")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setRagEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                ragEnabled
                  ? "border-violet-500/55 bg-violet-500/15 text-violet-200"
                  : "border-slate-800 bg-slate-900 text-slate-300 hover:border-violet-500/40 hover:text-violet-300"
              }`}
              title={tx(
                "开启后每轮自动用混合语义检索关联你的「知识笔记」并注入参考上下文",
                "Auto-retrieve relevant Knowledge Notes (FTS5 + Semantic RAG) for every turn"
              )}
            >
              <BookOpen className="h-3.5 w-3.5 text-violet-400" />
              <span className="hidden lg:inline">{tx("知识库", "Notes RAG")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSkillsDrawer(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300"
              title={tx("管理个人技能库（输入框键入 / 快捷呼出）", "Manage Personal Skills (type / in Chat)")}
            >
              <Wand2 className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden lg:inline">{tx("技能", "Skills")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowToolsDrawer(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300"
              title={tx("查看工具清单、按工具启停或挂载外部 MCP 服务", "Manage Agent Tools & External MCP Servers")}
            >
              <Plug className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden lg:inline">{tx("工具/MCP", "Tools/MCP")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMemoryDrawer(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300"
              title={tx("管理长期个人记忆并同步至 Obsidian", "Manage Long-Term Memory & Obsidian Sync")}
            >
              <Brain className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{tx("记忆", "Memory")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowParams((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                showParams
                  ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                  : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
              }`}
              title={t("chat.systemPrompt")}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{tx("参数", "Params")}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("llm")}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300"
              title={t("chat.configLlm")}
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("chat.configLlm")}</span>
            </button>
            {activeConvId && messages.length > 0 && (
              <>
                {typeof activeConv?.estimated_context_tokens === "number" &&
                  activeConv.estimated_context_tokens > 0 && (
                    <span
                      className="hidden rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1 font-mono text-[10px] text-slate-400 md:inline-flex"
                      title={tx("当前发送给模型的估算上下文 Token 数", "Estimated context tokens sent to LLM")}
                    >
                      ~
                      {activeConv.estimated_context_tokens >= 1000
                        ? `${(activeConv.estimated_context_tokens / 1000).toFixed(1)}k`
                        : activeConv.estimated_context_tokens}{" "}
                      tok
                    </span>
                  )}
                <button
                  type="button"
                  disabled={compacting || streaming || messages.length < 7}
                  onClick={() => void handleCompactContext()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/40 hover:text-indigo-300 disabled:opacity-40"
                  title={tx(
                    "将较早对话压缩为摘要（保留最近 6 条原文），节省 Token 并避免模型超时",
                    "Compact older turns into a rolling summary (keeps last 6 messages verbatim)"
                  )}
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">
                    {compacting ? tx("压缩中...", "Compacting...") : tx("压缩上下文", "Compact")}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={distillingSkill || streaming}
                  onClick={() => void handleDistillChatToSkill()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-40"
                  title={tx(
                    "总结当前对话方法论与提示词，一键转化为可复用的本地个人技能",
                    "Summarize this conversation into a reusable local Personal Skill"
                  )}
                >
                  <Wand2 className={`h-3.5 w-3.5 text-amber-400 ${distillingSkill ? "animate-pulse" : ""}`} />
                  <span className="hidden xl:inline">
                    {distillingSkill ? tx("提炼中...", "Distilling...") : tx("转为技能", "To Skill")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportObsidian()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300"
                  title={t("chat.exportObsidian")}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearMessages()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                  title={t("chat.clearChat")}
                >
                  <Eraser className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Collapsible System Prompt & Temperature Controls */}
        {showParams && (
          <div className="grid grid-cols-1 gap-3 border-b border-slate-800 bg-slate-950/60 px-4 py-3 text-xs md:grid-cols-3">
            <label className="space-y-1 md:col-span-2">
              <span className="text-[11px] text-slate-400">{t("chat.systemPrompt")}</span>
              <textarea
                rows={3}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                onBlur={() => {
                  if (activeConvId) {
                    void api.updateChatConversation(activeConvId, { system_prompt: systemPrompt });
                  }
                }}
                placeholder={tx(
                  "例如：你是一个精炼高效的个人策略与技术顾问，回答条理清晰、直击重点。",
                  "e.g. You are a concise personal strategy and engineering advisor."
                )}
                className="w-full resize-y rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs leading-relaxed text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>{t("chat.temperature")}</span>
                <span className="font-mono text-indigo-300">{temperature.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={temperature}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setTemperature(val);
                  if (activeConvId) {
                    void api.updateChatConversation(activeConvId, { temperature: val });
                  }
                }}
                className="w-full accent-indigo-500"
              />
              <div className="mt-2.5 space-y-1.5 border-t border-slate-800 pt-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>{tx("启用个人助理工具 (Agent)", "Enable Personal Agent Tools")}</span>
                  <input
                    type="checkbox"
                    checked={agentEnabled}
                    onChange={() => void handleToggleAgentMode()}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>{tx("本对话自动确认写入操作", "Auto-approve write actions")}</span>
                  <input
                    type="checkbox"
                    disabled={!agentEnabled}
                    checked={autoApproveWrites}
                    onChange={() => void handleToggleAutoApproveWrites()}
                    className="h-3.5 w-3.5 accent-amber-500 disabled:opacity-40"
                  />
                </label>
              </div>
            </label>
          </div>
        )}

        {notice && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
            <span className="break-all">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 text-slate-400 hover:text-slate-100"
            >
              ✕
            </button>
          </div>
        )}

        {activeConv?.context_summary && (
          <div className="mx-4 mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
            <button
              type="button"
              onClick={() => setShowSummary((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left font-medium"
            >
              <span className="inline-flex items-center gap-1.5">
                <Minimize2 className="h-3.5 w-3.5 text-emerald-400" />
                {tx(
                  "已启用历史上下文压缩摘要（更早消息已折叠，发送新消息时自动带入）",
                  "Rolling context summary active (older turns folded automatically)"
                )}
              </span>
              {showSummary ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
            {showSummary && (
              <div className="mt-2 whitespace-pre-wrap border-t border-emerald-500/20 pt-2 text-[11px] leading-relaxed text-slate-200">
                {activeConv.context_summary}
              </div>
            )}
          </div>
        )}

        {/* Message List + Floating Scroll & Prompt Anchor Controls */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={messageListRef}
            onScroll={handleMessageScroll}
            onWheel={handleMessageWheel}
            onTouchStart={handleMessageTouchStart}
            onTouchMove={handleMessageTouchMove}
            className="flex-1 space-y-4 overflow-y-auto px-4 py-4 pb-14"
          >
          {enabledProviders.length === 0 && messages.length === 0 ? (
            <div className="mx-auto my-10 max-w-lg space-y-4 rounded-2xl border border-slate-800 bg-slate-950/60 p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-400">
                <MessageSquare className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-sm font-semibold text-slate-100">
                  {t("chat.unconfiguredTitle")}
                </h2>
                <p className="text-xs leading-relaxed text-slate-400">
                  {t("chat.unconfiguredDesc")}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5 text-[11px] text-slate-300">
                {["DeepSeek", "智谱 GLM", "通义千问", "ChatGPT", "Gemini", "Claude", "Custom / Ollama"].map(
                  (v) => (
                    <span
                      key={v}
                      className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5"
                    >
                      {v}
                    </span>
                  )
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate("llm")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Settings className="h-3.5 w-3.5" />
                {t("chat.goConfigLlm")}
              </button>
            </div>
          ) : messages.length === 0 && !streaming ? (
            <div className="mx-auto my-6 max-w-2xl space-y-5 text-center">
              {(() => {
                const matchedBot =
                  bots.find(
                    (b) =>
                      b.id === activeBotId ||
                      (activeConv?.system_prompt &&
                        activeConv.system_prompt.trim() === b.system_prompt.trim())
                  ) ?? null;
                const activeStarters =
                  matchedBot && matchedBot.starter_prompts.length > 0
                    ? matchedBot.starter_prompts
                    : starterPrompts;
                return (
                  <>
                    <div className="space-y-1.5">
                      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-400">
                        {matchedBot ? renderBotIcon(matchedBot.icon, "h-5 w-5") : <Sparkles className="h-5 w-5" />}
                      </div>
                      <h2 className="text-base font-semibold text-slate-100">
                        {matchedBot ? matchedBot.name : t("chat.emptyTitle")}
                      </h2>
                      <p className="text-xs text-slate-400">
                        {matchedBot ? matchedBot.description : t("chat.emptySubtitle")}
                      </p>
                      {matchedBot && (
                        <button
                          type="button"
                          onClick={() => openBotEditor(matchedBot)}
                          className="mt-1 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-[11px] text-indigo-300 hover:border-indigo-500/50"
                        >
                          <Pencil className="h-3 w-3" />
                          {tx("查看 / 修改当前角色初始上下文", "Edit Bot Initial Context")}
                        </button>
                      )}
                    </div>

                    {!matchedBot && bots.length > 0 && (
                      <div className="space-y-2 text-left">
                        <div className="text-[11px] font-medium text-slate-400">
                          {tx("选择一个预置角色直接对话（点击右上角铅笔可改初始上下文）：", "Pick a Role Bot to start chatting (editable initial context):")}
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          {bots.map((bot) => (
                            <div
                              key={bot.id}
                              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/65 p-3 transition hover:border-indigo-500/50 hover:bg-slate-900/90"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleStartBotChat(bot)}
                                  className="flex items-center gap-2 text-left"
                                >
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900">
                                    {renderBotIcon(bot.icon, "h-4 w-4")}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-100">
                                    {bot.name}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openBotEditor(bot)}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-indigo-300"
                                  title={tx("修改初始上下文", "Edit initial context")}
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              </div>
                              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                                {bot.description}
                              </p>
                              <button
                                type="button"
                                onClick={() => void handleStartBotChat(bot)}
                                className="mt-2.5 w-full rounded-lg border border-indigo-500/35 bg-indigo-500/15 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/25"
                              >
                                {tx("开始对话 →", "Chat Now →")}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                      {activeStarters.map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => void handleSend(sp)}
                          className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-300 transition hover:border-indigo-500/45 hover:bg-slate-900"
                        >
                          {sp}
                        </button>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          ) : (
            <>
              {messages.map((m, idx) => {
                const isUser = m.role === "user";
                const isLastAssistant = !isUser && idx === messages.length - 1;
                const isHighlighted = highlightedMsgId === m.id;
                return (
                  <div
                    key={m.id}
                    ref={(el) => {
                      messageNodeMapRef.current[m.id] = el;
                    }}
                    className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    {!isUser && (
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}
                    <div
                      className={`max-w-[85%] space-y-1.5 rounded-2xl px-3.5 py-2.5 transition-shadow duration-300 ${
                        isUser
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-800 bg-slate-950/75 text-slate-200"
                      } ${
                        isHighlighted
                          ? "ring-2 ring-amber-400/90 ring-offset-2 ring-offset-slate-950"
                          : ""
                      }`}
                    >
                      {!isUser && m.reasoning_content && (
                        <ReasoningBlock text={m.reasoning_content} label={t("chat.thinking")} />
                      )}
                      {!isUser && m.tool_calls && m.tool_calls.length > 0 && (
                        <ToolCallsBlock calls={m.tool_calls} tx={tx} />
                      )}
                      {isUser ? (
                        editingMsgId === m.id ? (
                          <div className="w-full min-w-[220px] space-y-2 sm:min-w-[340px]">
                            <textarea
                              rows={3}
                              value={editingMsgText}
                              onChange={(e) => setEditingMsgText(e.target.value)}
                              className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs leading-relaxed text-slate-100 placeholder:text-slate-400 outline-none focus:border-indigo-400"
                              autoFocus
                            />
                            <div className="flex items-center justify-end gap-1.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(null);
                                  setEditingMsgText("");
                                }}
                                className="rounded-lg bg-white/15 px-2.5 py-1 text-white/90 hover:bg-white/25 hover:text-white"
                              >
                                {tx("取消", "Cancel")}
                              </button>
                              <button
                                type="button"
                                disabled={!editingMsgText.trim() || streaming}
                                onClick={() => void handleCommitEditMessage(m)}
                                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                              >
                                <Send className="h-3 w-3" />
                                {tx("保存并重发", "Save & Resend")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                              {m.content}
                            </div>
                            <div className="flex items-center justify-end gap-1.5 border-t border-white/20 pt-1 text-[10px] text-white/85">
                              <button
                                type="button"
                                onClick={() => void copyTextSafe(m.id, m.content)}
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-white/15 hover:text-white"
                              >
                                {copiedId === m.id ? (
                                  <Check className="h-3 w-3 text-emerald-300" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {copiedId === m.id ? t("chat.copied") : t("chat.copy")}
                              </button>
                              {!streaming && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsgId(m.id);
                                    setEditingMsgText(m.content);
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-white/15 hover:text-white"
                                >
                                  <Pencil className="h-3 w-3" />
                                  {tx("重新编辑", "Edit")}
                                </button>
                              )}
                            </div>
                          </>
                        )
                      ) : (
                        <MarkdownContent content={m.content} />
                      )}

                      {!isUser && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/70 pt-1.5 text-[10px] text-slate-500">
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-indigo-300">
                            {m.provider_name ? `${m.provider_name} · ` : ""}
                            {m.model || "LLM"}
                          </span>
                          {(m.prompt_tokens > 0 || m.completion_tokens > 0) && (
                            <span className="font-mono">
                              {m.prompt_tokens + m.completion_tokens} tok
                            </span>
                          )}
                          {m.latency_ms ? (
                            <span className="font-mono">{(m.latency_ms / 1000).toFixed(1)}s</span>
                          ) : null}

                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void copyTextSafe(m.id, m.content)}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                            >
                              {copiedId === m.id ? (
                                <Check className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedId === m.id ? t("chat.copied") : t("chat.copy")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setInput(m.content)}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                              title={tx("载入输入框重新编辑", "Load into composer to edit")}
                            >
                              <Pencil className="h-3 w-3" />
                              {tx("重新编辑", "Edit")}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveToInbox(m)}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                            >
                              <Inbox className="h-3 w-3" />
                              {t("chat.saveInbox")}
                            </button>
                            {isLastAssistant && !streaming && (
                              <button
                                type="button"
                                onClick={handleRegenerate}
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                              >
                                <RotateCcw className="h-3 w-3" />
                                {t("chat.regenerate")}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    {isUser && (
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
                        <User className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Live Streaming Bubble */}
              {streaming && (
                <div className="flex gap-3">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400">
                    <Bot className="h-4 w-4 animate-pulse" />
                  </div>
                  <div className="max-w-[85%] space-y-2 rounded-2xl border border-indigo-500/40 bg-slate-950/80 px-3.5 py-2.5 text-slate-200">
                    <div className="flex items-center gap-2 text-[10px] text-indigo-300">
                      <span className="h-1.5 w-1.5 animate-ping rounded-full bg-indigo-400" />
                      <span className="font-mono">{streamingModelLabel}</span>
                      <span className="text-slate-400">
                        {t("chat.streaming")}
                        {streamElapsedSec > 0 ? ` (${streamElapsedSec}s)` : ""}
                      </span>
                    </div>
                    {streamingReasoning && (
                      <ReasoningBlock
                        text={streamingReasoning}
                        label={t("chat.thinking")}
                        defaultOpen
                      />
                    )}
                    {streamingTools.length > 0 && (
                      <ToolCallsBlock calls={streamingTools} tx={tx} defaultOpen />
                    )}
                    {pendingApproval && (
                      <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-100">
                        <div className="flex items-center gap-1.5 font-medium text-amber-300">
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                          <span>
                            {tx(
                              `写入操作需二次确认：${pendingApproval.label || pendingApproval.name}`,
                              `Write Confirmation Required: ${pendingApproval.label || pendingApproval.name}`
                            )}
                          </span>
                        </div>
                        <pre className="max-h-36 overflow-auto rounded-lg border border-amber-500/25 bg-slate-950/70 p-2 font-mono text-[11px] text-slate-200">
                          {JSON.stringify(pendingApproval.arguments || {}, null, 2)}
                        </pre>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={resolvingApproval}
                            onClick={() => void handleResolveApproval("approve", false)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {tx("确认执行", "Approve")}
                          </button>
                          <button
                            type="button"
                            disabled={resolvingApproval}
                            onClick={() => void handleResolveApproval("approve", true)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/20 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {tx("确认且本对话自动确认", "Approve & Auto-Approve Thread")}
                          </button>
                          <button
                            type="button"
                            disabled={resolvingApproval}
                            onClick={() => void handleResolveApproval("reject", false)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            {tx("拒绝", "Reject")}
                          </button>
                        </div>
                      </div>
                    )}
                    {streamingContent && <MarkdownContent content={streamingContent} />}
                  </div>
                </div>
              )}
              <div ref={scrollEndRef} />
            </>
          )}
          </div>

          {/* Floating Prompt Anchor Outline & Jump-to-Latest Controls */}
          {(userMessages.length > 0 || isScrolledUp) && (
            <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex flex-col items-end gap-2">
              {showAnchorMenu && userMessages.length > 0 && (
                <div className="pointer-events-auto flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/95 shadow-2xl backdrop-blur-md sm:w-80">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-100">
                      <ListOrdered className="h-3.5 w-3.5 text-indigo-400" />
                      <span>
                        {tx(
                          `历史提问锚点 (${userMessages.length})`,
                          `Prompt Anchors (${userMessages.length})`
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => stepUserAnchor(-1)}
                        className="rounded-md border border-slate-700/80 bg-slate-950/80 p-1 text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
                        title={tx("上一条提问", "Previous prompt")}
                        aria-label={tx("上一条提问", "Previous prompt")}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => stepUserAnchor(1)}
                        className="rounded-md border border-slate-700/80 bg-slate-950/80 p-1 text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
                        title={tx("下一条提问", "Next prompt")}
                        aria-label={tx("下一条提问", "Next prompt")}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAnchorMenu(false)}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                        aria-label={tx("关闭", "Close")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-64 divide-y divide-slate-800/70 overflow-y-auto">
                    {userMessages.map((um, uIdx) => {
                      const isActive = activeUserMsgId === um.id;
                      const preview = um.content.replace(/\s+/g, " ").trim() || tx("(空消息)", "(Empty)");
                      const timeLabel = (() => {
                        if (!um.created_at) return "";
                        const d = new Date(um.created_at);
                        if (Number.isNaN(d.getTime())) return "";
                        return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                      })();
                      return (
                        <button
                          key={um.id}
                          type="button"
                          onClick={() => jumpToMessage(um.id)}
                          className={`flex w-full items-start gap-2 px-3 py-2 text-left transition ${
                            isActive
                              ? "bg-indigo-600/20 text-indigo-100"
                              : "text-slate-300 hover:bg-slate-800/70 hover:text-slate-100"
                          }`}
                        >
                          <span
                            className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              isActive
                                ? "bg-indigo-500 text-white"
                                : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            #{uIdx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-[11px] leading-snug">{preview}</div>
                            {timeLabel && (
                              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                                {timeLabel}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pointer-events-auto flex items-center gap-1.5">
                {userMessages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAnchorMenu((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium shadow-lg backdrop-blur-md transition active:scale-95 ${
                      showAnchorMenu
                        ? "border-indigo-500/70 bg-indigo-600 text-white"
                        : "border-slate-700/90 bg-slate-900/90 text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
                    }`}
                    title={tx("一键定位到本对话中所有历史提问", "Jump to any user prompt in this thread")}
                  >
                    <ListOrdered className="h-3.5 w-3.5" />
                    <span>{tx("提问锚点", "Prompts")}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                        showAnchorMenu
                          ? "bg-white/20 text-white"
                          : "bg-slate-800 text-indigo-300"
                      }`}
                    >
                      {userMessages.length}
                    </span>
                  </button>
                )}

                {isScrolledUp && (
                  <button
                    type="button"
                    onClick={() => scrollToBottom("smooth")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/50 bg-indigo-600/95 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-md transition hover:bg-indigo-500 active:scale-95"
                    title={tx("一键回到最新输出位置", "Jump back to latest output")}
                  >
                    {streaming && (
                      <span className="h-1.5 w-1.5 animate-ping rounded-full bg-emerald-300" />
                    )}
                    <ArrowDown className="h-3.5 w-3.5" />
                    <span>{streaming ? tx("回到最新输出", "Live Bottom") : tx("回到最新", "Latest")}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Input Bar */}
        <div
          className="relative border-t border-slate-800/80 bg-slate-950/55 p-3"
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const dropped = Array.from(e.dataTransfer?.files || []);
            if (dropped.length === 0) return;
            const imgs = dropped.filter((f) => f.type.startsWith("image/"));
            const docs = dropped.filter((f) => !f.type.startsWith("image/"));
            if (imgs.length > 0) void handleAttachImageFiles(imgs);
            if (docs.length > 0) void handleAttachDocFiles(docs);
          }}
        >
          {/* Slash Command Skill Picker */}
          {matchedSlashSkills.length > 0 && (
            <div className="absolute bottom-full left-3 right-3 z-30 mb-1.5 max-h-60 overflow-y-auto rounded-xl border border-indigo-500/40 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md">
              <div className="px-2 py-1 text-[10px] text-slate-400">
                {tx("个人技能快捷指令（↑/↓ 选择，Enter/Tab 填充）", "Personal Skills (↑/↓ select, Enter/Tab insert)")}
              </div>
              {matchedSlashSkills.map((sk, idx) => (
                <button
                  key={sk.id}
                  type="button"
                  onClick={() => applySkill(sk)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                    idx === slashIndex
                      ? "bg-indigo-600/25 text-indigo-100"
                      : "text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono text-[11px] text-indigo-300">/{sk.slug}</span>
                    <span className="ml-2 font-medium text-slate-100">{sk.name}</span>
                    {sk.description && (
                      <span className="ml-2 truncate text-[10px] text-slate-400">
                        {sk.description}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {sk.category}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Knowledge RAG Sources Strip */}
          {lastRagSources.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[10px] text-violet-200">
              <BookOpen className="h-3 w-3 shrink-0 text-violet-400" />
              <span>{tx("本轮引用知识笔记：", "Cited Notes:")}</span>
              {lastRagSources.map((src) => (
                <button
                  key={src.doc_id}
                  type="button"
                  onClick={() => onNavigate("obsidian", { docId: src.doc_id })}
                  className="rounded border border-violet-500/40 bg-slate-950/60 px-1.5 py-0.5 text-violet-200 hover:bg-violet-500/20"
                  title={src.rel_path}
                >
                  [{src.index}] {src.title}
                </button>
              ))}
            </div>
          )}

          {/* Global Selection Quick-Ask Banner */}
          {quickSelectionText && (
            <div className="mb-2 space-y-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <p className="line-clamp-2 text-[11px] text-slate-200">
                  “{quickSelectionText}”
                </p>
                <button
                  type="button"
                  onClick={() => setQuickSelectionText(null)}
                  className="shrink-0 text-slate-400 hover:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                {(
                  [
                    [tx("解释这段内容", "Explain"), tx("请用通俗清晰的方式解释以下内容：\n\n", "Please clearly explain the following:\n\n")],
                    [tx("精准翻译", "Translate"), tx("请将以下内容自然准确地翻译（中英互译）：\n\n", "Please translate the following naturally:\n\n")],
                    [tx("提炼要点", "Summarize"), tx("请提炼以下内容的核心要点与可执行结论：\n\n", "Summarize key points and takeaways:\n\n")],
                  ] as const
                ).map(([label, prefix]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      const txt = quickSelectionText;
                      setQuickSelectionText(null);
                      void handleSend(`${prefix}${txt}`);
                    }}
                    className="rounded-md border border-indigo-500/40 bg-slate-950/70 px-2 py-0.5 text-indigo-200 hover:bg-indigo-600/30"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Pending Document Attachment Chips */}
          {pendingDocs.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {pendingDocs.map((doc, idx) => (
                <div
                  key={`${doc.filename}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <FileText className="h-3.5 w-3.5 text-indigo-400" />
                  <span className="max-w-[160px] truncate font-medium">{doc.filename}</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {doc.char_count} {tx("字", "ch")}
                  </span>
                  <button
                    type="button"
                    disabled={savingDocName === doc.filename}
                    onClick={() => void handleSaveDocToNotes(doc)}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-violet-300 hover:bg-violet-500/20 disabled:opacity-50"
                    title={tx("一键存为知识笔记", "Save to Knowledge Notes")}
                  >
                    {savingDocName === doc.filename ? "..." : tx("存笔记", "Save Note")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDocs((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {pendingImages.length > 0 && (
            <div className="mb-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                {pendingImages.map((img, i) => (
                  <div
                    key={`${img.name || "img"}-${i}`}
                    className="relative h-14 w-14 overflow-hidden rounded-lg border border-slate-700 bg-slate-900"
                  >
                    <img
                      src={img.previewUrl}
                      alt={img.name || "attachment"}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPendingImages((prev) => prev.filter((_, idx) => idx !== i))
                      }
                      className="absolute right-0.5 top-0.5 rounded-full bg-slate-950/80 p-0.5 text-slate-200 hover:bg-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5 text-[10px]">
                {(
                  [
                    tx("解释这张图", "Explain this image"),
                    tx("提取图中文字", "Extract text"),
                    tx("识别金额帮我记账", "Record expense from receipt"),
                    tx("讲解这道题", "Explain this problem"),
                  ] as const
                ).map((quickPrompt) => (
                  <button
                    key={quickPrompt}
                    type="button"
                    onClick={() => void handleSend(quickPrompt)}
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                  >
                    {quickPrompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleAttachImageFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.docx,.doc,.md,.txt,.csv,.json,.yaml,.yml,.py,.ts,.tsx,.js,.jsx,.rs,.go,.sql,.html,.log"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleAttachDocFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={audioCaptureInputRef}
            type="file"
            accept="audio/*"
            capture="user"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFallbackAudioUpload(f);
              e.target.value = "";
            }}
          />
          <div className="rounded-2xl border border-slate-700/80 bg-slate-900/95 transition-colors focus-within:border-indigo-500/80">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setSlashIndex(0);
              }}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const imgFiles = items
                  .filter((it) => it.type.startsWith("image/"))
                  .map((it) => it.getAsFile())
                  .filter((f): f is File => f !== null);
                if (imgFiles.length > 0) {
                  void handleAttachImageFiles(imgFiles);
                }
              }}
              onKeyDown={(e) => {
                if (matchedSlashSkills.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashIndex((i) => (i + 1) % matchedSlashSkills.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashIndex((i) => (i - 1 + matchedSlashSkills.length) % matchedSlashSkills.length);
                    return;
                  }
                  if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    applySkill(matchedSlashSkills[slashIndex] || matchedSlashSkills[0]);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setInput("");
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={tx(
                "输入消息、键入 / 呼出个人技能，或拖入 PDF/Word/图片... (Enter 发送)",
                "Type a message, / for skills, or drop PDF/Word/images... (Enter to send)"
              )}
              className="max-h-44 min-h-[52px] w-full resize-none bg-transparent px-3.5 pb-1.5 pt-2.5 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 outline-none"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
              {/* Bottom-left: Image, Document, Screenshot, Write-Confirm Shield */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={streaming || pendingImages.length >= 4}
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-indigo-300 disabled:opacity-40"
                  title={tx("上传图片（也支持直接粘贴截图，最多 4 张）", "Attach images (or paste screenshot, max 4)")}
                >
                  <ImagePlus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={streaming || uploadingDoc || pendingDocs.length >= 4}
                  onClick={() => docInputRef.current?.click()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-indigo-300 disabled:opacity-40"
                  title={tx("上传文档（PDF / Word / Markdown / CSV / 代码，也支持拖入）", "Attach documents (PDF, DOCX, MD, CSV, code)")}
                >
                  <Paperclip className={`h-4 w-4 ${uploadingDoc ? "animate-pulse text-indigo-400" : ""}`} />
                </button>
                {isTauriRuntime() && (
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => void invokeTauriCommand("trigger_screenshot_ask")}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-indigo-300 disabled:opacity-40"
                    title={tx("截屏问 AI (⌥⇧S)", "Screenshot Q&A (⌥⇧S)")}
                  >
                    <Camera className="h-4 w-4" />
                  </button>
                )}
                {agentEnabled && (
                  <span className="group relative inline-flex">
                    <button
                      type="button"
                      disabled={streaming}
                      onClick={() => void handleToggleAutoApproveWrites()}
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition disabled:opacity-40 ${
                        autoApproveWrites
                          ? "bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                          : "text-emerald-400 hover:bg-slate-800 hover:text-emerald-300"
                      }`}
                      title={
                        autoApproveWrites
                          ? tx(
                              "当前：自动放行写入（点击恢复「写入二次确认」）",
                              "Auto-approve writes ON (click to require write confirmation)"
                            )
                          : tx(
                              "当前：写入二次确认已开启（AI 写入前弹窗确认，点击切换为自动放行）",
                              "Write confirmation ON (click to auto-approve writes in this chat)"
                            )
                      }
                      aria-label={
                        autoApproveWrites
                          ? tx("自动放行写入", "Auto-approve writes")
                          : tx("写入二次确认", "Confirm writes")
                      }
                    >
                      {autoApproveWrites ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                    </button>
                    <span className="pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 hidden w-max max-w-xs whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-[11px] text-slate-200 shadow-xl backdrop-blur-md group-hover:block">
                      {autoApproveWrites
                        ? tx(
                            "自动放行写入：AI 执行写入工具将直接运行（点击恢复二次确认）",
                            "Auto-approve writes: write tools run directly (click to confirm)"
                          )
                        : tx(
                            "写入二次确认：AI 执行写入操作前会征求你确认（点击切换自动放行）",
                            "Confirm writes: prompts before any write action (click to auto-approve)"
                          )}
                    </span>
                  </span>
                )}
              </div>

              {/* Bottom-right: Voice (always visible left of Send) + Send / Stop */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => void toggleVoiceDictation()}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition disabled:opacity-40 ${
                    voiceRecording
                      ? "animate-pulse bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/60"
                      : "text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                  }`}
                  title={voiceRecording ? tx("停止语音输入", "Stop voice input") : tx("语音输入", "Voice input")}
                >
                  {voiceRecording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                {streaming ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-medium text-white transition hover:bg-rose-500"
                  >
                    <Square className="h-3.5 w-3.5" />
                    {t("chat.stop")}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      (!input.trim() && pendingImages.length === 0 && pendingDocs.length === 0) ||
                      enabledProviders.length === 0
                    }
                    onClick={() => void handleSend()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {t("chat.send")}
                  </button>
                )}
              </div>
            </div>
          </div>
          {activeConv && (
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
              <span>
                {tx("当前会话：", "Thread: ")}
                <span className="text-slate-400">{activeConv.title}</span>
              </span>
              <span className="font-mono">
                {selectedModel || activeConv.model || "-"} · T={temperature.toFixed(1)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Edit Role Bot Initial Context Modal */}
      {editingBot && botDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            setEditingBot(null);
            setBotDraft(null);
          }}
        >
          <form
            onSubmit={handleSaveBot}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl space-y-3.5 rounded-2xl border border-slate-700/80 bg-slate-950 p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900">
                  {renderBotIcon(editingBot.icon, "h-4 w-4")}
                </span>
                <div>
                  <div className="text-sm font-semibold text-slate-100">
                    {tx(`编辑角色：${editingBot.name}`, `Edit Role Bot: ${editingBot.name}`)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {tx(
                      "修改后的初始上下文将自动持久化，后续用该角色发起新对话直接生效",
                      "Saved initial context persists for all future chats with this bot"
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingBot(null);
                  setBotDraft(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("角色名称", "Bot Name")}</span>
                <input
                  required
                  value={botDraft.name}
                  onChange={(e) => setBotDraft({ ...botDraft, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>{tx("默认创造力 (Temperature)", "Default Temperature")}</span>
                  <span className="font-mono text-indigo-300">
                    {botDraft.temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={botDraft.temperature}
                  onChange={(e) =>
                    setBotDraft({ ...botDraft, temperature: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-indigo-500"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">{tx("一句话简介", "Short Description")}</span>
              <input
                value={botDraft.description}
                onChange={(e) => setBotDraft({ ...botDraft, description: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("初始上下文 / 角色设定（System Prompt）", "Initial Context (System Prompt)")}
              </span>
              <textarea
                required
                rows={7}
                value={botDraft.system_prompt}
                onChange={(e) => setBotDraft({ ...botDraft, system_prompt: e.target.value })}
                className="w-full resize-y rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 leading-relaxed text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("快捷开场提问示例（每行一条，选填）", "Starter Prompts (one per line, optional)")}
              </span>
              <textarea
                rows={3}
                value={botDraft.startersText}
                onChange={(e) => setBotDraft({ ...botDraft, startersText: e.target.value })}
                className="w-full resize-y rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 leading-relaxed text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                disabled={savingBot}
                onClick={() => void handleResetBot()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {tx("恢复默认设定", "Reset Default")}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingBot(null);
                    setBotDraft(null);
                  }}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                >
                  {tx("取消", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={savingBot || !botDraft.system_prompt.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingBot ? tx("保存中...", "Saving...") : tx("保存角色设定", "Save Bot")}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Chat-to-Skill Distillation Preview & Save Modal */}
      {skillDraftModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          onClick={() => !savingDistilledSkill && setSkillDraftModal(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveDistilledSkill(e)}
            className="w-full max-w-xl space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                  <Wand2 className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-slate-100">
                    {tx("总结对话转化为本地技能", "Save Conversation as Local Skill")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {skillDraftModal.generatedByLlm
                      ? tx("已由 AI 提炼为可复用模板，核对或微调后保存即可在对话中用 / 调用", "Distilled by AI — review & save to invoke via / in Chat")
                      : tx("已按本地规则整理模板，可按需微调后保存", "Drafted locally — refine and save")}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSkillDraftModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("技能名称 *", "Skill Name *")}</span>
                <input
                  required
                  value={skillDraftModal.name}
                  onChange={(e) =>
                    setSkillDraftModal({ ...skillDraftModal, name: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("/快捷指令", "/Slug")}</span>
                <input
                  value={skillDraftModal.slug}
                  onChange={(e) =>
                    setSkillDraftModal({ ...skillDraftModal, slug: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("分类", "Category")}</span>
                <select
                  value={skillDraftModal.category}
                  onChange={(e) =>
                    setSkillDraftModal({ ...skillDraftModal, category: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="work">{tx("效率办公", "Work")}</option>
                  <option value="investing">{tx("投资研究", "Investing")}</option>
                  <option value="research">{tx("深度调研", "Research")}</option>
                  <option value="dev">{tx("AI 编程", "Coding")}</option>
                  <option value="study">{tx("K12 学习", "Study")}</option>
                  <option value="general">{tx("通用", "General")}</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">{tx("一句话简介", "Description")}</span>
              <input
                value={skillDraftModal.description || ""}
                onChange={(e) =>
                  setSkillDraftModal({ ...skillDraftModal, description: e.target.value })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("可复用提示词模板（保留 {{input}} 作为未来输入占位）", "Reusable Prompt Template (keep {{input}} placeholder)")}
              </span>
              <textarea
                required
                rows={8}
                value={skillDraftModal.prompt_template}
                onChange={(e) =>
                  setSkillDraftModal({ ...skillDraftModal, prompt_template: e.target.value })
                }
                className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 leading-relaxed text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                disabled={savingDistilledSkill}
                onClick={() => setSkillDraftModal(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                {tx("取消", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={
                  savingDistilledSkill ||
                  !skillDraftModal.name.trim() ||
                  !skillDraftModal.prompt_template.trim()
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingDistilledSkill ? tx("保存中...", "Saving...") : tx("保存为本地技能", "Save Local Skill")}
              </button>
            </div>
          </form>
        </div>
      )}

      <MemoryDrawer
        open={showMemoryDrawer}
        onClose={() => setShowMemoryDrawer(false)}
        refreshSignal={refreshSignal}
      />
      <ToolsMcpDrawer
        open={showToolsDrawer}
        onClose={() => setShowToolsDrawer(false)}
        onManageInPlugins={() => onNavigate("plugins", { pluginTab: "mcp" })}
      />
      <SkillsDrawer
        open={showSkillsDrawer}
        onClose={() => setShowSkillsDrawer(false)}
        onUseSkill={applySkill}
        onManageInPlugins={() => onNavigate("plugins", { pluginTab: "skills" })}
      />
    </div>
  );
}

function ReasoningBlock({
  text,
  label,
  defaultOpen = false,
}: {
  text: string;
  label: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 text-[11px] text-slate-400">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 text-left font-medium text-slate-300"
      >
        <Brain className="h-3.5 w-3.5 text-indigo-400" />
        <span>{label}</span>
        {open ? (
          <ChevronDown className="ml-auto h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="ml-auto h-3.5 w-3.5" />
        )}
      </button>
      {open && (
        <div className="mt-1.5 whitespace-pre-wrap break-words border-t border-slate-800/70 pt-1.5 leading-relaxed text-slate-400">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCallsBlock({
  calls,
  tx,
  defaultOpen = false,
}: {
  calls: ChatToolCallRecord[];
  tx: (zh: string, en: string) => string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [clippingUrl, setClippingUrl] = useState<string | null>(null);
  const [clippedUrls, setClippedUrls] = useState<Record<string, boolean>>({});

  // Extract deduplicated web sources from web_search / read_web_pages tool results
  const webSources: Array<{ index?: number; title: string; url: string; domain?: string }> = [];
  const seenUrls = new Set<string>();
  for (const c of calls) {
    const rawSources = c.result && Array.isArray(c.result.sources) ? c.result.sources : [];
    for (const item of rawSources) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const url = typeof rec.url === "string" ? rec.url.trim() : "";
      if (!url || !url.startsWith("http") || seenUrls.has(url)) continue;
      seenUrls.add(url);
      webSources.push({
        index: typeof rec.index === "number" ? rec.index : undefined,
        title: typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : url,
        url,
        domain: typeof rec.domain === "string" ? rec.domain : undefined,
      });
    }
  }

  const handleQuickClip = async (url: string, title: string) => {
    if (clippingUrl || clippedUrls[url]) return;
    setClippingUrl(url);
    try {
      await api.clipUrl({ url, title });
      setClippedUrls((prev) => ({ ...prev, [url]: true }));
    } catch {
      // silent fallback
    } finally {
      setClippingUrl(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 text-[11px] text-slate-300">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 text-left font-medium text-slate-200"
      >
        <Wrench className="h-3.5 w-3.5 text-emerald-400" />
        <span>
          {tx(`调用了 ${calls.length} 个工具`, `Used ${calls.length} tool(s)`)}
        </span>
        <span className="ml-1 truncate font-mono text-[10px] text-slate-400">
          {calls.map((c) => c.label || c.name).join(" · ")}
        </span>
        {open ? (
          <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0" />
        )}
      </button>
      {webSources.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800/60 pt-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
            <Globe className="h-3 w-3 text-cyan-400" />
            {tx("参考来源", "Sources")}:
          </span>
          {webSources.slice(0, 8).map((src, idx) => (
            <span
              key={src.url}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-800 bg-slate-950/75 px-1.5 py-0.5 text-[10px] text-slate-300"
            >
              <a
                href={src.url}
                target="_blank"
                rel="noreferrer"
                title={src.title}
                className="inline-flex max-w-[200px] items-center gap-1 truncate text-cyan-300 hover:underline"
              >
                <span className="font-mono text-slate-400">[{src.index ?? idx + 1}]</span>
                <span className="truncate">{src.domain || src.title}</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
              <button
                type="button"
                onClick={() => void handleQuickClip(src.url, src.title)}
                disabled={clippingUrl === src.url || Boolean(clippedUrls[src.url])}
                title={tx("剪藏到 Obsidian", "Clip to Obsidian")}
                className="ml-0.5 rounded px-1 text-[9px] text-slate-400 hover:bg-slate-800 hover:text-indigo-300 disabled:text-emerald-400"
              >
                {clippedUrls[src.url]
                  ? tx("已剪藏", "Saved")
                  : clippingUrl === src.url
                    ? "..."
                    : tx("剪藏", "Clip")}
              </button>
            </span>
          ))}
        </div>
      )}
      {open && (
        <div className="mt-2 space-y-2 border-t border-slate-800/70 pt-2">
          {calls.map((c) => {
            const statusBadge =
              c.status === "ok"
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : c.status === "rejected"
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                  : c.status === "error"
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                    : c.status === "awaiting_approval"
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                      : "border-indigo-500/40 bg-indigo-500/15 text-indigo-300";
            return (
              <div
                key={c.id}
                className="space-y-1 rounded-lg border border-slate-800/80 bg-slate-950/60 p-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-slate-100">{c.label || c.name}</span>
                  <span className="font-mono text-[10px] text-slate-500">{c.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] border ${
                      c.mode === "write"
                        ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                        : "border-slate-700 bg-slate-900 text-slate-400"
                    }`}
                  >
                    {c.mode === "write" ? tx("写入", "write") : tx("只读", "read")}
                  </span>
                  <span className={`ml-auto rounded border px-1.5 py-0.5 text-[10px] ${statusBadge}`}>
                    {c.status === "ok"
                      ? tx("成功", "OK")
                      : c.status === "rejected"
                        ? tx("已拒绝", "Rejected")
                        : c.status === "error"
                          ? tx("失败", "Error")
                          : c.status === "awaiting_approval"
                            ? tx("待确认", "Awaiting Approval")
                            : tx("执行中...", "Running...")}
                    {typeof c.duration_ms === "number" ? ` · ${c.duration_ms}ms` : ""}
                  </span>
                </div>
                {c.arguments && Object.keys(c.arguments).length > 0 && (
                  <pre className="max-h-24 overflow-auto rounded bg-slate-900/80 p-1.5 font-mono text-[10px] text-slate-400">
                    {JSON.stringify(c.arguments, null, 2)}
                  </pre>
                )}
                {c.result && (
                  <pre className="max-h-32 overflow-auto rounded bg-slate-900/60 p-1.5 font-mono text-[10px] text-slate-300">
                    {JSON.stringify(c.result, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
