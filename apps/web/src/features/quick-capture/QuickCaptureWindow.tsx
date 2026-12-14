import { useEffect, useState } from "react";
import { CornerDownLeft, Loader2, Sparkles } from "lucide-react";
import { api, bootstrapAuthToken, getStoredToken, invokeTauriCommand } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

/**
 * Standalone floating capture bar mounted at `/quick-capture`.
 * Triggered system-wide via Option+Space in Tauri v2 (`640x160` borderless window).
 */
export function QuickCaptureWindow() {
  const { tx } = useI18n();
  const [text, setText] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.body.classList.add("quick-capture-mode");
    void bootstrapAuthToken();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void invokeTauriCommand("hide_quick_capture");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("quick-capture-mode");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setStatusMsg(null);
    try {
      if (!getStoredToken()) {
        await bootstrapAuthToken();
      }
      const isUrl = /^https?:\/\/\S+$/i.test(trimmed);
      await api.createInbox({
        source: "desktop_quick",
        content_type: isUrl ? "url" : "text",
        raw_content: trimmed,
        auto_triage: true,
        async_triage: true,
      });
      setText("");
      setStatusMsg(tx("已秒速收入 Hyperman Inbox（AI 后台分诊中）", "Captured instantly to Inbox"));
      window.setTimeout(() => {
        setStatusMsg(null);
        void invokeTauriCommand("hide_quick_capture");
      }, 220);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-screen w-screen items-center justify-center p-2">
      <form
        onSubmit={handleSubmit}
        className="flex w-full flex-col gap-2 rounded-2xl border border-indigo-500/40 bg-slate-900/95 px-4 py-3.5 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-center gap-2.5">
          <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={tx(
              "快速记录闪念、待办或粘贴 URL... (Enter 提交 · Esc 隐藏)",
              "Quick capture ideas, tasks, or URLs... (Enter to save · Esc to hide)"
            )}
            className="flex-1 bg-transparent text-base text-slate-100 placeholder-slate-500 outline-none"
          />
          <button
            type="submit"
            disabled={submitting || !text.trim()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CornerDownLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Hyperman Quick Capture · Option+Space</span>
          {statusMsg && <span className="text-emerald-300">{statusMsg}</span>}
        </div>
      </form>
    </div>
  );
}
