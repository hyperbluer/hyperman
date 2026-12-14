import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { isTauriRuntime, openExternalUrl } from "./lib/api";
import { I18nProvider } from "./lib/i18n";
import { ThemeProvider } from "./lib/theme";
import "./index.css";

// Global Tauri WKWebView safety net: intercept external <a href> clicks so they always open in system browser.
if (typeof document !== "undefined" && isTauriRuntime()) {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = (anchor.getAttribute("href") || "").trim();
    if (!rawHref) return;
    const isExternalScheme =
      rawHref.startsWith("https://") ||
      rawHref.startsWith("http://") ||
      rawHref.startsWith("mailto:");
    if (!isExternalScheme) return;
    if (
      anchor.target === "_blank" ||
      rawHref.startsWith("mailto:") ||
      !rawHref.startsWith(window.location.origin)
    ) {
      event.preventDefault();
      void openExternalUrl(rawHref);
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <App />
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  </StrictMode>
);
