import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  invokeTauriCommand,
  isTauriRuntime,
  listenTauriEvent,
  openExternalUrl,
} from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { UpdateCheckResponse } from "@/lib/types";
import { getPrimaryDownloadForPlatform, pickLocalizedText } from "@/lib/updates";

interface UpdateProgressEvent {
  stage: "downloading" | "installing" | "restarting" | "error";
  percent: number;
  downloaded_bytes: number;
  total_bytes: number;
  message: string;
}

interface Props {
  updateInfo: UpdateCheckResponse | null;
  open: boolean;
  onLater: () => void;
  onOpenAbout: () => void;
}

function formatBytesMb(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdatePopupCard({ updateInfo, open, onLater, onOpenAbout }: Props) {
  const { locale, tx } = useI18n();
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenTauriEvent<UpdateProgressEvent>("hyperman://update-progress", (evt) => {
      if (!active || !evt) return;
      setProgress(evt);
      if (evt.stage === "error") {
        setErrorMsg(evt.message);
        setInstalling(false);
      }
    })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  if (!open || !updateInfo || !updateInfo.has_update || !updateInfo.latest_version) {
    return null;
  }

  const summary = pickLocalizedText(updateInfo.summary, locale);
  const primary = getPrimaryDownloadForPlatform(updateInfo);
  const platformKey = updateInfo.platform_key as "macos_arm64" | "macos_x64" | "windows_x64";
  const matchedDownload = updateInfo.downloads?.[platformKey];
  const mirrorUrl = matchedDownload?.mirror_url || null;
  const canAutoInstall = isTauriRuntime() && primary.isDirectPackage && Boolean(primary.url);

  const handleUpdateNow = async () => {
    setErrorMsg(null);
    if (!canAutoInstall) {
      if (primary.url) {
        await openExternalUrl(primary.url);
      } else {
        onOpenAbout();
      }
      return;
    }

    setInstalling(true);
    setProgress({
      stage: "downloading",
      percent: 0,
      downloaded_bytes: 0,
      total_bytes: 0,
      message: tx("正在连接更新源并下载安装包...", "Connecting to update server..."),
    });
    try {
      await invokeTauriCommand("download_and_install_update", {
        url: primary.url,
        mirrorUrl,
        version: updateInfo.latest_version,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setInstalling(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={tx("发现新版本", "Update Available")}
      className="fixed bottom-4 right-4 z-50 w-[356px] max-w-[calc(100vw-2rem)] rounded-2xl border border-indigo-500/45 bg-slate-900/95 p-4 text-xs text-slate-200 shadow-2xl backdrop-blur-md max-md:bottom-20"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
            <ArrowUpCircle className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-100">
              <span>{tx("发现新版本", "Update Available")}</span>
              <span className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">
                v{updateInfo.current_version} → v{updateInfo.latest_version}
              </span>
            </div>
            {updateInfo.released_at && (
              <div className="mt-0.5 text-[10px] text-slate-400">
                {tx(`发布日期：${updateInfo.released_at}`, `Released ${updateInfo.released_at}`)}
                {matchedDownload?.size ? ` · ${matchedDownload.size}` : ""}
              </div>
            )}
          </div>
        </div>
        {!installing && (
          <button
            type="button"
            onClick={onLater}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            title={tx("暂不更新", "Later")}
            aria-label={tx("关闭", "Close")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Release summary */}
      <div className="mt-3 max-h-32 overflow-y-auto rounded-xl border border-slate-800/90 bg-slate-950/60 p-2.5 text-[11px] leading-relaxed text-slate-300">
        {summary ||
          tx(
            "包含新功能升级、性能优化与稳定性改进，覆盖更新将完整保留你的本地数据与配置。",
            "Includes new features, performance improvements, and bug fixes. Your local data is preserved."
          )}
      </div>

      {/* Live download / install progress */}
      {installing && progress && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-indigo-300">
            <span className="inline-flex items-center gap-1.5">
              {progress.stage === "restarting" ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <Loader2 className="h-3 w-3 animate-spin" />
              )}
              <span>{progress.message}</span>
            </span>
            {progress.stage === "downloading" && progress.total_bytes > 0 && (
              <span className="font-mono text-[10px] text-slate-400">
                {progress.percent}% ({formatBytesMb(progress.downloaded_bytes)} /{" "}
                {formatBytesMb(progress.total_bytes)})
              </span>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-indigo-500 transition-all duration-200"
              style={{
                width: `${
                  progress.stage === "downloading"
                    ? Math.max(progress.percent, 4)
                    : 100
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Error feedback with manual fallback */}
      {errorMsg && (
        <div className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="leading-snug">{errorMsg}</p>
            {primary.url && (
              <button
                type="button"
                onClick={() => void openExternalUrl(primary.url)}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-300 underline hover:text-indigo-200"
              >
                <ExternalLink className="h-3 w-3" />
                {tx("改用浏览器手动下载安装包", "Download manually in browser")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div className="mt-3.5 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={installing}
          onClick={() => {
            onOpenAbout();
          }}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 transition hover:text-indigo-300 disabled:opacity-40"
        >
          <Sparkles className="h-3 w-3" />
          {tx("完整日志", "Changelog")}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={installing}
            onClick={onLater}
            className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white disabled:opacity-40"
          >
            {tx("暂不更新", "Later")}
          </button>
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleUpdateNow()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {installing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {installing
              ? tx("更新中...", "Updating...")
              : tx("立即更新", "Update Now")}
          </button>
        </div>
      </div>
    </div>
  );
}
