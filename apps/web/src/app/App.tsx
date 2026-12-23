import { useCallback, useEffect, useState } from "react";
import { DesktopShell } from "@/app/DesktopShell";
import { MobileShell } from "@/app/MobileShell";
import { ObsidianInstallBanner } from "@/components/ObsidianInstallBanner";
import { isOnboardingCompleted, OnboardingTourModal } from "@/components/OnboardingTourModal";
import { ThemeCornerBackdrops } from "@/components/ThemeCornerBackdrops";
import { ThemeTransitionOverlay } from "@/components/ThemeTransitionOverlay";
import { UpdatePopupCard } from "@/components/UpdatePopupCard";
import { AboutView } from "@/features/about/AboutView";
import { AgentsView } from "@/features/agents/AgentsView";
import { BusinessView } from "@/features/business/BusinessView";
import { ChatView } from "@/features/chat/ChatView";
import { CommandPalette } from "@/features/command-palette/CommandPalette";
import { CostsView } from "@/features/costs/CostsView";
import { DashboardView } from "@/features/dashboard/DashboardView";
import { InboxView } from "@/features/inbox/InboxView";
import { InvestingView } from "@/features/investing/InvestingView";
import { LlmView } from "@/features/llm/LlmView";
import { ObsidianView } from "@/features/obsidian/ObsidianView";
import { PluginsView, type PluginTab } from "@/features/plugins/PluginsView";
import { QuickCaptureWindow } from "@/features/quick-capture/QuickCaptureWindow";
import { RemindersView } from "@/features/reminders/RemindersView";
import { SettingsView } from "@/features/settings/SettingsView";
import { SoftwareView } from "@/features/software/SoftwareView";
import { StudyView } from "@/features/study/StudyView";
import { TodosView } from "@/features/todos/TodosView";
import { ToolboxView } from "@/features/toolbox/ToolboxView";
import {
  api,
  bootstrapAuthToken,
  invokeTauriCommand,
  isTauriRuntime,
  listenTauriEvent,
  setStoredToken,
} from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useGlobalShortcuts } from "@/lib/shortcuts";
import { useTheme } from "@/lib/theme";
import type {
  HealthResponse,
  ModuleId,
  QuickAskEventPayload,
  UpdateCheckResponse,
  WorkspacePresetId,
} from "@/lib/types";
import {
  detectWorkspacePreset,
  isModuleVisible,
  loadCachedWorkspacePrefs,
  sanitizeHiddenModules,
  saveCachedWorkspacePrefs,
} from "@/lib/workspace";
import {
  dismissUpdateVersion,
  getDismissedUpdateVersion,
  hasNotifiedUpdateVersion,
  markNotifiedUpdateVersion,
  pickLocalizedText,
} from "@/lib/updates";
import { connectRealtime } from "@/lib/ws";

function useIsMobile(breakpoint = 768): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < breakpoint : false
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);
  return mobile;
}

