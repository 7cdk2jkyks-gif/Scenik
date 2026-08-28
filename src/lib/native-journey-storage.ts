import { getPlatform, isNativePlatform } from "./native";

export type NativeJourneySlot = "last-plan" | "saved-routes";

type SecureJourneyPlugin = {
  setActiveOwner(options: { owner: string }): Promise<void>;
  clearActiveOwner(): Promise<void>;
  set(options: { slot: NativeJourneySlot; value: string }): Promise<void>;
  get(options: { slot: NativeJourneySlot }): Promise<{ value: string | null }>;
  remove(options: { slot: NativeJourneySlot }): Promise<void>;
};

type NativeStorageDebugEvent =
  | "native_plugin_resolved"
  | "native_plugin_unavailable"
  | "owner_activation_started"
  | "owner_activation_succeeded"
  | "owner_activation_failed:plugin_unavailable"
  | "owner_activation_failed:native_error"
  | "cache_write_started"
  | "cache_write_succeeded"
  | "cache_write_failed:plugin_unavailable"
  | "cache_write_failed:native_error"
  | "cache_read_started"
  | "cache_read_succeeded"
  | "cache_read_empty"
  | "cache_read_failed:plugin_unavailable"
  | "cache_read_failed:native_error"
  | "envelope_rejected"
  | "canonical_user_baseline_recorded"
  | "canonical_user_same"
  | "canonical_user_different";

/** TEMPORARY FOR NATIVE STORAGE VALIDATION — local Vite/Xcode Debug only. */
export function nativeStorageDebug(event: NativeStorageDebugEvent): void {
  if (import.meta.env.DEV && isNativePlatform()) {
    console.debug(`[TEMP_NATIVE_STORAGE] ${event}`);
  }
}

let testPlugin: SecureJourneyPlugin | null | undefined;
let pluginPromise: Promise<SecureJourneyPlugin | null> | null = null;

async function loadPlugin(): Promise<SecureJourneyPlugin | null> {
  if (testPlugin !== undefined) return testPlugin;
  if (!isNativePlatform() || typeof window === "undefined") return null;
  // Protected persistent offline journeys are iOS-only for the current V1.
  // Android deliberately fails closed until an equivalent Keystore design exists.
  if (getPlatform() !== "ios") return null;
  pluginPromise ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }) => {
      if (!Capacitor.isPluginAvailable("SecureJourneyStorage")) {
        nativeStorageDebug("native_plugin_unavailable");
        return null;
      }
      nativeStorageDebug("native_plugin_resolved");
      return registerPlugin<SecureJourneyPlugin>("SecureJourneyStorage");
    })
    .catch(() => {
      nativeStorageDebug("native_plugin_unavailable");
      return null;
    });
  return pluginPromise;
}

export async function protectedJourneyStorage(): Promise<SecureJourneyPlugin | null> {
  return loadPlugin();
}

/** Test seam only; Production resolves the Capacitor plugin lazily on iOS. */
export function setProtectedJourneyStorageForTests(
  plugin: SecureJourneyPlugin | null | undefined,
): void {
  testPlugin = plugin;
  pluginPromise = null;
}
