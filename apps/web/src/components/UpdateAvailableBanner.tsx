import { ArrowUpCircle, Download, ExternalLink, Sparkles, X } from "lucide-react";
import { openExternalUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { UpdateCheckResponse } from "@/lib/types";
import { getPrimaryDownloadForPlatform, pickLocalizedText } from "@/lib/updates";

interface Props {
  updateInfo: UpdateCheckResponse | null;
  dismissed: boolean;
  onDismiss: () => void;
  onOpenAbout: () => void;
}

export function UpdateAvailableBanner({ updateInfo, dismissed, onDismiss, onOpenAbout }: Props) {
  const { locale, tx } = useI18n();

  if (!updateInfo || !updateInfo.has_update || dismissed) {
    return null;
  }

  const summary = pickLocalizedText(updateInfo.summary, locale);
  const primaryDownload = getPrimaryDownloadForPlatform(updateInfo);

  return (
    <div className="mb-4 rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-3.5 text-xs text-slate-200">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <ArrowUpCircle className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-indigo-200">
              <span>
                {tx(
                  `发现新版本 v${updateInfo.latest_version} 可用`,
                  `New version v${updateInfo.latest_version} is available`
                )}
              </span>
              <span className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-300">
                v{updateInfo.current_version} → v{updateInfo.latest_version}
              </span>
              {updateInfo.released_at && (
                <span className="text-[11px] font-normal text-slate-400">
                  {updateInfo.released_at}
                </span>
              )}
            </div>
            {summary && (
              <p className="line-clamp-2 leading-relaxed text-slate-300">{summary}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenAbout}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {tx("查看更新日志与下载", "View Changelog & Downloads")}
              </button>
              {primaryDownload.url && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(primaryDownload.url)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  {primaryDownload.isDirectPackage
                    ? tx("直接下载安装包", "Download Installer")
                    : tx("前往官网下载", "Open Website")}
                  <ExternalLink className="h-3 w-3 opacity-80" />
                </button>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800/80 hover:text-slate-100"
          title={tx("忽略此版本提示", "Dismiss this version")}
          aria-label={tx("关闭更新提示", "Dismiss update notice")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
