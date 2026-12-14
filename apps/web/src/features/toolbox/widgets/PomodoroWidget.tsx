import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface Props {
  compact?: boolean;
}

const PRESETS = [5, 15, 25, 45];

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.65);
  } catch {
    // ignore audio block
  }
}

export function PomodoroWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const [minutes, setMinutes] = useState(25);
  const [remainingSec, setRemainingSec] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!running) {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = null;
      return;
    }
    timerRef.current = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          setRunning(false);
          setFinished(true);
          playBeep();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [running]);

  const selectPreset = (m: number) => {
    setRunning(false);
    setFinished(false);
    setMinutes(m);
    setRemainingSec(m * 60);
  };

  const totalSec = minutes * 60;
  const pct = totalSec > 0 ? Math.max(0, Math.min(100, ((totalSec - remainingSec) / totalSec) * 100)) : 0;
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const ss = String(remainingSec % 60).padStart(2, "0");

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-1">
        {PRESETS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => selectPreset(m)}
            className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
              minutes === m
                ? "bg-indigo-600 text-white"
                : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            {m}m
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-3 text-center">
        <div
          className={`font-mono font-bold tracking-wider ${
            compact ? "text-2xl" : "text-3xl"
          } ${finished ? "text-emerald-400" : "text-slate-100"}`}
        >
          {mm}:{ss}
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${
              finished ? "bg-emerald-500" : "bg-indigo-500"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {finished && (
          <div className="mt-1.5 text-[11px] font-medium text-emerald-300">
            {tx("专注计时完成，休息一下吧！", "Focus session complete!")}
          </div>
        )}
      </div>

      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (remainingSec === 0) {
              setRemainingSec(minutes * 60);
              setFinished(false);
            }
            setRunning((v) => !v);
          }}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {running ? tx("暂停", "Pause") : tx("开始专注", "Start")}
        </button>
        <button
          type="button"
          onClick={() => selectPreset(minutes)}
          title={tx("重置", "Reset")}
          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-300 hover:bg-slate-800"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
