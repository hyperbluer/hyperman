import { Cpu, Heart, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const COZY_PETALS = [
  { left: "8%", delay: "0ms", size: 16 },
  { left: "16%", delay: "120ms", size: 12 },
  { left: "24%", delay: "60ms", size: 18 },
  { left: "33%", delay: "220ms", size: 14 },
  { left: "42%", delay: "90ms", size: 15 },
  { left: "51%", delay: "170ms", size: 19 },
  { left: "60%", delay: "40ms", size: 13 },
  { left: "68%", delay: "240ms", size: 17 },
  { left: "76%", delay: "110ms", size: 15 },
  { left: "84%", delay: "190ms", size: 14 },
  { left: "92%", delay: "75ms", size: 16 },
  { left: "28%", delay: "300ms", size: 13 },
  { left: "64%", delay: "290ms", size: 14 },
  { left: "46%", delay: "260ms", size: 12 },
];

export function ThemeTransitionOverlay() {
  const { transitioningTheme, transitionSeq, dismissTransition } = useTheme();
  const { tx } = useI18n();

  if (!transitioningTheme) return null;

  if (transitioningTheme === "scifi") {
    return (
      <div
        key={`scifi-${transitionSeq}`}
        onClick={dismissTransition}
        role="status"
        aria-live="polite"
        className="hm-anim-overlay-fade fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-[#020712]/95 text-cyan-200 backdrop-blur-md"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, rgba(6, 182, 212, 0.22), transparent 58%), linear-gradient(rgba(34, 211, 238, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(34, 211, 238, 0.08) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 36px 36px, 36px 36px",
        }}
      >
        {/* Horizontal Laser Scanline */}
        <div className="hm-anim-scifi-scanline pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_24px_rgba(34,211,238,0.9)]" />

        {/* Rotating Holographic HUD Core */}
        <div className="relative flex h-36 w-36 items-center justify-center">
          <div className="hm-anim-scifi-spin absolute inset-0 rounded-full border-2 border-dashed border-cyan-400/60 shadow-[0_0_25px_rgba(6,182,212,0.35)]" />
          <div className="hm-anim-scifi-spin-rev absolute inset-3 rounded-full border border-sky-300/50 border-t-cyan-300 border-r-transparent" />
          <div className="absolute inset-7 rounded-full border border-cyan-500/35 bg-cyan-500/10 backdrop-blur-sm" />
          <Cpu className="relative h-10 w-10 text-cyan-300 drop-shadow-[0_0_12px_rgba(34,211,238,0.85)]" />
        </div>

        {/* Telemetry Status */}
        <div className="mt-6 w-72 space-y-2.5 text-center">
          <div className="font-mono text-[11px] tracking-[0.28em] text-cyan-400">
            HYPERMAN // QUANTUM HUD
          </div>
          <div className="text-sm font-semibold tracking-wide text-sky-100">
            {tx("正在载入科幻星际工作台...", "Initializing Cyber Sci-Fi HUD...")}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full border border-cyan-500/40 bg-slate-950/80">
            <div className="hm-anim-scifi-charge h-full rounded-full bg-gradient-to-r from-sky-500 via-cyan-400 to-teal-300 shadow-[0_0_12px_rgba(34,211,238,0.8)]" />
          </div>
          <div className="flex justify-between font-mono text-[10px] text-cyan-400/80">
            <span>MATRIX SYNC</span>
            <span>OPTICAL HUD ONLINE</span>
          </div>
        </div>
      </div>
    );
  }

  // Cute Cozy Sakura Loading Overlay
  return (
    <div
      key={`cozy-${transitionSeq}`}
      onClick={dismissTransition}
      role="status"
      aria-live="polite"
      className="hm-anim-overlay-fade fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center overflow-hidden backdrop-blur-md"
      style={{
        background:
          "radial-gradient(circle at 25% 25%, rgba(252, 231, 243, 0.96), rgba(255, 246, 249, 0.97) 52%, rgba(254, 243, 199, 0.92) 100%)",
      }}
    >
      {/* Floating Sakura Petals */}
      {COZY_PETALS.map((petal, idx) => (
        <svg
          key={idx}
          viewBox="0 0 24 24"
          className="hm-anim-cozy-petal pointer-events-none absolute top-0 text-pink-400/80"
          style={{
            left: petal.left,
            width: petal.size,
            height: petal.size,
            animationDelay: petal.delay,
          }}
        >
          <path
            fill="currentColor"
            d="M12 2C9.2 5.4 6 8.8 6 13a6 6 0 0 0 12 0c0-4.2-3.2-7.6-6-11Zm0 15.5c-1.8 0-3.2-1.4-3.2-3.2 0-1.9 1.3-3.7 3.2-5.9 1.9 2.2 3.2 4 3.2 5.9 0 1.8-1.4 3.2-3.2 3.2Z"
          />
        </svg>
      ))}

      {/* Soft Cute Center Card */}
      <div className="hm-anim-cozy-bloom relative flex flex-col items-center rounded-3xl border border-pink-200 bg-white/90 px-9 py-7 text-center shadow-[0_18px_50px_-14px_rgba(236,72,153,0.28)]">
        <div className="hm-anim-cozy-bounce relative flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-pink-100 via-rose-100 to-amber-100 shadow-inner">
          <Heart className="h-9 w-9 fill-pink-400 text-pink-500" />
          <Sparkles className="absolute -right-1 -top-1 h-5 w-5 text-amber-400" />
        </div>
        <div className="mt-4 text-xs font-medium tracking-widest text-pink-500">
          SAKURA COZY MODE
        </div>
        <div className="mt-1 text-base font-semibold text-[#3b2030]">
          {tx("正在为你铺开可爱温馨主题 🌸", "Preparing Cute Cozy Sakura Mode 🌸")}
        </div>
        <p className="mt-1 text-xs text-[#8a5d74]">
          {tx("奶油樱花粉 · 柔和治愈每一刻", "Soft cherry blossom cream & warm serenity")}
        </p>
        <div className="mt-4 h-1.5 w-48 overflow-hidden rounded-full bg-pink-100">
          <div className="hm-anim-scifi-charge h-full rounded-full bg-gradient-to-r from-pink-400 via-rose-400 to-amber-300" />
        </div>
      </div>
    </div>
  );
}
