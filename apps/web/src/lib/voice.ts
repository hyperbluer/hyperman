import { api } from "@/lib/api";

export interface VoiceRecorderSession {
  mode: "browser" | "recorder";
  stop: () => Promise<{ text: string; engine: string; error?: string }>;
  cancel: () => void;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ 0?: { transcript?: string } }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function getBrowserSpeechCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as new () => BrowserSpeechRecognition) : null;
}

export function isVoiceSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    getBrowserSpeechCtor() ||
      (typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function" &&
        typeof MediaRecorder !== "undefined")
  );
}

/**
 * Start a voice recording session.
 * - If preferServerStt is true (or browser SpeechRecognition is unavailable, e.g. iOS PWA / Tauri),
 *   records audio via MediaRecorder and sends to `/api/v1/speech/transcribe` (Whisper API / local CLI).
 * - Otherwise uses zero-key browser SpeechRecognition with live interim text callback.
 */
export async function startVoiceCapture(options?: {
  lang?: string;
  preferServerStt?: boolean;
  onInterim?: (text: string) => void;
}): Promise<VoiceRecorderSession> {
  const lang = options?.lang || "zh-CN";
  const speechCtor = getBrowserSpeechCtor();
  const canRecord =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  // Check if backend Whisper/local STT is ready when preferServerStt is requested or browser speech missing
  let useServer = Boolean(options?.preferServerStt);
  if (!speechCtor && canRecord) {
    useServer = true;
  } else if (useServer && canRecord) {
    try {
      const cfg = await api.getSpeechConfig();
      if (!cfg.whisper_api_ready && !cfg.local_whisper_available && speechCtor) {
        useServer = false;
      }
    } catch {
      if (speechCtor) useServer = false;
    }
  }

  if (useServer && canRecord) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) chunks.push(evt.data);
    };
    recorder.start(200);

    const cleanupStream = () => {
      for (const t of stream.getTracks()) t.stop();
    };

    return {
      mode: "recorder",
      stop: async () =>
        new Promise((resolve) => {
          recorder.onstop = async () => {
            cleanupStream();
            const ext = mimeType.includes("mp4") ? "m4a" : "webm";
            const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
            if (blob.size < 200) {
              resolve({ text: "", engine: "recorder", error: "录音时间过短" });
              return;
            }
            try {
              const res = await api.transcribeSpeech(blob, `voice.${ext}`, lang.slice(0, 2));
              resolve({
                text: res.text || "",
                engine: res.engine,
                error: res.ok ? undefined : res.error || "转写失败",
              });
            } catch (err) {
              resolve({
                text: "",
                engine: "recorder",
                error: err instanceof Error ? err.message : String(err),
              });
            }
          };
          try {
            recorder.stop();
          } catch {
            cleanupStream();
            resolve({ text: "", engine: "recorder" });
          }
        }),
      cancel: () => {
        try {
          recorder.onstop = null;
          recorder.stop();
        } catch {
          // ignore
        }
        cleanupStream();
      },
    };
  }

  if (!speechCtor) {
    throw new Error("当前环境不支持浏览器语音听写，请检查麦克风权限或配置 Whisper 语音转写。");
  }

  const recog = new speechCtor();
  recog.lang = lang;
  recog.continuous = true;
  recog.interimResults = true;

  let latestTranscript = "";
  let ended = false;
  let lastErr: string | undefined;
  let resolveEnd: (() => void) | null = null;

  recog.onresult = (evt) => {
    const parts: string[] = [];
    for (let i = 0; i < evt.results.length; i++) {
      const seg = evt.results[i]?.[0]?.transcript;
      if (seg) parts.push(seg);
    }
    latestTranscript = parts.join("").trim();
    options?.onInterim?.(latestTranscript);
  };
  recog.onerror = (evt) => {
    if (evt.error && evt.error !== "aborted" && evt.error !== "no-speech") {
      lastErr = evt.error;
    }
  };
  recog.onend = () => {
    ended = true;
    resolveEnd?.();
  };
  recog.start();

  return {
    mode: "browser",
    stop: async () => {
      if (!ended) {
        await new Promise<void>((resolve) => {
          resolveEnd = resolve;
          window.setTimeout(resolve, 600);
          try {
            recog.stop();
          } catch {
            resolve();
          }
        });
      }
      return { text: latestTranscript, engine: "web_speech", error: lastErr };
    },
    cancel: () => {
      try {
        recog.abort();
      } catch {
        // ignore
      }
    },
  };
}
