import { useEffect, useRef, useState } from "react";
import {
  Check,
  Cloud,
  Cpu,
  Database,
  Download,
  Globe,
  HardDrive,
  Heart,
  KeyRound,
  MessageCircle,
  Moon,
  Palette,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sun,
  Unplug,
  Upload,
  Zap,
} from "lucide-react";
import {
  api,
  getStoredToken,
  invokeTauriCommand,
  isTauriRuntime,
  setStoredServerUrl,
  setStoredToken,
} from "@/lib/api";
import { LOCALE_OPTIONS, useI18n, type TranslationKey } from "@/lib/i18n";
import { THEME_OPTIONS, useTheme } from "@/lib/theme";
import type {
  BackupSnapshotItem,
  DesktopConnectionStatus,
  HealthResponse,
  ModuleId,
  PairingInfo,
  ServerTestResult,
  SettingsPayload,
  UiTheme,
  WeChatClawBotStatus,
  WeChatQrPayload,
  WorkspacePresetId,
} from "@/lib/types";
import {
  CORE_LOCKED_MODULES,
  detectWorkspacePreset,
  hiddenModulesForPreset,
  TOGGLEABLE_MODULES,
  WORKSPACE_PRESETS,
} from "@/lib/workspace";

interface Props {
  health: HealthResponse | null;
  workspacePreset?: WorkspacePresetId;
  hiddenModules?: ModuleId[];
  onUpdateWorkspace?: (preset: WorkspacePresetId, hiddenModules: ModuleId[]) => Promise<void> | void;
  onTokenChanged: () => void;
}

const THEME_CARD_META: Record<
  UiTheme,
  { nameKey: TranslationKey; descKey: TranslationKey; icon: typeof Moon }
> = {
  default: { nameKey: "theme.default", descKey: "theme.defaultDesc", icon: Moon },
  light: { nameKey: "theme.light", descKey: "theme.lightDesc", icon: Sun },
  scifi: { nameKey: "theme.scifi", descKey: "theme.scifiDesc", icon: Cpu },
  cozy: { nameKey: "theme.cozy", descKey: "theme.cozyDesc", icon: Heart },
};

