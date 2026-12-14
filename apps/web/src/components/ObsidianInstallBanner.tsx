import { useState } from "react";
import { BookOpen, Download, ExternalLink, FolderPlus, Settings, X } from "lucide-react";
import { api, openExternalUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { HealthResponse } from "@/lib/types";

const DISMISS_KEY = "hyperman_obsidian_install_dismissed_v1";
const DEFAULT_OBSIDIAN_URL = "https://obsidian.md/download";

interface Props {
  health: HealthResponse | null | undefined;
  onConfigure?: () => void;
  onVaultInitialized?: () => Promise<void> | void;
  dismissible?: boolean;
}

export function ObsidianInstallBanner({
  health,
  onConfigure,
  onVaultInitialized,
  dismissible = false,
}: Props) {
  const { tx } = useI18n();
  const [dismissed, setDismissed] = useState(() => {
    if (!dismissible || typeof window === "undefined") return false;
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  });
  const [initializing, setInitializing] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  // If Obsidian is installed OR user already configured a local Markdown folder, no warning banner needed.
  if (
    !health ||
    health.obsidian_app_installed !== false ||
    health.obsidian_vault_configured ||
    dismissed
  ) {
    return null;
  }

  const downloadUrl = health.obsidian_download_url || DEFAULT_OBSIDIAN_URL;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore storage errors
    }
  };

  const handleInitLocal = async () => {
    setInitializing(true);
    setInitError(null);
    try {
      await api.initLocalObsidianVault();
      await onVaultInitialized?.();
    } catch (err) {
      setInitError(err instanceof Error ? err.message : String(err));
    } finally {
      setInitializing(false);
    }
  };

  return (
    <div className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-slate-200">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <div className="font-semibold text-amber-200">
              {tx(
                "未检测到 Obsidian：可直接启用本地 Markdown 文件夹替代（无需安装）",
                "Obsidian not detected — use a local Markdown folder instead (no install needed)"
              )}
            </div>
            <p className="leading-relaxed text-slate-300">
              {tx(
                "Hyperman 知识库底层为纯本地 .md 文件。点击下方按钮一键启用默认本地笔记目录（~/.hyperman/notes），即可直接使用网页剪藏、每日复盘、投研档案与新建/编辑笔记；以后若安装 Obsidian，直接打开该目录即可无缝衔接。",
                "Hyperman stores notes as standard local .md files. Enable a local Markdown folder (~/.hyperman/notes) in one click to use clipping, daily reviews, investing notes, and built-in editing right away — and open it in Obsidian anytime later."
              )}
            </p>
            {initError && <p className="text-rose-300">{initError}</p>}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={initializing}
                onClick={() => void handleInitLocal()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                {initializing
                  ? tx("正在初始化本地目录...", "Initializing...")
                  : tx("一键启用本地 Markdown 目录", "Use Local Markdown Folder")}
              </button>
              {onConfigure && (
                <button
                  type="button"
                  onClick={onConfigure}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-white"
                >
                  <Settings className="h-3.5 w-3.5" />
                  {tx("自定义目录路径", "Choose Custom Folder")}
                </button>
              )}
              <button
                type="button"
                onClick={() => void openExternalUrl(downloadUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/50 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                {tx("下载 Obsidian（可选）", "Download Obsidian (Optional)")}
                <ExternalLink className="h-3 w-3 opacity-80" />
              </button>
            </div>
          </div>
        </div>

        {dismissible && (
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800/80 hover:text-slate-100"
            title={tx("稍后再说", "Dismiss for now")}
            aria-label={tx("关闭提示", "Dismiss")}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
