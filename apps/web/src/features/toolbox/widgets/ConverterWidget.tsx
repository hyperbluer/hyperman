import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface Props {
  compact?: boolean;
}

type ConverterTab = "timestamp" | "base64" | "url";

export function ConverterWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<ConverterTab>("timestamp");
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [textInput, setTextInput] = useState("");
  const [textOutput, setTextOutput] = useState("");
  const [copied, setCopied] = useState(false);

  const parsedTs = (() => {
    const num = Number(tsInput.trim());
    if (!Number.isFinite(num) || tsInput.trim() === "") return null;
    const ms = Math.abs(num) > 1e11 ? num : num * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  })();

  const runEncode = () => {
    try {
      if (tab === "base64") {
        const bytes = new TextEncoder().encode(textInput);
        let bin = "";
        for (const b of bytes) bin += String.fromCharCode(b);
        setTextOutput(btoa(bin));
      } else {
        setTextOutput(encodeURIComponent(textInput));
      }
    } catch {
      setTextOutput(tx("编码失败", "Encode error"));
    }
  };

  const runDecode = () => {
    try {
      if (tab === "base64") {
        const bin = atob(textInput.trim());
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        setTextOutput(new TextDecoder().decode(bytes));
      } else {
        setTextOutput(decodeURIComponent(textInput));
      }
    } catch {
      setTextOutput(tx("解码失败，请检查输入格式", "Invalid encoded input"));
    }
  };

  const copyOut = (val: string) => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-1 rounded-lg bg-slate-950/70 p-0.5 text-[11px]">
        {(
          [
            ["timestamp", tx("时间戳", "Timestamp")],
            ["base64", "Base64"],
            ["url", "URL"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setTextOutput("");
            }}
            className={`flex-1 rounded-md py-1 font-medium transition ${
              tab === id ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "timestamp" ? (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <input
              value={tsInput}
              onChange={(e) => setTsInput(e.target.value)}
              placeholder={tx("输入秒/毫秒时间戳", "Unix seconds or ms")}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none"
            />
            <button
              type="button"
              onClick={() => setTsInput(String(Math.floor(Date.now() / 1000)))}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800"
            >
              {tx("现在", "Now")}
            </button>
          </div>
          {parsedTs ? (
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 font-mono text-[11px] text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{parsedTs.toLocaleString()}</span>
                <button
                  type="button"
                  onClick={() => copyOut(parsedTs.toLocaleString())}
                  className="text-slate-400 hover:text-slate-100"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                </button>
              </div>
              <div className="truncate text-[10px] text-slate-500">{parsedTs.toISOString()}</div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              {tx("请输入合法数字时间戳", "Enter a valid numeric timestamp")}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            rows={compact ? 2 : 3}
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={
              tab === "base64"
                ? tx("输入明文或 Base64 字符串...", "Enter plain text or Base64...")
                : tx("输入原文本或 URL 编码文本...", "Enter raw or URL-encoded text...")
            }
            className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-100 outline-none"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={runEncode}
              className="flex-1 rounded-md bg-indigo-600 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
            >
              {tx("编码", "Encode")}
            </button>
            <button
              type="button"
              onClick={runDecode}
              className="flex-1 rounded-md border border-slate-700 bg-slate-900 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
            >
              {tx("解码", "Decode")}
            </button>
          </div>
          {textOutput && (
            <div className="relative rounded-lg border border-slate-800 bg-slate-950/70 p-2 font-mono text-[11px] text-indigo-200">
              <div className="break-all pr-6">{textOutput}</div>
              <button
                type="button"
                onClick={() => copyOut(textOutput)}
                className="absolute right-1.5 top-1.5 rounded p-1 text-slate-400 hover:text-slate-100"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
