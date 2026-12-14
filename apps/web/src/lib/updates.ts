import type { UiLocale, UpdateCheckResponse } from "@/lib/types";

const DISMISSED_VERSION_KEY = "hyperman_dismissed_update_version";
const NOTIFIED_VERSION_KEY = "hyperman_notified_update_version";

export function pickLocalizedText(
  value: Partial<Record<UiLocale, string>> | string | undefined,
  locale: UiLocale
): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value[locale] ?? value["zh-CN"] ?? value["en-US"] ?? Object.values(value)[0] ?? "";
}

export function getDismissedUpdateVersion(): string | null {
  try {
    return typeof window !== "undefined"
      ? window.localStorage.getItem(DISMISSED_VERSION_KEY)
      : null;
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

export function hasNotifiedUpdateVersion(version: string): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(NOTIFIED_VERSION_KEY) === version
    );
  } catch {
    return false;
  }
}

export function markNotifiedUpdateVersion(version: string): void {
  try {
    window.localStorage.setItem(NOTIFIED_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

export function getPrimaryDownloadForPlatform(updateInfo: UpdateCheckResponse): {
  url: string;
  label?: string;
  isDirectPackage: boolean;
} {
  const key = updateInfo.platform_key as "macos_arm64" | "macos_x64" | "windows_x64";
  const matched = updateInfo.downloads?.[key];
  if (matched?.available && matched.url) {
    return { url: matched.url, label: matched.label, isDirectPackage: true };
  }
  return {
    url: updateInfo.download_url || updateInfo.website_url || "https://hyperman.space",
    isDirectPackage: false,
  };
}
