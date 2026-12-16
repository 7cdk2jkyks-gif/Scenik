// Initialize the official Capacitor runtime before any native-only guard runs.
// Its platform detection reads the native bridge, not URL/user-agent hints.
import { Capacitor } from "@capacitor/core";

export function isNativePlatform(): boolean {
  return getPlatform() !== "web";
}

export function getPlatform(): "ios" | "android" | "web" {
  if (typeof window === "undefined") return "web";
  const platform = Capacitor.getPlatform();
  return platform === "ios" || platform === "android" ? platform : "web";
}

export function isIOS(): boolean {
  return getPlatform() === "ios";
}

export function isAndroid(): boolean {
  return getPlatform() === "android";
}

/**
 * Public web origin for the app. When running inside the native shell the
 * document origin can be `capacitor://localhost` (locally bundled assets),
 * which is not a valid URL for OAuth redirects, checkout return URLs, or
 * shareable links. Fall back to the canonical public site in that case.
 */
export const PUBLIC_WEB_ORIGIN = "https://goscenik.com";

export function getPublicOrigin(): string {
  if (typeof window === "undefined") return PUBLIC_WEB_ORIGIN;
  const origin = window.location.origin;
  if (!origin || !/^https?:/i.test(origin) || /localhost|127\.0\.0\.1/.test(origin)) {
    // Dev server on http://localhost is fine for local web work, but a native
    // shell serving local assets must use the public origin.
    if (isNativePlatform()) return PUBLIC_WEB_ORIGIN;
  }
  if (!/^https?:/i.test(origin)) return PUBLIC_WEB_ORIGIN;
  return origin;
}
