import { useCallback, useEffect, useState } from "react";

export type ToolboxWidgetId =
  | "weather"
  | "translate"
  | "calculator"
  | "qrcode"
  | "pomodoro"
  | "converter";

export interface ToolboxWidgetState {
  id: ToolboxWidgetId;
  enabled: boolean;
  pinnedToSidebar: boolean;
}

const STORAGE_KEY = "hyperman_toolbox_widgets_v1";
const CITY_STORAGE_KEY = "hyperman_toolbox_weather_city";
const EVENT_WIDGETS = "hyperman:toolbox-widgets-changed";
const EVENT_CITY = "hyperman:toolbox-city-changed";

export const DEFAULT_TOOLBOX_WIDGETS: ToolboxWidgetState[] = [
  { id: "weather", enabled: true, pinnedToSidebar: true },
  { id: "translate", enabled: true, pinnedToSidebar: false },
  { id: "calculator", enabled: true, pinnedToSidebar: false },
  { id: "qrcode", enabled: true, pinnedToSidebar: false },
  { id: "pomodoro", enabled: true, pinnedToSidebar: false },
  { id: "converter", enabled: false, pinnedToSidebar: false },
];

function readWidgetsFromStorage(): ToolboxWidgetState[] {
  if (typeof window === "undefined") return DEFAULT_TOOLBOX_WIDGETS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TOOLBOX_WIDGETS;
    const parsed = JSON.parse(raw) as Partial<ToolboxWidgetState>[];
    if (!Array.isArray(parsed)) return DEFAULT_TOOLBOX_WIDGETS;
    const byId = new Map<string, Partial<ToolboxWidgetState>>();
    for (const item of parsed) {
      if (item && typeof item.id === "string") {
        byId.set(item.id, item);
      }
    }
    return DEFAULT_TOOLBOX_WIDGETS.map((def) => {
      const saved = byId.get(def.id);
      if (!saved) return def;
      const enabled = typeof saved.enabled === "boolean" ? saved.enabled : def.enabled;
      const pinnedToSidebar =
        enabled && typeof saved.pinnedToSidebar === "boolean"
          ? saved.pinnedToSidebar
          : enabled && def.pinnedToSidebar;
      return { id: def.id, enabled, pinnedToSidebar };
    });
  } catch {
    return DEFAULT_TOOLBOX_WIDGETS;
  }
}

function writeWidgetsToStorage(next: ToolboxWidgetState[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(EVENT_WIDGETS));
  } catch {
    // ignore quota errors
  }
}

export function useToolboxWidgets() {
  const [widgets, setWidgets] = useState<ToolboxWidgetState[]>(() => readWidgetsFromStorage());

  useEffect(() => {
    const sync = () => setWidgets(readWidgetsFromStorage());
    window.addEventListener(EVENT_WIDGETS, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT_WIDGETS, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const toggleEnabled = useCallback((id: ToolboxWidgetId) => {
    const current = readWidgetsFromStorage();
    const next = current.map((w) => {
      if (w.id !== id) return w;
      const enabled = !w.enabled;
      return {
        ...w,
        enabled,
        pinnedToSidebar: enabled ? w.pinnedToSidebar : false,
      };
    });
    writeWidgetsToStorage(next);
    setWidgets(next);
  }, []);

  const togglePinned = useCallback((id: ToolboxWidgetId) => {
    const current = readWidgetsFromStorage();
    const next = current.map((w) => {
      if (w.id !== id) return w;
      const pinnedToSidebar = !w.pinnedToSidebar;
      return {
        ...w,
        enabled: pinnedToSidebar ? true : w.enabled,
        pinnedToSidebar,
      };
    });
    writeWidgetsToStorage(next);
    setWidgets(next);
  }, []);

  const resetDefaults = useCallback(() => {
    writeWidgetsToStorage(DEFAULT_TOOLBOX_WIDGETS);
    setWidgets(DEFAULT_TOOLBOX_WIDGETS);
  }, []);

  return { widgets, toggleEnabled, togglePinned, resetDefaults };
}

export function useWeatherCity() {
  const readCity = () => {
    if (typeof window === "undefined") return "上海";
    return window.localStorage.getItem(CITY_STORAGE_KEY)?.trim() || "上海";
  };

  const [city, setCityState] = useState<string>(readCity);

  useEffect(() => {
    const sync = () => setCityState(readCity());
    window.addEventListener(EVENT_CITY, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT_CITY, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setCity = useCallback((nextCity: string) => {
    const cleaned = nextCity.trim() || "上海";
    if (typeof window !== "undefined") {
      window.localStorage.setItem(CITY_STORAGE_KEY, cleaned);
      window.dispatchEvent(new CustomEvent(EVENT_CITY));
    }
    setCityState(cleaned);
  }, []);

  return { city, setCity };
}
