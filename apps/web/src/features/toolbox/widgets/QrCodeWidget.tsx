import { useState } from "react";
import { Check, Copy, Download, QrCode } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

interface Props {
  compact?: boolean;
}

export function QrCodeWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const [text, setText] = useState("https://github.com");
  const [svgUri, setSvgUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = text.trim();
    if (!cleaned) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.generateToolboxQrCode({ text: cleaned, scale: 6 });
      setSvgUri(res.svg_data_uri);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSvg = () => {
    if (!svgUri) return;
    const a = document.createElement("a");
    a.href = svgUri;
    a.download = "hyperman-qrcode.svg";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCopyDataUri = () => {
    if (!svgUri) return;
    void navigator.clipboard.writeText(svgUri);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="space-y-2.5 text-xs">
      <form onSubmit={(e) => void handleGenerate(e)} className="space-y-2">
        <textarea
          rows={compact ? 2 : 3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={tx("输入任意网址、文本或 Wi-Fi 信息...", "Enter URL, text, or Wi-Fi info...")}
          className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-slate-500">
            {tx("本地离线生成，零第三方泄露", "Offline local SVG generation")}
          </span>
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <QrCode className="h-3 w-3" />
            {busy ? tx("生成中...", "Generating...") : tx("生成二维码", "Generate QR")}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      {svgUri && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <img
            src={svgUri}
            alt="Generated QR Code"
            className={`${compact ? "h-36 w-36" : "h-44 w-44"} rounded-lg bg-white p-2 shadow-sm`}
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-indigo-500/50"
            >
              <Download className="h-3 w-3" />
              {tx("下载 SVG", "Download SVG")}
            </button>
            <button
              type="button"
              onClick={handleCopyDataUri}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-indigo-500/50"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {copied ? tx("已复制", "Copied") : tx("复制 DataURI", "Copy URI")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
