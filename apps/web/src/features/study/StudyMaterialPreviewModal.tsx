import { useEffect, useState } from "react";
import {
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, isTauriRuntime } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { StudyMaterial } from "@/lib/types";

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic"]);

interface Props {
  material: StudyMaterial;
  onClose: () => void;
  onUpdated: (updated: StudyMaterial) => void;
}

export function StudyMaterialPreviewModal({ material, onClose, onUpdated }: Props) {
  const { tx } = useI18n();
  const [viewMode, setViewMode] = useState<"original" | "text">("original");
  const [detail, setDetail] = useState<StudyMaterial>(material);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<"fit" | "100" | "150">("fit");
  const [visionLoading, setVisionLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ext = detail.file_ext.toLowerCase();
  const isPdf = ext === ".pdf";
  const isImage = IMAGE_EXTS.has(ext);
  const canVision = isPdf || isImage;

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    setLoading(true);
    setError(null);
    setPreviewHtml(null);
    setBlobUrl(null);

    void (async () => {
      try {
        const full = await api.getStudyMaterial(material.id);
        if (!alive) return;
        setDetail(full);

        if (isPdf || isImage) {
          const blob = await api.fetchStudyMaterialBlob(material.id);
          if (!alive) return;
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        } else {
          const res = await api.getStudyMaterialPreviewHtml(material.id);
          if (!alive) return;
          setPreviewHtml(res.html);
        }
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [material.id, isPdf, isImage]);

  const handleDownload = async () => {
    try {
      const url = blobUrl ?? URL.createObjectURL(await api.fetchStudyMaterialBlob(detail.id));
      const a = document.createElement("a");
      a.href = url;
      a.download = detail.rel_path.split("/").pop() || `${detail.title}${detail.file_ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (!blobUrl) {
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenNewTab = async () => {
    try {
      const url = blobUrl ?? URL.createObjectURL(await api.fetchStudyMaterialBlob(detail.id));
      window.open(url, "_blank", "noopener");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAiVision = async () => {
    setVisionLoading(true);
    setNotice(null);
    try {
      const updated = await api.aiVisionParseStudyMaterial(detail.id, 8);
      setDetail(updated);
      onUpdated(updated);
      setViewMode("text");
      setNotice(
        tx(
          `AI 视觉精解完成（共提取 ${updated.text_length} 字，已永久缓存并自动用于出题）`,
          `AI Vision extracted ${updated.text_length} chars and cached locally`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setVisionLoading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            {isImage ? (
              <ImageIcon className="h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-indigo-400" />
            )}
            <span className="truncate font-semibold text-slate-100">{detail.title}</span>
            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
              {detail.subject}
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
              {ext.replace(".", "")}
            </span>
            {detail.page_count ? (
              <span className="hidden font-mono text-[10px] text-slate-400 sm:inline">
                {detail.page_count} {tx("页", "p")}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Original vs Extracted Text toggle */}
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("original")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  viewMode === "original"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Eye className="h-3 w-3" />
                {tx("原貌预览", "Original")}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("text")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  viewMode === "text"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <FileText className="h-3 w-3" />
                {tx(`提取文本 (${detail.text_length}字)`, `Text (${detail.text_length})`)}
              </button>
            </div>

            {canVision && (
              <button
                type="button"
                disabled={visionLoading}
                onClick={() => void handleAiVision()}
                className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 px-2.5 py-1.5 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 disabled:opacity-50"
                title={tx(
                  "调用当前默认多模态大模型精准还原数学公式与题目（消耗少量 Token，永久缓存）",
                  "Use default multimodal LLM to transcribe math formulas & questions precisely"
                )}
              >
                {visionLoading ? (
                  <RefreshCw className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {visionLoading
                  ? tx("AI 识图中...", "Recognizing...")
                  : tx("AI 视觉精解", "AI Vision")}
              </button>
            )}

            {!isTauriRuntime() && (isPdf || isImage) && (
              <button
                type="button"
                onClick={() => void handleOpenNewTab()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-indigo-500/50"
                title={tx("在新窗口全屏打开", "Open in new tab")}
              >
                <ExternalLink className="h-3 w-3" />
                <span className="hidden sm:inline">{tx("新窗口", "Open")}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-indigo-500/50"
              title={tx("下载原文件", "Download original")}
            >
              <Download className="h-3 w-3" />
              <span className="hidden sm:inline">{tx("下载", "Download")}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {notice && (
          <div className="border-b border-indigo-500/30 bg-indigo-500/10 px-4 py-2 text-xs text-indigo-200">
            {notice}
          </div>
        )}

        {/* Modal Body */}
        <div className="relative min-h-0 flex-1 overflow-auto bg-slate-950/90">
          {viewMode === "text" ? (
            <div className="h-full overflow-auto p-5">
              {detail.extracted_text ? (
                <pre className="mx-auto max-w-4xl whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-900/90 p-5 font-mono text-xs leading-relaxed text-slate-200">
                  {detail.extracted_text}
                </pre>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-xs text-slate-400">
                  <p>
                    {detail.parse_error ||
                      tx("当前尚未提取出文本内容。", "No extracted text available yet.")}
                  </p>
                  {canVision && (
                    <button
                      type="button"
                      disabled={visionLoading}
                      onClick={() => void handleAiVision()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2 font-medium text-white hover:bg-fuchsia-500 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {tx("立即用 AI 视觉精解识别题目", "Run AI Vision Now")}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
              <RefreshCw className="h-4 w-4 animate-spin text-indigo-400" />
              {tx("正在加载原貌预览...", "Loading preview...")}
            </div>
          ) : error ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-xs text-rose-300">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setViewMode("text")}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200"
              >
                {tx("切换查看提取文本", "Switch to Extracted Text")}
              </button>
            </div>
          ) : isImage && blobUrl ? (
            <div className="flex min-h-full flex-col items-center p-4">
              <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-300">
                <button
                  type="button"
                  onClick={() => setZoom("fit")}
                  className={`rounded px-2 py-0.5 ${zoom === "fit" ? "bg-indigo-600 text-white" : "hover:bg-slate-800"}`}
                >
                  {tx("适应屏幕", "Fit")}
                </button>
                <button
                  type="button"
                  onClick={() => setZoom("100")}
                  className={`inline-flex items-center gap-0.5 rounded px-2 py-0.5 ${zoom === "100" ? "bg-indigo-600 text-white" : "hover:bg-slate-800"}`}
                >
                  <ZoomOut className="h-3 w-3" /> 100%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom("150")}
                  className={`inline-flex items-center gap-0.5 rounded px-2 py-0.5 ${zoom === "150" ? "bg-indigo-600 text-white" : "hover:bg-slate-800"}`}
                >
                  <ZoomIn className="h-3 w-3" /> 150%
                </button>
              </div>
              <img
                src={blobUrl}
                alt={detail.title}
                className={`rounded-lg border border-slate-800 bg-white shadow-xl ${
                  zoom === "fit"
                    ? "max-h-[70vh] max-w-full object-contain"
                    : zoom === "100"
                      ? "w-auto max-w-none"
                      : "w-[150%] max-w-none"
                }`}
              />
            </div>
          ) : isPdf && blobUrl ? (
            <div className="flex h-full flex-col">
              <iframe
                src={blobUrl}
                title={detail.title}
                className="h-full w-full flex-1 border-0 bg-white"
              />
            </div>
          ) : previewHtml ? (
            <iframe
              srcDoc={previewHtml}
              sandbox=""
              title={detail.title}
              className="h-full w-full border-0 bg-white"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
