import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, getStoredToken } from "@/lib/api";
import type { UiTheme } from "@/lib/types";

const STORAGE_KEY = "hyperman_theme";

export interface ThemeMeta {
  id: UiTheme;
  themeColor: string;
  previewBg: string;
  previewCard: string;
  previewAccent: string;
  previewText: string;
}

export const THEME_OPTIONS: ThemeMeta[] = [
  {
    id: "default",
    themeColor: "#0b0f17",
    previewBg: "#020617",
    previewCard: "#0f172a",
    previewAccent: "#6366f1",
    previewText: "#f1f5f9",
  },
  {
    id: "light",
    themeColor: "#f8fafc",
    previewBg: "#f8fafc",
    previewCard: "#ffffff",
    previewAccent: "#4f46e5",
    previewText: "#0f172a",
  },
  {
    id: "scifi",
    themeColor: "#030916",
    previewBg: "#030916",
    previewCard: "#081529",
    previewAccent: "#06b6d4",
    previewText: "#e0f2fe",
  },
  {
    id: "cozy",
    themeColor: "#fff6f9",
    previewBg: "#fff6f9",
    previewCard: "#ffffff",
    previewAccent: "#ec4899",
    previewText: "#301a26",
  },
];

function readInitialTheme(): UiTheme {
  if (typeof window === "undefined") return "default";
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === "default" || saved === "light" || saved === "scifi" || saved === "cozy") {
    return saved;
  }
  return "default";
}

function applyThemeToDom(theme: UiTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  const info = THEME_OPTIONS.find((x) => x.id === theme) ?? THEME_OPTIONS[0];
  if (meta) {
    meta.setAttribute("content", info.themeColor);
  }
}

export type TransitionTheme = "scifi" | "cozy";

interface ThemeContextValue {
  theme: UiTheme;
  setTheme: (next: UiTheme, syncRemote?: boolean) => void;
  cycleTheme: () => void;
  transitioningTheme: TransitionTheme | null;
  transitionSeq: number;
  dismissTransition: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "default",
  setTheme: () => {},
  cycleTheme: () => {},
  transitioningTheme: null,
  transitionSeq: 0,
  dismissTransition: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<UiTheme>(readInitialTheme);
  const [transitioningTheme, setTransitioningTheme] = useState<TransitionTheme | null>(null);
  const [transitionSeq, setTransitionSeq] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const dismissTransition = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setTransitioningTheme(null);
  }, []);

  const setTheme = useCallback(
    (next: UiTheme, syncRemote = true) => {
      const shouldAnimate =
        syncRemote && next !== theme && (next === "scifi" || next === "cozy");

      setThemeState(next);
      applyThemeToDom(next);

      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }

      if (shouldAnimate) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        setTransitionSeq((n) => n + 1);
        setTransitioningTheme(next);
        timerRef.current = window.setTimeout(() => {
          setTransitioningTheme(null);
          timerRef.current = null;
        }, 1520);
      } else if (syncRemote) {
        dismissTransition();
      }

      if (syncRemote && getStoredToken()) {
        void api.patchUiPreferences({ ui_theme: next }).catch(() => {});
      }
    },
    [theme, dismissTransition]
  );

  const cycleTheme = useCallback(() => {
    const order: UiTheme[] = ["default", "light", "scifi", "cozy"];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next, true);
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider
      value={{ theme, setTheme, cycleTheme, transitioningTheme, transitionSeq, dismissTransition }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
