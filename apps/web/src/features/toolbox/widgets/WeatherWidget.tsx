import { useCallback, useEffect, useState } from "react";
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  RefreshCw,
  Sun,
  Wind,
} from "lucide-react";
import { useWeatherCity } from "@/features/toolbox/toolboxStore";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ToolboxWeather } from "@/lib/types";

interface Props {
  compact?: boolean;
}

const QUICK_CITIES = ["上海", "北京", "深圳", "杭州", "成都", "Tokyo", "London"];

function WeatherIcon({ icon, className }: { icon: string; className?: string }) {
  switch (icon) {
    case "sun":
      return <Sun className={className || "h-5 w-5 text-amber-400"} />;
    case "partly-cloudy":
      return <CloudSun className={className || "h-5 w-5 text-amber-300"} />;
    case "rain":
      return <CloudRain className={className || "h-5 w-5 text-sky-400"} />;
    case "snow":
      return <CloudSnow className={className || "h-5 w-5 text-cyan-200"} />;
    case "storm":
      return <CloudLightning className={className || "h-5 w-5 text-yellow-400"} />;
    case "fog":
      return <CloudFog className={className || "h-5 w-5 text-slate-400"} />;
    default:
      return <Cloud className={className || "h-5 w-5 text-slate-300"} />;
  }
}

export function WeatherWidget({ compact = false }: Props) {
  const { tx } = useI18n();
  const { city, setCity } = useWeatherCity();
  const [editingCity, setEditingCity] = useState(false);
  const [cityInput, setCityInput] = useState(city);
  const [data, setData] = useState<ToolboxWeather | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCityInput(city);
  }, [city]);

  const fetchWeather = useCallback(
    async (targetCity: string, forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getToolboxWeather(targetCity, forceRefresh);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchWeather(city, false);
  }, [city, fetchWeather]);

  const submitCity = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = cityInput.trim();
    if (!cleaned) return;
    setCity(cleaned);
    setEditingCity(false);
  };

  return (
    <div className={compact ? "space-y-2 text-xs" : "space-y-3 text-xs"}>
      {/* City Bar */}
      <div className="flex items-center justify-between gap-2">
        {editingCity ? (
          <form onSubmit={submitCity} className="flex flex-1 items-center gap-1.5">
            <input
              autoFocus
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              placeholder={tx("输入城市（如 上海 / Tokyo）", "City (e.g. Shanghai / Tokyo)")}
              className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
            >
              {tx("确定", "OK")}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setEditingCity(true)}
            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-slate-200 hover:bg-slate-800/80"
            title={tx("点击切换城市", "Click to change city")}
          >
            <MapPin className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-semibold">{data?.city || city}</span>
            {data?.country && <span className="text-[10px] text-slate-500">{data.country}</span>}
          </button>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchWeather(city, true)}
          title={tx("刷新天气", "Refresh weather")}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Main Weather Reading */}
      {error && !data ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      ) : data ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <WeatherIcon
                icon={data.icon}
                className={compact ? "h-8 w-8 text-amber-400" : "h-10 w-10 text-amber-400"}
              />
              <div>
                <div className={compact ? "text-xl font-bold text-slate-100" : "text-2xl font-bold text-slate-100"}>
                  {Math.round(data.temperature_c)}°C
                </div>
                <div className="text-[11px] text-slate-400">
                  {tx(data.condition_zh, data.condition_en)} · {tx("体感", "Feels")}{" "}
                  {Math.round(data.apparent_temperature_c)}°
                </div>
              </div>
            </div>
            <div className="space-y-0.5 text-right text-[11px] text-slate-400">
              <div className="inline-flex items-center gap-1">
                <Droplets className="h-3 w-3 text-sky-400" />
                {data.humidity_pct}%
              </div>
              <div className="flex items-center justify-end gap-1">
                <Wind className="h-3 w-3 text-slate-400" />
                {data.wind_kmh} km/h
              </div>
            </div>
          </div>

          {/* 3-day Forecast */}
          {data.daily.length > 0 && (
            <div className="grid grid-cols-3 gap-1.5 border-t border-slate-800/80 pt-2">
              {data.daily.slice(0, 3).map((d, idx) => (
                <div
                  key={d.date}
                  className="flex flex-col items-center gap-0.5 rounded-lg bg-slate-950/60 px-1.5 py-1.5 text-[10px]"
                >
                  <span className="text-slate-400">
                    {idx === 0 ? tx("今天", "Today") : d.date.slice(5)}
                  </span>
                  <WeatherIcon icon={d.icon} className="h-3.5 w-3.5 text-amber-300" />
                  <span className="font-mono text-slate-200">
                    {Math.round(d.temp_min)}°/{Math.round(d.temp_max)}°
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="py-4 text-center text-[11px] text-slate-500">
          {tx("正在加载实时天气...", "Loading weather...")}
        </div>
      )}

      {/* Quick City Presets (full page mode) */}
      {!compact && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {QUICK_CITIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCity(c)}
              className={`rounded-md px-2 py-0.5 text-[10px] transition ${
                city.toLowerCase() === c.toLowerCase()
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-800/80 text-slate-400 hover:text-slate-200"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