export function SettingsView({
  health,
  workspacePreset = "all",
  hiddenModules = [],
  onUpdateWorkspace,
  onTokenChanged,
}: Props) {
  const { locale, setLocale, t, tx } = useI18n();
  const { theme, setTheme } = useTheme();

  const [form, setForm] = useState<SettingsPayload>({
    obsidian_vault_path: "",
    obsidian_managed_prefix: "Hyperman",
    bark_url: "",
    tailscale_base_url: "",
    backup_git_enabled: false,
    telemetry_enabled: true,
    ui_locale: locale,
    ui_theme: theme,
  });
  const [tokenInput, setTokenInput] = useState(getStoredToken());
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [backupSnapshots, setBackupSnapshots] = useState<BackupSnapshotItem[]>([]);
  const [snapshotDateFilter, setSnapshotDateFilter] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Desktop Local Sidecar / Cloud Server connection mode state
  const inDesktop = isTauriRuntime();
  const [connStatus, setConnStatus] = useState<DesktopConnectionStatus | null>(null);
  const [connMode, setConnMode] = useState<"local" | "remote">("local");
  const [localPortInput, setLocalPortInput] = useState("18790");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteToken, setRemoteToken] = useState("");
  const [connBusy, setConnBusy] = useState(false);
  const [connTest, setConnTest] = useState<ServerTestResult | null>(null);

  // WeChat ClawBot state
  const [wxStatus, setWxStatus] = useState<WeChatClawBotStatus | null>(null);
  const [wxQr, setWxQr] = useState<WeChatQrPayload | null>(null);
  const [wxScanState, setWxScanState] = useState<string | null>(null);
  const [wxBusy, setWxBusy] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  const stopQrPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const loadAll = async () => {
    if (inDesktop) {
      try {
        const st = await invokeTauriCommand<DesktopConnectionStatus>("get_desktop_connection_config");
        if (st) {
          setConnStatus(st);
          setConnMode(st.mode);
          setLocalPortInput(String(st.local_port || 18790));
          setRemoteUrl(st.remote_url);
          setRemoteToken(st.remote_token);
        }
      } catch {
        // ignore if command unavailable
      }
    }
    try {
      const [cfg, pair, snaps, wx] = await Promise.all([
        api.getSettings(),
        api.getPairingInfo(),
        api.listBackupSnapshots(),
        api.getWeChatStatus(),
      ]);
      setForm(cfg);
      setPairing(pair);
      setBackupSnapshots(snaps);
      setWxStatus(wx);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestRemote = async () => {
    setConnBusy(true);
    setConnTest(null);
    try {
      const res = await invokeTauriCommand<ServerTestResult>("test_server_connection", {
        serverUrl: remoteUrl,
        token: remoteToken,
      });
      if (res) setConnTest(res);
    } catch (err) {
      setConnTest({
        ok: false,
        health_ok: false,
        auth_ok: false,
        version: null,
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setConnBusy(false);
    }
  };

  const handleApplyConnectionMode = async (
    nextMode: "local" | "remote",
    overridePort?: number
  ) => {
    setConnBusy(true);
    setConnTest(null);
    try {
      const parsedPort =
        overridePort ?? (Number.parseInt(localPortInput.trim(), 10) || connStatus?.local_port || 18790);
      if (nextMode === "local" && (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535)) {
        setNotice(tx("端口号必须在 1024–65535 之间", "Port must be between 1024 and 65535"));
        return;
      }
      const st = await invokeTauriCommand<DesktopConnectionStatus>("set_desktop_connection_config", {
        mode: nextMode,
        remoteUrl: remoteUrl.trim(),
        remoteToken: remoteToken.trim(),
        localPort: nextMode === "local" ? parsedPort : undefined,
      });
      if (st) {
        setConnStatus(st);
        setConnMode(st.mode);
        setLocalPortInput(String(st.local_port || 18790));
        if (st.mode === "remote" && st.remote_url) {
          setStoredServerUrl(st.remote_url);
          if (st.remote_token) setStoredToken(st.remote_token);
        } else {
          setStoredServerUrl(st.active_base_url || "");
          const localTok = await invokeTauriCommand<string>("read_local_auth_token").catch(() => null);
          if (localTok) setStoredToken(localTok);
        }
        onTokenChanged();
        await loadAll();
        setNotice(
          st.mode === "remote"
            ? tx(`已切换为云端服务器：${st.active_base_url}`, `Switched to cloud server: ${st.active_base_url}`)
            : tx(
                `本机独立引擎已就绪 (${st.active_base_url})`,
                `Local embedded engine ready (${st.active_base_url})`
              )
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setConnBusy(false);
    }
  };

  const handleToggleLaunchd = async (enabled: boolean) => {
    setConnBusy(true);
    try {
      const ok = await invokeTauriCommand<boolean>("set_launchd_autostart", { enabled });
      const st = await invokeTauriCommand<DesktopConnectionStatus>("get_desktop_connection_config");
      if (st) setConnStatus(st);
      setNotice(
        ok
          ? tx("已开启开机自启与 7×24 后台常驻（关闭桌面窗口后提醒与手机访问仍保持在线）。", "Enabled 24/7 macOS launchd autostart.")
          : tx("已关闭开机后台常驻（退出桌面 App 时自动停止内置引擎）。", "Disabled launchd autostart.")
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setConnBusy(false);
    }
  };

  useEffect(() => {
    void loadAll();
    return () => stopQrPolling();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateSettings({
        ...form,
        ui_locale: locale,
        ui_theme: theme,
        workspace_preset: workspacePreset,
        hidden_modules: hiddenModules,
      });
      setNotice(t("settings.saved"));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunBackup = async () => {
    setBackupBusy(true);
    setNotice(tx("正在执行 SQLite 热备...", "Running SQLite hot snapshot..."));
    try {
      await api.runBackup();
      setNotice(tx("备份完成。", "Backup completed."));
      const snaps = await api.listBackupSnapshots();
      setBackupSnapshots(snaps);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadSnapshot = async (filename: string) => {
    setBackupBusy(true);
    try {
      const blob = await api.downloadBackupSnapshotBlob(filename);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreSnapshot = async (filename: string) => {
    const confirmed = window.confirm(
      tx(
        `确定要将数据库恢复到快照「${filename}」吗？\n\n系统会先自动为当前数据生成一份 pre-restore 安全备份，再执行恢复。`,
        `Restore database from snapshot "${filename}"?\n\nA safety pre-restore backup of your current data will be created automatically first.`
      )
    );
    if (!confirmed) return;
    setBackupBusy(true);
    setNotice(tx("正在校验并恢复数据库快照...", "Validating and restoring snapshot..."));
    try {
      const res = await api.restoreBackupSnapshot(filename);
      setNotice(
        tx(
          `已从 ${res.restored_from} 恢复成功（原数据已安全备份为 ${res.pre_restore_backup}）。`,
          `Restored from ${res.restored_from} (safety backup: ${res.pre_restore_backup}).`
        )
      );
      onTokenChanged();
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const confirmed = window.confirm(
      tx(
        `确定要导入外部数据库文件「${file.name}」并覆盖当前数据吗？\n\n系统会先自动为当前数据生成 pre-restore 安全备份。`,
        `Import "${file.name}" and replace current database?\n\nA safety pre-restore backup will be created automatically first.`
      )
    );
    if (!confirmed) return;
    setBackupBusy(true);
    setNotice(tx("正在校验并导入数据库...", "Validating and importing database..."));
    try {
      const res = await api.importBackupFile(file);
      setNotice(
        tx(
          `导入 ${res.restored_from} 成功（原数据已安全备份为 ${res.pre_restore_backup}）。`,
          `Imported ${res.restored_from} (safety backup: ${res.pre_restore_backup}).`
        )
      );
      onTokenChanged();
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleStartWeChatQr = async () => {
    stopQrPolling();
    setWxBusy(true);
    setWxScanState(tx("正在向腾讯 iLink 请求登录二维码...", "Requesting WeChat iLink QR code..."));
    try {
      const qr = await api.requestWeChatQr();
      setWxQr(qr);
      setWxScanState(
        tx(
          "请用微信扫描下方二维码，并在手机上确认绑定 ClawBot",
          "Scan this QR code with WeChat and confirm binding on your phone"
        )
      );
      pollTimerRef.current = window.setInterval(async () => {
        try {
          const res = await api.pollWeChatQr(qr.qrcode);
          setWxStatus(res.bot_status);
          if (res.scan_status === "scaned") {
            setWxScanState(
              tx("已扫码，请在微信客户端点击「确认」...", "Scanned! Tap Confirm in WeChat...")
            );
          } else if (res.scan_status === "confirmed") {
            stopQrPolling();
            setWxQr(null);
            setWxScanState(null);
            setNotice(
              tx(
                "微信 ClawBot 绑定成功！请现在用微信给机器人随便发一条消息（如 /help）以激活 24 小时主动推送窗口。",
                "WeChat ClawBot linked! Send any message (e.g. /help) in WeChat to activate proactive push."
              )
            );
          } else if (res.scan_status === "expired") {
            stopQrPolling();
            setWxScanState(
              tx("二维码已过期，请点击「生成二维码」重新获取。", "QR expired, generate a new one.")
            );
          }
        } catch {
          // ignore transient poll error
        }
      }, 2200);
    } catch (err) {
      setWxScanState(null);
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setWxBusy(false);
    }
  };

  const handleTestWeChat = async () => {
    setWxBusy(true);
    try {
      const res = await api.testWeChatPush();
      setNotice(
        res.ok
          ? `${tx("微信测试推送成功：", "WeChat test sent: ")}${res.detail}`
          : `${tx("微信推送提示：", "WeChat notice: ")}${res.detail}`
      );
      setWxStatus(await api.getWeChatStatus());
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setWxBusy(false);
    }
  };

  const handleDisconnectWeChat = async () => {
    stopQrPolling();
    setWxQr(null);
    setWxScanState(null);
    setWxStatus(await api.disconnectWeChat());
    setNotice(tx("已解除微信 ClawBot 绑定。", "WeChat ClawBot disconnected."));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
          <Settings className="h-5 w-5 text-indigo-400" />
          {t("settings.title")}
        </h1>
        <p className="text-xs text-slate-400">{t("settings.subtitle")}</p>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* Appearance: Language & Multi-Skin Themes */}
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Palette className="h-4 w-4 text-indigo-400" />
            {t("settings.appearanceTitle")}
          </div>
          <p className="text-xs text-slate-400">{t("settings.appearanceSubtitle")}</p>
        </div>

        {/* Language Picker */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Globe className="h-3.5 w-3.5 text-indigo-400" />
            {t("lang.label")}
          </div>
          <div className="flex flex-wrap gap-2">
            {LOCALE_OPTIONS.map((opt) => {
              const active = locale === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLocale(opt.id)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                    active
                      ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
                      : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Theme Skins Picker */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-300">{t("theme.label")}</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {THEME_OPTIONS.map((opt) => {
              const meta = THEME_CARD_META[opt.id];
              const Icon = meta.icon;
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTheme(opt.id)}
                  className={`flex flex-col gap-2.5 rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-indigo-500 bg-indigo-600/15 ring-1 ring-indigo-500/40"
                      : "border-slate-800 bg-slate-950/50 hover:border-slate-700"
                  }`}
                >
                  {/* Visual Mini Preview Swatch */}
                  <div
                    className="flex h-14 w-full items-center gap-2 rounded-lg border border-black/15 p-2"
                    style={{ backgroundColor: opt.previewBg }}
                  >
                    <div
                      className="h-full w-6 rounded-md"
                      style={{ backgroundColor: opt.previewCard, opacity: 0.92 }}
                    />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <div
                        className="h-2.5 w-3/4 rounded-full"
                        style={{ backgroundColor: opt.previewAccent }}
                      />
                      <div
                        className="h-4 w-full rounded-md"
                        style={{ backgroundColor: opt.previewCard }}
                      />
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-100">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5 text-indigo-400" />
                        {t(meta.nameKey)}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                    </div>
                    <p className="text-[11px] leading-snug text-slate-400">{t(meta.descKey)}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Modular Workspace Presets & Per-Module Visibility (v0.3.0 P0-3) */}
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              {tx("工作台模块显隐 & 场景预设", "Modular Workspace & Role Presets")}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {tx(
                "按你的使用场景一键精简侧边栏与首页驾驶舱；隐藏模块仅收起界面入口，所有历史数据 100% 保留且随时可恢复。",
                "Tailor your sidebar and Today Cockpit by role preset or individual switches. Hiding a module never deletes data."
              )}
            </p>
          </div>
          {hiddenModules.length > 0 && (
            <button
              type="button"
              onClick={() => void onUpdateWorkspace?.("all", [])}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
            >
              {tx("恢复全部显示", "Show All Modules")}
            </button>
          )}
        </div>

        {/* Role Presets */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {WORKSPACE_PRESETS.map((preset) => {
            const active = workspacePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  void onUpdateWorkspace?.(preset.id, hiddenModulesForPreset(preset.id))
                }
                className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
                  active
                    ? "border-indigo-500 bg-indigo-500/15 text-indigo-200"
                    : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className={active ? "text-indigo-200" : "text-slate-100"}>
                    {tx(preset.zh, preset.en)}
                  </span>
                  {active && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                </div>
                <p className="text-[10px] leading-snug text-slate-400">
                  {tx(preset.descZh, preset.descEn)}
                </p>
              </button>
            );
          })}
        </div>

        {/* Per-Module Switches */}
        <div className="space-y-2 border-t border-slate-800/80 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>{tx("逐项模块开关", "Individual Module Visibility")}</span>
            <span className="text-[10px] text-slate-500">
              {tx(
                `核心模块固定保留：今日驾驶舱 / AI 对话 / 大模型配置 / 系统设置 / 关于 (${CORE_LOCKED_MODULES.length} 项)`,
                `Always visible core: Today / AI Chat / LLM / Settings / About (${CORE_LOCKED_MODULES.length})`
              )}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TOGGLEABLE_MODULES.map((mod) => {
              const visible = !hiddenModules.includes(mod.id);
              return (
                <label
                  key={mod.id}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-xs transition ${
                    visible
                      ? "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                      : "border-slate-900 bg-slate-950/35 opacity-60"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={visible}
                    onChange={() => {
                      const nextHidden = visible
                        ? [...hiddenModules, mod.id]
                        : hiddenModules.filter((x) => x !== mod.id);
                      const nextPreset = detectWorkspacePreset(nextHidden);
                      void onUpdateWorkspace?.(nextPreset, nextHidden);
                    }}
                    className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-100">{tx(mod.zh, mod.en)}</div>
                    <div className="mt-0.5 text-[10px] leading-snug text-slate-400">
                      {tx(mod.descZh, mod.descEn)}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </section>

      {/* Service Connection Mode: Standalone Local Engine (Default) vs Cloud Server */}
      <section className="space-y-3.5 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {connMode === "remote" ? (
              <Cloud className="h-4 w-4 text-cyan-400" />
            ) : (
              <HardDrive className="h-4 w-4 text-indigo-400" />
            )}
            {tx("服务运行模式（本机独立引擎 / 云端部署）", "Backend Mode (Local Embedded / Cloud Server)")}
          </div>
          <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 font-mono text-[11px] text-indigo-300">
            {inDesktop
              ? connStatus?.mode === "remote"
                ? tx("云端模式", "Cloud Mode")
                : tx("本机独立模式", "Local Standalone")
              : tx("Web / PWA 同源直连", "Web / PWA Same-Origin")}
          </span>
        </div>

        {inDesktop ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setConnMode("local")}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  connMode === "local"
                    ? "border-indigo-500 bg-indigo-600/15"
                    : "border-slate-800 bg-slate-950/50 hover:border-slate-700"
                }`}
              >
                <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-100">
                    {tx("本机独立引擎（默认推荐）", "Local Embedded Engine (Default)")}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {tx(
                      "数据全部留在当前 Mac，自动启动 App 内置守护进程，无需云端服务器。",
                      "All data stays on this Mac. Auto-launches embedded daemon with zero cloud setup."
                    )}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setConnMode("remote")}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  connMode === "remote"
                    ? "border-cyan-500 bg-cyan-500/10"
                    : "border-slate-800 bg-slate-950/50 hover:border-slate-700"
                }`}
              >
                <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-100">
                    {tx("云端自建服务器（Docker / VPS）", "Cloud Self-Hosted Server (Docker / VPS)")}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {tx(
                      "连接到云端部署的 Hyperman 服务，多设备 7×24 随时同步（桌面端不启动本地引擎）。",
                      "Connect to your cloud Hyperman server for 24/7 multi-device sync."
                    )}
                  </p>
                </div>
              </button>
            </div>

            {connMode === "local" ? (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/55 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    {tx("当前地址：", "Endpoint: ")}
                    <code className="text-slate-200">
                      {connStatus?.active_base_url || `http://127.0.0.1:${localPortInput || "18790"}`}
                    </code>
                    {" · "}
                    {connStatus?.sidecar_available
                      ? tx("内嵌引擎已就绪", "Embedded sidecar ready")
                      : tx("开发模式外部守护进程", "Dev external daemon")}
                  </span>
                  {connStatus?.mode !== "local" && (
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={() => void handleApplyConnectionMode("local")}
                      className="rounded-lg bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {tx("切换回本机引擎", "Switch to Local")}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
                  <div>
                    <div className="font-medium text-slate-200">
                      {tx("本机监听端口（冲突自动顺延）", "Local Engine Port (auto-fallback on conflict)")}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {tx(
                        "默认 18790；若启动时端口被其他软件占用会自动顺延并记住新端口，也可在此手动修改并立即重启引擎。",
                        "Defaults to 18790. Auto-switches & persists on conflict, or set a custom port and restart immediately."
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={localPortInput}
                      onChange={(e) => setLocalPortInput(e.target.value)}
                      className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      disabled={
                        connBusy ||
                        Number.parseInt(localPortInput.trim(), 10) === (connStatus?.local_port || 18790)
                      }
                      onClick={() => void handleApplyConnectionMode("local")}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {tx("应用端口并重启", "Apply & Restart")}
                    </button>
                  </div>
                </div>

                {connStatus?.sidecar_available && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
                    <div>
                      <div className="font-medium text-slate-200">
                        {tx("开机自启与 7×24 后台常驻（macOS launchd）", "7×24 Background Autostart (macOS launchd)")}
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {tx(
                          "开启后即使完全退出桌面窗口，定时提醒、微信 ClawBot 与手机 PWA 仍持续在线。",
                          "Keep reminders, WeChat ClawBot & iPhone PWA online even when the desktop app is closed."
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={() => void handleToggleLaunchd(!connStatus.launchd_installed)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                        connStatus.launchd_installed
                          ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                          : "bg-indigo-600 text-white hover:bg-indigo-500"
                      }`}
                    >
                      {connStatus.launchd_installed
                        ? tx("已开启常驻（点击关闭）", "Autostart ON (Disable)")
                        : tx("一键开启 7×24 常驻", "Enable 24/7 Autostart")}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/55 p-3">
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-300">
                      {tx("云端服务器地址（推荐 HTTPS）", "Cloud Server URL (HTTPS recommended)")}
                    </span>
                    <input
                      value={remoteUrl}
                      onChange={(e) => setRemoteUrl(e.target.value)}
                      placeholder="https://hyperman.yourdomain.com"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-300">
                      {tx("云端鉴权令牌（HYPERMAN_AUTH_TOKEN）", "Cloud Bearer Token")}
                    </span>
                    <input
                      type="password"
                      value={remoteToken}
                      onChange={(e) => setRemoteToken(e.target.value)}
                      placeholder="hm_..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-cyan-500"
                    />
                  </label>
                </div>

                {connTest && (
                  <div
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                      connTest.ok
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                        : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                    }`}
                  >
                    {connTest.detail}
                    {connTest.version ? ` (v${connTest.version})` : ""}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={connBusy || !remoteUrl.trim()}
                    onClick={() => void handleTestRemote()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
                  >
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                    {tx("测试云端连通", "Test Connection")}
                  </button>
                  <button
                    type="button"
                    disabled={connBusy || !remoteUrl.trim()}
                    onClick={() => void handleApplyConnectionMode("remote")}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {tx("应用并切换到云端", "Save & Connect to Cloud")}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-slate-400">
            {tx(
              `当前通过浏览器 / PWA 访问，已自动同源连接至 ${typeof window !== "undefined" ? window.location.origin : ""}。本机独立 DMG 与云端 Docker 部署均支持同一套前端与 API。`,
              `Connected via browser/PWA to ${typeof window !== "undefined" ? window.location.origin : ""}. Both standalone Mac DMG and Cloud Docker deployments share the same UI and API.`
            )}
          </p>
        )}
      </section>

      {/* WeChat ClawBot Section */}
      <section className="space-y-3.5 rounded-xl border border-emerald-500/30 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
            <MessageCircle className="h-4 w-4 text-emerald-400" />
            {tx("微信 ClawBot 双向通道（腾讯官方 iLink 协议）", "WeChat ClawBot Two-Way Channel (Tencent iLink)")}
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              wxStatus?.status === "connected" && wxStatus.has_context_token
                ? "bg-emerald-500/20 text-emerald-300"
                : wxStatus?.status === "connected"
                  ? "bg-amber-500/20 text-amber-200"
                  : wxStatus?.status === "expired"
                    ? "bg-rose-500/20 text-rose-300"
                    : "bg-slate-800 text-slate-400"
            }`}
          >
            {wxStatus?.status === "connected" && wxStatus.has_context_token
              ? tx("在线双向就绪", "Online & Ready")
              : wxStatus?.status === "connected"
                ? tx("已扫码 · 待微信发首条消息激活推送", "Linked · Send 1 msg in WeChat")
                : wxStatus?.status === "expired"
                  ? tx("会话已过期 · 请重新扫码", "Expired · Re-scan QR")
                  : tx("未绑定", "Not Linked")}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-400">
          {tx(
            "绑定后可在微信接收 Hyperman 提醒/晨报/Agent 审批通知并带链接直达工作台；同时支持日常与 K12 微信指令：",
            "Receive reminders, briefs & Agent approval alerts in WeChat with deep links, plus daily & K12 Study commands:"
          )}
        </p>

        <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 text-[11px] text-slate-300 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="font-medium text-slate-200">{tx("日常与 Agent 指令", "Daily & Agent")}</div>
            <div>• {tx("直接发文字/链接 → 收件箱自动分诊", "Text/URL → Inbox AI triage")}</div>
            <div>• <code>/todo &lt;内容&gt;</code> · <code>/today</code> · {tx("回复 允许/拒绝 审批", "allow/deny approval")}</div>
          </div>
          <div className="space-y-1">
            <div className="font-medium text-emerald-300">{tx("K12 学习辅导指令", "K12 Study Commands")}</div>
            <div>• {tx("直接转发群里的 PDF / Word / 作业照片 → 自动存资料库", "Forward PDF / Word / photos → auto-save to Study Library")}</div>
            <div>• <code>/作业 数学 [内容]</code> {tx("存文字作业或开启10分钟连续收集", "save text homework or 10m capture mode")}</div>
            <div>• <code>/出题 数学 [题数] [基础|标准|拔高]</code> {tx("手机出卷并生成 A4 打印 PDF", "generate targeted quiz + A4 print PDF")}</div>
            <div>• <code>/k12</code> · <code>/错题 数学 &lt;题&gt;</code> · <code>/讲题 &lt;题&gt;</code></div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={wxStatus?.enabled ?? true}
              onChange={async (e) => {
                setWxStatus(await api.updateWeChatConfig({ enabled: e.target.checked }));
              }}
            />
            {tx("启用微信主动推送", "Enable proactive WeChat push")}
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={wxStatus?.desensitized_push ?? false}
              onChange={async (e) => {
                setWxStatus(await api.updateWeChatConfig({ desensitized_push: e.target.checked }));
              }}
            />
            {tx(
              "隐私脱敏模式（微信仅发“有新提醒 + 链接”，不发送正文细节）",
              "Privacy mode (send generic alert + deep link only)"
            )}
          </label>
        </div>

        {wxStatus?.last_error && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
            {tx("最近状态提示：", "Status note: ")}
            {wxStatus.last_error}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={wxBusy}
            onClick={() => void handleStartWeChatQr()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <QrCode className="h-3.5 w-3.5" />
            {wxStatus?.status === "connected"
              ? tx("重新扫码绑定", "Re-scan QR")
              : tx("生成微信扫码绑定二维码", "Generate WeChat Binding QR")}
          </button>
          {wxStatus?.status === "connected" && (
            <>
              <button
                type="button"
                disabled={wxBusy}
                onClick={() => void handleTestWeChat()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-emerald-200 hover:bg-emerald-500/25"
              >
                <Send className="h-3.5 w-3.5" /> {tx("发送微信测试消息", "Send Test Message")}
              </button>
              <button
                type="button"
                onClick={async () => setWxStatus(await api.getWeChatStatus())}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" /> {tx("刷新状态", "Refresh")}
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnectWeChat()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-rose-300 hover:bg-rose-500/20"
              >
                <Unplug className="h-3.5 w-3.5" /> {tx("解除绑定", "Disconnect")}
              </button>
            </>
          )}
        </div>

        {wxStatus?.status === "connected" && (
          <div className="space-y-1 text-[11px] text-slate-500">
            <div>
              Bot ID: <code className="text-slate-300">{wxStatus.ilink_bot_id ?? "-"}</code> ·{" "}
              {tx("长轮询心跳:", "Poller:")}{" "}
              <span className={wxStatus.polling_active ? "text-emerald-400" : "text-amber-300"}>
                {wxStatus.polling_active ? tx("运行中", "Active") : tx("自动重连中", "Reconnecting")}
              </span>{" "}
              · {tx("最近微信互动:", "Last message:")}{" "}
              {wxStatus.last_user_msg_at
                ? new Date(wxStatus.last_user_msg_at).toLocaleString()
                : tx("尚未收到消息（请用微信给 ClawBot 发一句 /help）", "Waiting for first message (/help)")}
            </div>
            <div className="text-[10px] text-slate-500">
              {tx(
                "保活说明：腾讯 iLink 依赖持续长轮询保活，且仅允许在最近互动后约 24 小时内主动推送。若 Mac 长时间休眠或数日无对话可能触发服务端会话过期 (-14)，需重新扫码；若需 24/7 无人值守推送建议同时配置 Bark 或使用 Docker 云端常驻。",
                "Keepalive note: Tencent iLink relies on continuous long-polling and a ~24h proactive push window after your last message. Long Mac sleep or extended idle may trigger server-side expiry (-14); configure Bark or 24/7 Docker hosting for unattended alerts."
              )}
            </div>
          </div>
        )}

        {wxQr && (
          <div className="flex flex-col items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/90 p-4">
            <img
              src={wxQr.qrcode_svg}
              alt="WeChat ClawBot Login QR"
              className="h-48 w-48 rounded-lg bg-white p-2"
            />
            {wxScanState && <p className="text-xs text-emerald-300">{wxScanState}</p>}
          </div>
        )}
      </section>

      {/* Pairing */}
      {pairing && (
        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <QrCode className="h-4 w-4 text-cyan-400" />
              {tx("iPhone PWA & Shortcuts 扫码配对", "iPhone PWA & Shortcuts QR Pairing")}
            </div>
            {pairing.lan_ip && (
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                {tx("本机局域网 IP:", "LAN IP:")} {pairing.lan_ip}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            {pairing.pairing_qr_svg && (
              <img
                src={pairing.pairing_qr_svg}
                alt="iPhone PWA Pairing QR"
                className="h-36 w-36 shrink-0 rounded-lg border border-slate-800 bg-white p-1.5"
              />
            )}
            <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-400">
              <div>
                <div className="flex items-center justify-between">
                  <span>
                    {tx(
                      "iPhone 相机扫码或 Safari 打开此链接，再点「分享 → 添加到主屏幕」即可永久登录：",
                      "Scan with iPhone camera or open in Safari, then tap Share → Add to Home Screen:"
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(pairing.pairing_url);
                      setNotice(tx("已复制 iPhone 配对链接到剪贴板。", "Pairing URL copied."));
                    }}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-cyan-300 hover:bg-slate-700"
                  >
                    {tx("复制链接", "Copy URL")}
                  </button>
                </div>
                <div className="mt-1 break-all rounded bg-slate-950 p-2 font-mono text-[11px] text-cyan-300">
                  {pairing.pairing_url}
                </div>
              </div>
              {pairing.lan_url && (
                <div>
                  {tx("局域网直连地址：", "LAN Direct URL: ")}
                  <code className="ml-1 text-slate-200">{pairing.lan_url}</code>
                </div>
              )}
              <div>
                {tx("iOS 快捷指令 POST 接口：", "iOS Shortcut POST Endpoint: ")}
                <code className="ml-1 text-slate-200">{pairing.ios_shortcut_endpoint}</code>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Auth Token */}
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
          <KeyRound className="h-4 w-4 text-amber-400" />
          {tx("鉴权令牌（Bearer Token）", "Authentication Token (Bearer)")}
        </div>
        <p className="text-xs text-slate-400">
          {tx(
            "Mac Tauri 桌面端会自动读取 ~/.hyperman/auth.token；若通过浏览器调试，可手动粘贴该令牌。",
            "Mac desktop auto-reads ~/.hyperman/auth.token; paste manually if debugging in browser."
          )}
        </p>
        <div className="flex gap-2">
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder={tx("粘贴 ~/.hyperman/auth.token 内容", "Paste ~/.hyperman/auth.token")}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setStoredToken(tokenInput);
              onTokenChanged();
              void loadAll();
              setNotice(tx("本地 Token 已更新。", "Local token updated."));
            }}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
          >
            {tx("应用 Token", "Apply Token")}
          </button>
        </div>
      </section>

      {/* Core Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">
              {tx("Obsidian Vault 根目录绝对路径", "Obsidian Vault Absolute Path")}
            </span>
            <input
              value={form.obsidian_vault_path}
              onChange={(e) => setForm({ ...form, obsidian_vault_path: e.target.value })}
              placeholder="/Users/you/Documents/ObsidianVault"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">{tx("受管子目录前缀", "Managed Subdirectory Prefix")}</span>
            <input
              value={form.obsidian_managed_prefix}
              onChange={(e) => setForm({ ...form, obsidian_managed_prefix: e.target.value })}
              placeholder="Hyperman"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">{tx("Bark 推送地址（可选）", "Bark Push URL (Optional)")}</span>
            <input
              value={form.bark_url}
              onChange={(e) => setForm({ ...form, bark_url: e.target.value })}
              placeholder="https://api.day.app/<YOUR_BARK_KEY>"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-slate-300">
              {tx("Tailscale 内网访问地址（用于离家 5G 访问）", "Tailscale Base URL (Remote 5G Access)")}
            </span>
            <input
              value={form.tailscale_base_url}
              onChange={(e) => setForm({ ...form, tailscale_base_url: e.target.value })}
              placeholder="http://macbook-pro.tailnet-xxxx.ts.net:18790"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={form.backup_git_enabled}
              onChange={(e) => setForm({ ...form, backup_git_enabled: e.target.checked })}
            />
            {tx(
              "备份时自动对 Obsidian Vault 执行 Git Commit & Push",
              "Auto Git Commit & Push Obsidian Vault on backup"
            )}
          </label>
          {form.backup_git_enabled && (
            <div className="ml-5 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px]">
              {!form.obsidian_vault_path.trim() ? (
                <p className="text-amber-300">
                  {tx(
                    "提示：请先在上方填写 Obsidian Vault 路径后再启用自动 Git 推送。",
                    "Tip: Configure your Obsidian Vault path above before enabling auto Git push."
                  )}
                </p>
              ) : !form.obsidian_vault_git_ready ? (
                <div className="space-y-1 text-amber-300">
                  <p>
                    {tx(
                      "当前 Obsidian Vault 目录尚未初始化 Git（未检测到 .git），备份时会自动跳过推送。请先在终端执行一次：",
                      "No .git repository detected in your Obsidian Vault yet (push will be skipped). Run once in Terminal:"
                    )}
                  </p>
                  <code className="block overflow-x-auto rounded bg-slate-900 px-2 py-1 text-[10px] text-slate-200">
                    {`cd "${form.obsidian_vault_path.trim()}" && git init && git remote add origin <你的私有仓库地址>`}
                  </code>
                </div>
              ) : !form.obsidian_vault_git_remote ? (
                <p className="text-amber-300">
                  {tx(
                    "已检测到 .git 仓库，但尚未绑定远端仓库（git remote add origin ...），推送将会失败。",
                    "Git repository detected, but no remote is configured (git remote add origin ...)."
                  )}
                </p>
              ) : (
                <p className="text-emerald-300">
                  {tx(
                    `已检测到 Obsidian Vault Git 仓库与远端（${form.obsidian_vault_git_remote}），备份时将自动提交并推送。`,
                    `Obsidian Vault Git repository & remote (${form.obsidian_vault_git_remote}) ready.`
                  )}
                </p>
              )}
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={form.telemetry_enabled ?? true}
            onChange={(e) => setForm({ ...form, telemetry_enabled: e.target.checked })}
          />
          {tx(
            "允许发送匿名装机统计（每日最多 1 次，仅上报不可逆设备哈希、版本与系统架构，绝不含任何个人数据）",
            "Share anonymous install count (at most once per day: irreversible device hash, version & OS/arch only; zero personal data)"
          )}
        </label>

        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <Save className="h-3.5 w-3.5" /> {t("settings.saveBtn")}
        </button>
      </form>

      {/* Backup & Restore */}
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
            <Database className="h-4 w-4 text-emerald-400" />
            {tx("数据快照、恢复与导入", "Data Snapshots, Restore & Import")}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importFileRef}
              type="file"
              accept=".db"
              className="hidden"
              onChange={(e) => void handleImportBackupFile(e)}
            />
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => importFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" /> {tx("导入 .db 备份", "Import .db")}
            </button>
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => void handleRunBackup()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> {tx("立即执行数据备份", "Run Backup Now")}
            </button>
          </div>
        </div>

        <div className="text-xs text-slate-400">
          {tx("守护进程版本：", "Daemon: ")}
          {health?.version ?? "-"} · SQLite: {health?.sqlite_status ?? "-"} ·{" "}
          {tx("最近备份：", "Last backup: ")}
          {health?.last_backup_at ?? tx("尚未执行", "Never")}
        </div>

        {/* Snapshot files with 7-day default & date query filter (operation logs hidden) */}
        {(() => {
          const toLocalYmd = (iso: string): string => {
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
            const pad = (n: number) => String(n).padStart(2, "0");
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          };
          const cutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
          const filteredSnapshots = backupSnapshots.filter((snap) => {
            if (snapshotDateFilter) {
              return (
                toLocalYmd(snap.created_at) === snapshotDateFilter ||
                snap.created_at.slice(0, 10) === snapshotDateFilter ||
                snap.filename.includes(snapshotDateFilter)
              );
            }
            const t = new Date(snap.created_at).getTime();
            return Number.isNaN(t) ? true : t >= cutoffMs;
          });
          return (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-slate-300">
                  {snapshotDateFilter
                    ? tx(
                        `${snapshotDateFilter} 快照（共 ${filteredSnapshots.length} 份，总计 ${backupSnapshots.length} 份；恢复前自动备份当前数据）`,
                        `Snapshots on ${snapshotDateFilter} (${filteredSnapshots.length} / ${backupSnapshots.length} total)`
                      )
                    : tx(
                        `近 7 天本地快照（显示 ${filteredSnapshots.length} 份，总计 ${backupSnapshots.length} 份；恢复前自动备份当前数据）`,
                        `Last 7 days snapshots (${filteredSnapshots.length} shown / ${backupSnapshots.length} total)`
                      )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <label className="inline-flex items-center gap-1.5 text-slate-400">
                    <span>{tx("按日期查询：", "Date:")}</span>
                    <input
                      type="date"
                      value={snapshotDateFilter}
                      onChange={(e) => setSnapshotDateFilter(e.target.value)}
                      className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-indigo-500"
                    />
                  </label>
                  {snapshotDateFilter && (
                    <button
                      type="button"
                      onClick={() => setSnapshotDateFilter("")}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                    >
                      {tx("近 7 天", "Last 7d")}
                    </button>
                  )}
                </div>
              </div>
              {filteredSnapshots.length === 0 ? (
                <div className="rounded-lg bg-slate-950/50 px-3 py-2 text-xs text-slate-500">
                  {snapshotDateFilter
                    ? tx(
                        `${snapshotDateFilter} 暂无快照记录，可切换其他日期或点击「近 7 天」查看。`,
                        `No snapshots found for ${snapshotDateFilter}.`
                      )
                    : tx(
                        "近 7 天暂无本地快照，点击右上角「立即执行数据备份」即可创建，或指定历史日期查询。",
                        "No local snapshots in the last 7 days. Click Run Backup Now or pick a specific date."
                      )}
                </div>
              ) : (
                filteredSnapshots.map((snap) => (
                  <div
                    key={snap.filename}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-slate-200">{snap.filename}</span>
                      <span className="text-slate-500">{snap.size_kb} KB</span>
                      <span className="text-slate-500">
                        {snap.created_at.replace("T", " ").slice(0, 19)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={backupBusy}
                        onClick={() => void handleDownloadSnapshot(snap.filename)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" /> {tx("下载", "Download")}
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy}
                        onClick={() => void handleRestoreSnapshot(snap.filename)}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" /> {tx("恢复", "Restore")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })()}
      </section>
    </div>
  );
}