export function App() {
  // Standalone Tauri Quick Capture route (`Option+Space` floating window)
  if (typeof window !== "undefined" && window.location.pathname === "/quick-capture") {
    return <QuickCaptureWindow />;
  }

  const isMobile = useIsMobile();
  const { locale, t, tx, setLocale } = useI18n();
  const { setTheme } = useTheme();
  const [ready, setReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [activeModule, setActiveModule] = useState<ModuleId>("today");
  const [chatMounted, setChatMounted] = useState(false);
  const [chatStreaming, setChatStreaming] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [selectedPluginTab, setSelectedPluginTab] = useState<PluginTab | undefined>(undefined);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [wsKey, setWsKey] = useState(0);
  const [inspector, setInspector] = useState<{ title: string; body: string } | null>(null);
  const [agentBadge, setAgentBadge] = useState({ running: 0, waitingApproval: 0 });
  const [toasts, setToasts] = useState<Array<{ id: number; title: string; body: string }>>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResponse | null>(null);
  const [updatePopupOpen, setUpdatePopupOpen] = useState(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    getDismissedUpdateVersion()
  );
  const [workspacePreset, setWorkspacePreset] = useState<WorkspacePresetId>(
    () => loadCachedWorkspacePrefs().preset
  );
  const [hiddenModules, setHiddenModules] = useState<ModuleId[]>(
    () => loadCachedWorkspacePrefs().hiddenModules
  );
  const [pendingQuickAsk, setPendingQuickAsk] = useState<QuickAskEventPayload | null>(null);

  const bumpRefresh = useCallback(() => {
    setRefreshSignal((n) => n + 1);
  }, []);

  const syncWorkspaceFromDaemon = useCallback(async () => {
    try {
      const cfg = await api.getSettings();
      if (!window.localStorage.getItem("hyperman_locale") && cfg.ui_locale) {
        setLocale(cfg.ui_locale, false);
      }
      if (!window.localStorage.getItem("hyperman_theme") && cfg.ui_theme) {
        setTheme(cfg.ui_theme, false);
      }
      const nextHidden = sanitizeHiddenModules(cfg.hidden_modules);
      const nextPreset = cfg.workspace_preset || detectWorkspacePreset(nextHidden);
      setHiddenModules(nextHidden);
      setWorkspacePreset(nextPreset);
      saveCachedWorkspacePrefs(nextPreset, nextHidden);
    } catch {
      // ignore
    }
  }, [setLocale, setTheme]);

  const handleUpdateWorkspace = useCallback(
    async (preset: WorkspacePresetId, nextHiddenRaw: ModuleId[]) => {
      const nextHidden = sanitizeHiddenModules(nextHiddenRaw);
      setWorkspacePreset(preset);
      setHiddenModules(nextHidden);
      saveCachedWorkspacePrefs(preset, nextHidden);
      try {
        await api.patchUiPreferences({
          workspace_preset: preset,
          hidden_modules: nextHidden,
        });
      } catch {
        // local preference already applied
      }
    },
    []
  );

  // Keep ChatView alive once opened so active AI thinking/streaming survives menu switches
  useEffect(() => {
    if (activeModule === "chat" && !chatMounted) {
      setChatMounted(true);
    }
  }, [activeModule, chatMounted]);

  // Guard: if the active module gets hidden, fall back safely to Today Cockpit
  useEffect(() => {
    if (!isModuleVisible(activeModule, hiddenModules)) {
      setActiveModule("today");
    }
  }, [activeModule, hiddenModules]);

  // Hydrate locale/theme/workspace from daemon settings
  useEffect(() => {
    if (!ready || !hasToken) return;
    void syncWorkspaceFromDaemon();
  }, [ready, hasToken, syncWorkspaceFromDaemon]);

  useEffect(() => {
    if (!ready || !hasToken) return;
    let active = true;
    void (async () => {
      try {
        const sessions = await api.listAgentSessions();
        if (!active) return;
        setAgentBadge({
          running: sessions.filter((s) => s.status === "running").length,
          waitingApproval: sessions.filter((s) => s.status === "waiting_approval").length,
        });
      } catch {
        // ignore if unauthenticated
      }
    })();
    return () => {
      active = false;
    };
  }, [ready, hasToken, refreshSignal]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const resolvedToken = await bootstrapAuthToken();
      if (!active) return;
      setHasToken(Boolean(resolvedToken));
      setReady(true);
      try {
        setHealth(await api.health());
      } catch {
        setHealth(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [wsKey]);

  useEffect(() => {
    if (!ready || !hasToken) return;
    return connectRealtime(
      (evt) => {
        if (evt.event === "notification.dispatch") {
          const title = String(evt.payload?.title || "Hyperman");
          const body = String(evt.payload?.body || "");
          if (isTauriRuntime()) {
            void invokeTauriCommand("send_native_notification", { title, body }).catch(() => {});
          } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            new Notification(title, { body });
          }
          const toastId = Date.now() + Math.random();
          setToasts((prev) => [...prev.slice(-3), { id: toastId, title, body }]);
          window.setTimeout(() => {
            setToasts((prev) => prev.filter((x) => x.id !== toastId));
          }, 8000);
        }
        if (
          evt.event.startsWith("inbox.") ||
          evt.event.startsWith("todo.") ||
          evt.event.startsWith("reminder.") ||
          evt.event.startsWith("obsidian.") ||
          evt.event.startsWith("invest.") ||
          evt.event.startsWith("business.") ||
          evt.event.startsWith("brief.") ||
          evt.event.startsWith("agent.") ||
          evt.event.startsWith("software.") ||
          evt.event.startsWith("costs.") ||
          evt.event.startsWith("wechat.") ||
          evt.event.startsWith("llm.") ||
          evt.event.startsWith("chat.") ||
          evt.event.startsWith("memories.") ||
          evt.event.startsWith("study.") ||
          evt.event.startsWith("routines.") ||
          evt.event.startsWith("skills.")
        ) {
          bumpRefresh();
        }
        if (evt.event.startsWith("settings.")) {
          void syncWorkspaceFromDaemon();
          bumpRefresh();
        }
      },
      setWsConnected
    );
  }, [ready, hasToken, wsKey, bumpRefresh, syncWorkspaceFromDaemon]);

  useEffect(() => {
    if (!ready || !hasToken) return;
    let active = true;
    const runUpdateCheck = async () => {
      try {
        const res = await api.checkUpdates(false);
        if (!active) return;
        setUpdateInfo(res);
        if (res.has_update && res.latest_version) {
          if (getDismissedUpdateVersion() !== res.latest_version) {
            setUpdatePopupOpen(true);
          }
          if (!hasNotifiedUpdateVersion(res.latest_version)) {
            markNotifiedUpdateVersion(res.latest_version);
            const title = tx(
              `Hyperman 发现新版本 v${res.latest_version}`,
              `Hyperman v${res.latest_version} available`
            );
            const summaryText = pickLocalizedText(res.summary, locale);
            const body =
              summaryText ||
              tx(
                `当前版本 v${res.current_version}，点击右下角弹窗或左上角更新入口即可升级。`,
                `Current v${res.current_version}. Click the update card to upgrade.`
              );
            if (isTauriRuntime()) {
              void invokeTauriCommand("send_native_notification", { title, body }).catch(() => {});
            }
          }
        }
      } catch {
        // Silent when offline or unreachable
      }
    };
    const initialTimer = window.setTimeout(() => {
      void runUpdateCheck();
    }, 2500);
    const intervalTimer = window.setInterval(() => {
      void runUpdateCheck();
    }, 6 * 60 * 60 * 1000);
    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [ready, hasToken, locale, tx]);

  // Auto-show first-run onboarding tour once per browser/app install
  useEffect(() => {
    if (!ready || !hasToken) return;
    if (isOnboardingCompleted()) return;
    const timer = window.setTimeout(() => {
      setOnboardingOpen(true);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [ready, hasToken]);

  // Listen for Tauri global shortcuts: Selection Q&A (Option+Shift+A) & Screenshot Q&A (Option+Shift+S)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenTauriEvent<Omit<QuickAskEventPayload, "id">>("hyperman://quick-ask", (p) => {
      if (!active || !p) return;
      setActiveModule("chat");
      setPendingQuickAsk({
        id: Date.now() + Math.random(),
        mode: p.mode,
        text: p.text ?? null,
        image_base64: p.image_base64 ?? null,
        mime_type: p.mime_type ?? "image/png",
        hint: p.hint ?? null,
      });
    })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useGlobalShortcuts({
    onCommandPalette: () => setPaletteOpen((prev) => !prev),
    onFocusToday: () => setActiveModule("today"),
  });

  const refreshHealthAndViews = useCallback(async () => {
    try {
      setHealth(await api.health());
    } catch {
      // ignore
    }
    bumpRefresh();
  }, [bumpRefresh]);

  const handleNavigate = (
    module: ModuleId,
    extra?: { docId?: string; conversationId?: string; pluginTab?: PluginTab }
  ) => {
    setActiveModule(module);
    if (extra?.docId) {
      setSelectedDocId(extra.docId);
    }
    if (extra?.conversationId) {
      setSelectedConvId(extra.conversationId);
    }
    if (extra?.pluginTab) {
      setSelectedPluginTab(extra.pluginTab);
    }
  };

  if (!ready && isTauriRuntime()) {
    return (
      <div className="hm-shell-bg flex min-h-screen w-screen flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-slate-200">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
        <div className="text-xs text-slate-400">
          Hyperman · Connecting to engine...
        </div>
      </div>
    );
  }

  if (ready && !hasToken && !isTauriRuntime()) {
    return (
      <div className="hm-shell-bg flex min-h-screen w-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualToken.trim()) return;
            setStoredToken(manualToken.trim());
            setHasToken(true);
            setWsKey((k) => k + 1);
            bumpRefresh();
          }}
          className="hm-surface-card w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
        >
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-slate-100">{t("auth.title")}</h1>
            <p className="text-xs leading-relaxed text-slate-400">
              {t("auth.desc")}{" "}
              <code className="text-slate-200">~/.hyperman/auth.token</code>.
            </p>
          </div>
          <input
            type="password"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            placeholder={t("auth.placeholder")}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={!manualToken.trim()}
            className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {t("auth.submit")}
          </button>
        </form>
      </div>
    );
  }

  const content = (
    <>
      {activeModule !== "obsidian" && isModuleVisible("obsidian", hiddenModules) && (
        <ObsidianInstallBanner
          health={health}
          onConfigure={() => setActiveModule("settings")}
          onVaultInitialized={refreshHealthAndViews}
          dismissible
        />
      )}
      {activeModule === "today" && (
        <DashboardView
          refreshSignal={refreshSignal}
          hiddenModules={hiddenModules}
          onNavigate={handleNavigate}
          onSelectInspect={setInspector}
        />
      )}
      {chatMounted && (
        <div
          className={activeModule === "chat" ? "block" : "hidden"}
          aria-hidden={activeModule !== "chat"}
        >
          <ChatView
            isVisible={activeModule === "chat"}
            onStreamingChange={setChatStreaming}
            refreshSignal={refreshSignal}
            initialConversationId={selectedConvId}
            pendingQuickAsk={pendingQuickAsk}
            onConsumeQuickAsk={() => setPendingQuickAsk(null)}
            onNavigate={handleNavigate}
          />
        </div>
      )}
      {activeModule === "plugins" && (
        <PluginsView refreshSignal={refreshSignal} initialTab={selectedPluginTab} />
      )}
      {activeModule === "llm" && (
        <LlmView refreshSignal={refreshSignal} onNavigate={handleNavigate} />
      )}
      {activeModule === "study" && (
        <StudyView refreshSignal={refreshSignal} onNavigate={handleNavigate} />
      )}
      {activeModule === "inbox" && (
        <InboxView
          refreshSignal={refreshSignal}
          onNavigate={handleNavigate}
          onSelectInspect={setInspector}
        />
      )}
      {activeModule === "todos" && (
        <TodosView refreshSignal={refreshSignal} onSelectInspect={setInspector} />
      )}
      {activeModule === "reminders" && <RemindersView refreshSignal={refreshSignal} />}
      {activeModule === "investing" && (
        <InvestingView
          refreshSignal={refreshSignal}
          onNavigate={handleNavigate}
          onSelectInspect={setInspector}
        />
      )}
      {activeModule === "business" && (
        <BusinessView
          refreshSignal={refreshSignal}
          onNavigate={handleNavigate}
          onSelectInspect={setInspector}
        />
      )}
      {activeModule === "agents" && <AgentsView refreshSignal={refreshSignal} />}
      {activeModule === "software" && (
        <SoftwareView refreshSignal={refreshSignal} onNavigate={handleNavigate} />
      )}
      {activeModule === "toolbox" && <ToolboxView />}
      {activeModule === "costs" && <CostsView refreshSignal={refreshSignal} />}
      {activeModule === "obsidian" && (
        <ObsidianView
          refreshSignal={refreshSignal}
          selectedDocId={selectedDocId}
          health={health}
          onNavigate={handleNavigate}
          onVaultInitialized={refreshHealthAndViews}
        />
      )}
      {activeModule === "settings" && (
        <SettingsView
          health={health}
          workspacePreset={workspacePreset}
          hiddenModules={hiddenModules}
          onUpdateWorkspace={handleUpdateWorkspace}
          onTokenChanged={() => {
            setWsKey((k) => k + 1);
            bumpRefresh();
          }}
        />
      )}
      {activeModule === "about" && (
        <AboutView health={health} onUpdateChecked={setUpdateInfo} />
      )}
    </>
  );

  const availableUpdateVersion =
    updateInfo?.has_update && updateInfo.latest_version ? updateInfo.latest_version : null;

  return (
    <>
      {isMobile ? (
        <MobileShell
          activeModule={activeModule}
          hiddenModules={hiddenModules}
          onSelectModule={setActiveModule}
          onVoiceAsk={(voiceText) => {
            setActiveModule("chat");
            setPendingQuickAsk({
              id: Date.now() + Math.random(),
              mode: "voice",
              text: voiceText,
            });
          }}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onOpenOnboarding={() => setOnboardingOpen(true)}
          wsConnected={wsConnected}
          chatStreaming={chatStreaming}
          waitingApprovals={agentBadge.waitingApproval}
          availableUpdateVersion={availableUpdateVersion}
          onOpenUpdatePopup={() => setUpdatePopupOpen(true)}
        >
          {content}
        </MobileShell>
      ) : (
        <DesktopShell
          activeModule={activeModule}
          hiddenModules={hiddenModules}
          onSelectModule={setActiveModule}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onOpenOnboarding={() => setOnboardingOpen(true)}
          wsConnected={wsConnected}
          chatStreaming={chatStreaming}
          health={health}
          agentBadge={agentBadge}
          availableUpdateVersion={availableUpdateVersion}
          onOpenUpdatePopup={() => setUpdatePopupOpen(true)}
          inspector={inspector}
          hideInspector={activeModule === "chat"}
        >
          {content}
        </DesktopShell>
      )}
      <CommandPalette
        open={paletteOpen}
        hiddenModules={hiddenModules}
        onClose={() => setPaletteOpen(false)}
        onNavigate={handleNavigate}
      />
      <OnboardingTourModal
        open={onboardingOpen}
        health={health}
        workspacePreset={workspacePreset}
        onSelectWorkspacePreset={(preset, nextHidden) => {
          void handleUpdateWorkspace(preset, nextHidden);
        }}
        onClose={() => setOnboardingOpen(false)}
        onNavigate={handleNavigate}
      />
      <ThemeCornerBackdrops />
      <ThemeTransitionOverlay />
      {toasts.length > 0 && (
        <div className="fixed right-4 top-14 z-50 flex w-80 flex-col gap-2">
          {toasts.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-amber-500/50 bg-slate-900/95 p-3 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-amber-300">{item.title}</div>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((x) => x.id !== item.id))}
                  className="text-[11px] text-slate-500 hover:text-slate-200"
                >
                  ✕
                </button>
              </div>
              {item.body && <p className="mt-1 text-xs text-slate-300">{item.body}</p>}
            </div>
          ))}
        </div>
      )}
      <UpdatePopupCard
        updateInfo={updateInfo}
        open={
          updatePopupOpen ||
          Boolean(
            updateInfo?.has_update &&
              updateInfo.latest_version &&
              dismissedUpdateVersion !== updateInfo.latest_version
          )
        }
        onLater={() => {
          setUpdatePopupOpen(false);
          if (updateInfo?.latest_version) {
            dismissUpdateVersion(updateInfo.latest_version);
            setDismissedUpdateVersion(updateInfo.latest_version);
          }
        }}
        onOpenAbout={() => {
          setUpdatePopupOpen(false);
          setActiveModule("about");
        }}
      />
    </>
  );
}
