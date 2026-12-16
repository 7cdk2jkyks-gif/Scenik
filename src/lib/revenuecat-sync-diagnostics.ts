import { getPlatform, isNativePlatform } from "./native";

type SkipReason =
  "not_native" | "missing_user" | "anonymous_user" | "invalid_user_id" | "disposed" | "superseded";
export function reportRevenueCatSync(
  source:
    | "bootstrap"
    | "auth_event"
    | "initial_user"
    | "authenticated_layout"
    | "synchronize"
    | "identity_queue",
  authenticatedUserPresent: boolean,
  skipReason?: SkipReason,
  authenticatedUserKnown = true,
): void {
  try {
    // The emitted chunk's content-hashed filename identifies the loaded build.
    // Never log its full URL, query string, credentials or document location.
    const filename = new URL(import.meta.url).pathname.split("/").pop() ?? "";
    const buildId = /^[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]+\.js$/.test(filename)
      ? filename
      : "local-unbundled";
    const detectedPlatform = getPlatform();
    console.info("[revenuecat-sync]", {
      buildId,
      source,
      native: isNativePlatform() === true,
      platform: ["ios", "android", "web"].includes(detectedPlatform) ? detectedPlatform : "unknown",
      authenticatedUserPresent,
      authenticatedUserKnown,
      event: skipReason ? "skip" : "entry",
      skipReason: skipReason ?? null,
    });
  } catch {
    /* Diagnostics cannot affect synchronization. */
  }
}
