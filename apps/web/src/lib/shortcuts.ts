import { useEffect } from "react";

interface ShortcutHandlers {
  onCommandPalette: () => void;
  onFocusToday?: () => void;
}

export function useGlobalShortcuts({ onCommandPalette, onFocusToday }: ShortcutHandlers): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onCommandPalette();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        onFocusToday?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCommandPalette, onFocusToday]);
}
