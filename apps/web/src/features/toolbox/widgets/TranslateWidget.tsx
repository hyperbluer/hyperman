import { useState } from "react";
import { ArrowLeftRight, Check, Copy, Languages, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

interface Props {
  compact?: boolean;
}

const LANG_OPTIONS = [
  { id: "auto", zh: "自动检测", en: "Auto" },
  { id: "zh-CN", zh: "简体中文", en: "Chinese (S)" },
  { id: "en", zh: "英语", en: "English" },
  { id: "zh-TW", zh: "繁體中文", en: "Chinese (T)" },
  { id: "ja", zh: "日语", en: "Japanese" },
  { id: "ko", zh: "韩语", en: "Korean" },
  { id: "fr", zh: "法语", en: "French" },
  { id: "de", zh: "德语", en: "German" },
];

export function TranslateWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const [sourceLang, setSourceLang] = useState("auto");
  const [targetLang, setTargetLang] = useState("en");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [engineTag, setEngineTag] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleTranslate = async () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.translateToolboxText({
        text: trimmed,
        source_lang: sourceLang,
        target_lang: targetLang,
      });
      setOutput(res.translated_text);
      setEngineTag(res.engine === "llm" ? `AI · ${res.model || "LLM"}` : tx("免费引擎", "Free API"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSwap = () => {
    if (sourceLang === "auto") {
      setSourceLang(targetLang);
      setTargetLang(targetLang === "zh-CN" ? "en" : "zh-CN");
    } else {
      const prevSrc = sourceLang;
      setSourceLang(targetLang);
      setTargetLang(prevSrc);
    }
    if (output) {
      setInput(output);
      setOutput("");
    }
  };

  const handleCopy = () => {
    if (!output) return;
    void navigator.clipboard.writeText(output);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-1.5">
        <select
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 outline-none"
        >
          {LANG_OPTIONS.map((l) => (
            <option key={l.id} value={l.id}>
              {tx(l.zh, l.en)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleSwap}
          title={tx("互换语言", "Swap languages")}
          className="rounded-md border border-slate-700 bg-slate-900 p-1 text-slate-400 hover:text-slate-100"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
        <select
          value={targetLang}
          onChange={(e) => setTargetLang(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 outline-none"
        >
          {LANG_OPTIONS.filter((l) => l.id !== "auto").map((l) => (
            <option key={l.id} value={l.id}>
              {tx(l.zh, l.en)}
            </option>
          ))}
        </select>
      </div>

      <textarea
        rows={compact ? 2 : 3}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleTranslate();
          }
        }}
        placeholder={tx("输入要翻译的文字（⌘+Enter 翻译）...", "Enter text to translate (⌘+Enter)...")}
        className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-slate-500">
          {engineTag || tx("优先使用默认大模型，未配置时自动降级免费翻译", "Uses default LLM or free fallback")}
        </span>
        <button
          type="button"
          disabled={busy || !input.trim()}
          onClick={() => void handleTranslate()}
          className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Languages className="h-3 w-3" />}
          {busy ? tx("翻译中...", "Translating...") : tx("翻译", "Translate")}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      {output && (
        <div className="relative rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-2.5 text-xs text-slate-100">
          <div className="pr-6 whitespace-pre-wrap break-words leading-relaxed">{output}</div>
          <button
            type="button"
            onClick={handleCopy}
            title={tx("复制译文", "Copy translation")}
            className="absolute right-2 top-2 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      )}
    </div>
  );
}
