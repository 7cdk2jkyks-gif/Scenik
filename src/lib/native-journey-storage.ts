import { getPlatform, isNativePlatform } from "./native";

export type NativeJourneySlot = "last-plan" | "saved-routes";

export type SecureJourneyPlugin = {
  setActiveOwner(options: { owner: string }): Promise<void>;
  clearActiveOwner(): Promise<void>;
  set(options: { slot: NativeJourneySlot; value: string }): Promise<void>;
  get(options: { slot: NativeJourneySlot }): Promise<{ value: string | null }>;
  remove(options: { slot: NativeJourneySlot }): Promise<void>;
};

type NativeStorageDebugEvent =
  | "native_plugin_resolved"
  | "native_plugin_unavailable"
  | "plan_cta_path_entered"
  | "authenticated_guard_started"
  | "session_missing"
  | "session_present"
  | "authenticated_guard_completed"
  | "owner_activation_started"
  | "owner_activation_succeeded"
  | "owner_activation_timed_out"
  | "owner_activation_failed"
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

export type NativeOwnerActivationResult = "activated" | "timed_out" | "failed";

// Native filesystem/keychain setup is local and should complete quickly. Route
// entry must not wait indefinitely if the Capacitor bridge loses a callback.
export const NATIVE_OWNER_ACTIVATION_TIMEOUT_MS = 1_500;
let testOwnerActivationTimeoutSignal: Promise<void> | undefined;

export async function activateNativeJourneyOwner(
  plugin: SecureJourneyPlugin,
  owner: string,
  options?: { timeoutMs?: number; timeoutSignal?: Promise<void> },
): Promise<NativeOwnerActivationResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutSignal =
    options?.timeoutSignal ??
    testOwnerActivationTimeoutSignal ??
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, options?.timeoutMs ?? NATIVE_OWNER_ACTIVATION_TIMEOUT_MS);
    });
  const activation = plugin
    .setActiveOwner({ owner })
    .then<NativeOwnerActivationResult>(() => "activated")
    .catch<NativeOwnerActivationResult>(() => "failed");

  const result = await Promise.race([
    activation,
    timeoutSignal.then<NativeOwnerActivationResult>(() => "timed_out"),
  ]);
  if (timer) clearTimeout(timer);
  if (result !== "activated") {
    // JS remains inactive immediately; native cleanup is deliberately detached
    // so a broken bridge cannot become another navigation blocker.
    void plugin.clearActiveOwner().catch(() => undefined);
  }
  return result;
}

/** TEMPORARY FOR NATIVE STORAGE VALIDATION — local Vite/Xcode Debug only. */
export function nativeStorageDebug(event: NativeStorageDebugEvent): void {
  if (import.meta.env.DEV && isNativePlatform()) {
    console.debug(`[TEMP_NATIVE_STORAGE] ${event}`);
  }
}

let testPlugin: SecureJourneyPlugin | null | undefined;
let testRawPlugin: SecureJourneyPlugin | null | undefined;
type LoadedSecureJourneyPlugin = { plugin: SecureJourneyPlugin };
let pluginPromise: Promise<LoadedSecureJourneyPlugin | null> | null = null;

export function wrapSecureJourneyPlugin(proxy: SecureJourneyPlugin): SecureJourneyPlugin {
  return {
    setActiveOwner: (options) => proxy.setActiveOwner(options),
    clearActiveOwner: () => proxy.clearActiveOwner(),
    set: (options) => proxy.set(options),
    get: (options) => proxy.get(options),
    remove: (options) => proxy.remove(options),
  };
}

async function loadPlugin(): Promise<SecureJourneyPlugin | null> {
  if (testPlugin !== undefined) return testPlugin;
  if (testRawPlugin !== undefined) {
    pluginPromise ??= Promise.resolve(
      testRawPlugin === null ? null : { plugin: wrapSecureJourneyPlugin(testRawPlugin) },
    );
    return (await pluginPromise)?.plugin ?? null;
  }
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
      const proxy = registerPlugin<SecureJourneyPlugin>("SecureJourneyStorage");
      return { plugin: wrapSecureJourneyPlugin(proxy) };
    })
    .catch(() => {
      nativeStorageDebug("native_plugin_unavailable");
      return null;
    });
  return (await pluginPromise)?.plugin ?? null;
}

export async function protectedJourneyStorage(): Promise<SecureJourneyPlugin | null> {
  return loadPlugin();
}

/** Test seam only; Production resolves the Capacitor plugin lazily on iOS. */
export function setProtectedJourneyStorageForTests(
  plugin: SecureJourneyPlugin | null | undefined,
): void {
  testPlugin = plugin;
  testRawPlugin = undefined;
  pluginPromise = null;
}

/** Test seam for exercising the real raw-proxy wrapping and cached lookup path. */
export function setRawProtectedJourneyStorageForTests(
  plugin: SecureJourneyPlugin | null | undefined,
): void {
  testPlugin = undefined;
  testRawPlugin = plugin;
  pluginPromise = null;
}

/** Test seam only; avoids wall-clock waits for a deliberately stalled bridge. */
export function setNativeOwnerActivationTimeoutSignalForTests(
  signal: Promise<void> | undefined,
): void {
  testOwnerActivationTimeoutSignal = signal;
}
