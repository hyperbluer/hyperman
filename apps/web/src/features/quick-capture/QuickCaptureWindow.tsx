import { useEffect, useRef, useState } from "react";
import { Camera, CornerDownLeft, Loader2, Mic, MicOff, Sparkles } from "lucide-react";
import { api, bootstrapAuthToken, getStoredToken, invokeTauriCommand } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { isVoiceSupported, startVoiceCapture, type VoiceRecorderSession } from "@/lib/voice";

/**
 * Standalone floating capture bar mounted at `/quick-capture`.
 * Triggered system-wide via Option+Space in Tauri v2 (`640x160` borderless window).
 * Supports text/URL capture, instant voice dictation, and one-click screenshot Q&A.
 */
export function QuickCaptureWindow() {
  const { locale, tx } = useI18n();
  const [text, setText] = useState("");
  const [fromVoice, setFromVoice] = useState(false);
  const [recording, setRecording] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const voiceRef = useRef<VoiceRecorderSession | null>(null);

  useEffect(() => {
    document.body.classList.add("quick-capture-mode");
    void bootstrapAuthToken();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        voiceRef.current?.cancel();
        voiceRef.current = null;
        setRecording(false);
        void invokeTauriCommand("hide_quick_capture");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      voiceRef.current?.cancel();
      document.body.classList.remove("quick-capture-mode");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const toggleVoice = async () => {
    if (recording && voiceRef.current) {
      setStatusMsg(tx("正在完成语音识别...", "Finishing transcription..."));
      const session = voiceRef.current;
      voiceRef.current = null;
      setRecording(false);
      const res = await session.stop();
      if (res.text.trim()) {
        setText((prev) => (prev.trim() ? `${prev.trim()} ${res.text.trim()}` : res.text.trim()));
        setFromVoice(true);
        setStatusMsg(tx("语音已识别，按 Enter 保存", "Transcribed — press Enter to save"));
      } else if (res.error) {
        setStatusMsg(res.error);
      } else {
        setStatusMsg(null);
      }
      return;
    }

    try {
      setStatusMsg(tx("🎙️ 正在聆听，再次点击麦克风结束...", "🎙️ Listening... click mic to stop"));
      const session = await startVoiceCapture({
        lang: locale,
        onInterim: (interim) => {
          if (interim) {
            setText(interim);
            setFromVoice(true);
          }
        },
      });
      voiceRef.current = session;
      setRecording(true);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recording && voiceRef.current) {
      const session = voiceRef.current;
      voiceRef.current = null;
      setRecording(false);
      const res = await session.stop();
      if (res.text.trim()) {
        setText(res.text.trim());
      }
    }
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
        content_type: isUrl ? "url" : fromVoice ? "voice_transcript" : "text",
        raw_content: trimmed,
        auto_triage: true,
        async_triage: true,
      });
      setText("");
      setFromVoice(false);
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
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
          <input
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setFromVoice(false);
            }}
            placeholder={tx(
              "快速记录闪念、待办、语音或粘贴 URL... (Enter 提交 · Esc 隐藏)",
              "Quick capture ideas, voice, tasks, or URLs... (Enter to save · Esc to hide)"
            )}
            className="flex-1 bg-transparent text-base text-slate-100 placeholder-slate-500 outline-none"
          />
          {isVoiceSupported() && (
            <button
              type="button"
              onClick={() => void toggleVoice()}
              title={recording ? tx("停止语音输入", "Stop voice input") : tx("语音速记", "Voice capture")}
              className={`inline-flex cursor-pointer items-center justify-center rounded-lg border px-2 py-1.5 text-xs transition ${
                recording
                  ? "animate-pulse border-rose-500 bg-rose-500/20 text-rose-300"
                  : "border-slate-700 bg-slate-800/80 text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
              }`}
            >
              {recording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void invokeTauriCommand("trigger_screenshot_ask")}
            title={tx("截屏问 AI (Option+Shift+S)", "Screenshot Q&A (Option+Shift+S)")}
            className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-xs text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="submit"
            disabled={submitting || !text.trim()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CornerDownLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            {tx(
              "⌥Space 速记 · ⌥⇧A 划词问 AI · ⌥⇧S 截屏问 AI",
              "⌥Space Capture · ⌥⇧A Selection Q&A · ⌥⇧S Screenshot Q&A"
            )}
          </span>
          {statusMsg && <span className="truncate text-emerald-300">{statusMsg}</span>}
        </div>
      </form>
    </div>
  );
}
