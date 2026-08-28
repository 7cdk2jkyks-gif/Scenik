// Client-side cache for route data so navigation continues offline.
// We only cache app-generated route metadata, polylines, and turn-by-turn
// instructions — never Google Maps tiles or imagery (per Maps Platform ToS).

import { isNativePlatform } from "./native";
import {
  activateNativeJourneyOwner,
  nativeStorageDebug,
  protectedJourneyStorage,
  type NativeOwnerActivationResult,
  type NativeJourneySlot,
} from "./native-journey-storage";
import { z } from "zod";

const LAST_PLAN_KEY = "scenik:offline:last-plan:v1";
const SAVED_ROUTES_KEY = "scenik:offline:saved-routes:v1";
const CACHE_OWNER_KEY = "scenik:offline:owner:v1";
let verifiedOwnerId: string | null = null;
let debugCanonicalOwnerBaseline: string | null = null;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROTECTED_PAYLOAD_VERSION = 1 as const;

const boundedString = (maximum: number) => z.string().max(maximum);
const boundedNumber = (minimum: number, maximum: number) =>
  z.number().finite().min(minimum).max(maximum);
const coordinate = z.object({
  address: boundedString(2_000),
  lat: boundedNumber(-90, 90),
  lng: boundedNumber(-180, 180),
});
const step = z
  .object({
    instruction: boundedString(2_000),
    distance: boundedString(100),
    duration: boundedString(100),
    distanceMeters: boundedNumber(0, 10_000_000),
    durationSeconds: boundedNumber(0, 604_800),
    maneuver: boundedString(100).optional(),
    startLat: boundedNumber(-90, 90).optional(),
    startLng: boundedNumber(-180, 180).optional(),
    endLat: boundedNumber(-90, 90).optional(),
    endLng: boundedNumber(-180, 180).optional(),
  })
  .strip();
const directions = z
  .object({
    encodedPolyline: boundedString(1_500_000),
    distance: boundedString(100),
    duration: boundedString(100),
    distanceMeters: boundedNumber(0, 10_000_000),
    durationSeconds: boundedNumber(1, 604_800),
    steps: z.array(step).max(5_000),
  })
  .strip();
const waypoint = z
  .object({
    name: boundedString(500),
    lat: boundedNumber(-90, 90),
    lng: boundedNumber(-180, 180),
    description: boundedString(2_000),
  })
  .strip();
const timelineEvent = z
  .object({
    atSeconds: boundedNumber(0, 604_800),
    name: boundedString(500),
    hasVerifiedDisplayName: z.boolean().optional(),
    category: boundedString(200),
    evidenceCategory: boundedString(200).optional(),
    description: boundedString(2_000),
    distanceToRouteMeters: boundedNumber(0, 100_000).optional(),
    rating: boundedNumber(0, 5).optional(),
    userRatingCount: boundedNumber(0, 100_000_000).int().optional(),
  })
  .strip();
const narrationEvent = timelineEvent
  .extend({
    triggerAtSeconds: boundedNumber(0, 604_800),
    staleAfterSeconds: boundedNumber(0, 604_800),
    text: boundedString(2_000),
    priority: boundedNumber(0, 100).int(),
    hasBeenSpoken: z.boolean(),
  })
  .strip();
const lastPlanData = z
  .object({
    title: boundedString(500),
    narrative: boundedString(5_000),
    scenic_score: boundedNumber(0, 100).int(),
    highlights: z.array(boundedString(1_000)).max(70).default([]),
    journeyTimeline: z.array(timelineEvent).max(70).default([]),
    narrationEvents: z.array(narrationEvent).max(70).default([]),
    waypoints: z.array(waypoint).max(25).default([]),
    start: coordinate,
    end: coordinate,
    mood: boundedString(500),
    theme: boundedString(500),
    extra_minutes: boundedNumber(0, 1_440).int(),
    fastestRouteDurationSeconds: boundedNumber(1, 604_800).optional(),
    selectedRouteDurationSeconds: boundedNumber(1, 604_800).optional(),
    measuredExtraTimeSeconds: boundedNumber(0, 604_800).default(0),
    requestedExtraTimeBudgetSeconds: boundedNumber(0, 604_800).default(0),
    selectedWinner: z.enum(["fastest", "scenik", "google"]).default("fastest"),
    selectedWaypointReason: boundedString(2_000).nullable().default(null),
    timeBudgetApplied: z.boolean().default(false),
    fullAllowanceSearchCompleted: z.boolean().default(false),
    timeTargetOutcome: boundedString(100).default("BASELINE_FALLBACK"),
    alternativesUnavailableReason: boundedString(200).nullable().default(null),
    directions,
  })
  .strip();
const savedRoute = z
  .object({
    id: boundedString(200),
    is_public: z.boolean(),
    mood: boundedString(500),
    theme: boundedString(500),
    extra_minutes: boundedNumber(0, 1_440).int(),
    title: boundedString(500),
    start_address: boundedString(2_000),
    end_address: boundedString(2_000),
    scenic_score: boundedNumber(0, 100).int(),
    narrative: boundedString(5_000),
  })
  .strip();
const savedRoutesData = z.array(savedRoute).max(500);
const lastPlanEnvelope = z
  .object({
    version: z.literal(PROTECTED_PAYLOAD_VERSION),
    data: lastPlanData,
    savedAt: z.number().finite().nonnegative(),
  })
  .strict();
const savedRoutesEnvelope = z
  .object({
    version: z.literal(PROTECTED_PAYLOAD_VERSION),
    data: savedRoutesData,
    savedAt: z.number().finite().nonnegative(),
  })
  .strict();

function scopedKey(key: string): string | null {
  return verifiedOwnerId ? `${key}:${verifiedOwnerId}` : null;
}

export type SensitiveCacheOwnerResult = NativeOwnerActivationResult | "inactive";

export function isVerifiedSensitiveCacheOwner(userId: string | null): boolean {
  const candidate = typeof userId === "string" ? userId.trim().toLowerCase() : "";
  return UUID_PATTERN.test(candidate) && verifiedOwnerId === candidate;
}

/** Called only with the user id from a verified Supabase session. */
export async function setVerifiedSensitiveCacheOwner(
  userId: string | null,
): Promise<SensitiveCacheOwnerResult> {
  const candidate = typeof userId === "string" ? userId.trim().toLowerCase() : "";
  const next = UUID_PATTERN.test(candidate) ? candidate : null;
  const previous = verifiedOwnerId;

  if (isNativePlatform()) {
    if (import.meta.env.DEV && next) {
      if (!debugCanonicalOwnerBaseline) {
        debugCanonicalOwnerBaseline = next;
        nativeStorageDebug("canonical_user_baseline_recorded");
      } else {
        nativeStorageDebug(
          debugCanonicalOwnerBaseline === next ? "canonical_user_same" : "canonical_user_different",
        );
      }
    }
    const plugin = await protectedJourneyStorage();
    verifiedOwnerId = null;
    if (next && plugin) {
      nativeStorageDebug("owner_activation_started");
      const activation = await activateNativeJourneyOwner(plugin, next);
      if (activation === "activated") {
        verifiedOwnerId = next;
        nativeStorageDebug("owner_activation_succeeded");
        await migrateLegacyNativeCache(next).catch(() => clearLegacyPlaintext());
        return "activated";
      }
      nativeStorageDebug(
        activation === "timed_out" ? "owner_activation_timed_out" : "owner_activation_failed",
      );
      clearLegacyPlaintext();
      return activation;
    } else if (next) {
      nativeStorageDebug("owner_activation_failed:plugin_unavailable");
      nativeStorageDebug("owner_activation_failed");
      clearLegacyPlaintext();
      return "failed";
    }
    if (previous && plugin) void plugin.clearActiveOwner().catch(() => undefined);
    clearLegacyPlaintext();
    return "inactive";
  }

  const s = safeWebStorage();
  if (!s) {
    verifiedOwnerId = next;
    return next ? "activated" : "inactive";
  }
  try {
    const storedOwner = s.getItem(CACHE_OWNER_KEY);
    if (!next || (storedOwner && storedOwner !== next)) await clearSensitiveRouteCache();
    verifiedOwnerId = next;
    if (next) s.setItem(CACHE_OWNER_KEY, next);
    else s.removeItem(CACHE_OWNER_KEY);
    return next ? "activated" : "inactive";
  } catch {
    verifiedOwnerId = null;
    return "failed";
  }
}

function safeWebStorage(): Storage | null {
  if (typeof window === "undefined" || isNativePlatform()) return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export interface CachedPlan<TResult> {
  result: TResult;
  savedAt: number;
}

type ProtectedEnvelope = z.infer<typeof lastPlanEnvelope> | z.infer<typeof savedRoutesEnvelope>;

function sanitizeSlotData(slot: NativeJourneySlot, value: unknown): unknown | null {
  const parsed = (slot === "last-plan" ? lastPlanData : savedRoutesData).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function protectedEnvelope(
  slot: NativeJourneySlot,
  value: unknown,
  savedAt = Date.now(),
): ProtectedEnvelope | null {
  const data = sanitizeSlotData(slot, value);
  if (data === null) return null;
  return { version: PROTECTED_PAYLOAD_VERSION, data, savedAt } as ProtectedEnvelope;
}

function parseProtectedEnvelope(
  slot: NativeJourneySlot,
  serialized: string,
): ProtectedEnvelope | null {
  let candidate: unknown;
  try {
    candidate = JSON.parse(serialized);
  } catch {
    return null;
  }
  const parsed = (slot === "last-plan" ? lastPlanEnvelope : savedRoutesEnvelope).safeParse(
    candidate,
  );
  return parsed.success ? parsed.data : null;
}

function parseLegacyWebEnvelope(
  slot: NativeJourneySlot,
  serialized: string,
): ProtectedEnvelope | null {
  let candidate: unknown;
  try {
    candidate = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  const dataKey = slot === "last-plan" ? "result" : "list";
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== dataKey || keys[1] !== "savedAt") return null;
  if (typeof record.savedAt !== "number" || !Number.isFinite(record.savedAt) || record.savedAt < 0)
    return null;
  return protectedEnvelope(slot, record[dataKey], record.savedAt);
}

function cachedValue<T>(slot: NativeJourneySlot, envelope: ProtectedEnvelope): T {
  if (slot === "last-plan") return { result: envelope.data, savedAt: envelope.savedAt } as T;
  return { list: envelope.data, savedAt: envelope.savedAt } as T;
}

async function write(slot: NativeJourneySlot, keyBase: string, value: unknown): Promise<void> {
  if (!verifiedOwnerId) return;
  const native = isNativePlatform();
  const valueToStore = protectedEnvelope(slot, value);
  if (!valueToStore) {
    if (native) nativeStorageDebug("envelope_rejected");
    return;
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(valueToStore);
  } catch {
    return;
  }
  if (native) {
    nativeStorageDebug("cache_write_started");
    const plugin = await protectedJourneyStorage();
    if (!plugin) {
      nativeStorageDebug("cache_write_failed:plugin_unavailable");
      return;
    }
    try {
      await plugin.set({ slot, value: serialized });
      nativeStorageDebug("cache_write_succeeded");
    } catch {
      nativeStorageDebug("cache_write_failed:native_error");
      // Fail closed: native sensitive data never falls back to plaintext.
    }
    return;
  }
  const s = safeWebStorage();
  const webKey = scopedKey(keyBase);
  if (!s || !webKey) return;
  try {
    s.setItem(webKey, serialized);
  } catch {
    /* quota or serialization failure — silent, cache is best-effort */
  }
}

async function read<T>(slot: NativeJourneySlot, keyBase: string): Promise<T | null> {
  if (!verifiedOwnerId) return null;
  if (isNativePlatform()) {
    nativeStorageDebug("cache_read_started");
    const plugin = await protectedJourneyStorage();
    if (!plugin) {
      nativeStorageDebug("cache_read_failed:plugin_unavailable");
      return null;
    }
    try {
      const { value } = await plugin.get({ slot });
      if (!value) {
        nativeStorageDebug("cache_read_empty");
        return null;
      }
      const envelope = parseProtectedEnvelope(slot, value);
      if (!envelope) {
        nativeStorageDebug("envelope_rejected");
        throw new Error("INVALID_PROTECTED_PAYLOAD");
      }
      nativeStorageDebug("cache_read_succeeded");
      return cachedValue<T>(slot, envelope);
    } catch {
      nativeStorageDebug("cache_read_failed:native_error");
      try {
        await plugin.remove({ slot });
      } catch {
        /* fail closed */
      }
      return null;
    }
  }
  const s = safeWebStorage();
  const key = scopedKey(keyBase);
  if (!s || !key || s.getItem(CACHE_OWNER_KEY) !== verifiedOwnerId) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    let envelope = parseProtectedEnvelope(slot, raw);
    if (!envelope) {
      const migrated = parseLegacyWebEnvelope(slot, raw);
      if (!migrated) {
        s.removeItem(key);
        return null;
      }
      s.setItem(key, JSON.stringify(migrated));
      const verified = s.getItem(key);
      envelope = verified ? parseProtectedEnvelope(slot, verified) : null;
      if (!envelope) {
        s.removeItem(key);
        return null;
      }
    }
    return cachedValue<T>(slot, envelope);
  } catch {
    try {
      s.removeItem(key);
    } catch {
      /* unavailable storage */
    }
    return null;
  }
}

export function saveLastPlan<T>(result: T): Promise<void> {
  return write("last-plan", LAST_PLAN_KEY, result);
}

export function loadLastPlan<T>(): Promise<CachedPlan<T> | null> {
  return read<CachedPlan<T>>("last-plan", LAST_PLAN_KEY);
}

export async function clearLastPlan(): Promise<void> {
  if (!verifiedOwnerId) return;
  if (isNativePlatform()) {
    const plugin = await protectedJourneyStorage();
    if (!plugin) return;
    try {
      await plugin.remove({ slot: "last-plan" });
    } catch {
      /* fail closed */
    }
    return;
  }
  const s = safeWebStorage();
  const key = scopedKey(LAST_PLAN_KEY);
  if (!s || !key) return;
  try {
    s.removeItem(key);
  } catch {
    /* noop */
  }
}

export function saveSavedRoutes<T>(list: T): Promise<void> {
  const safeList = Array.isArray(list)
    ? list.map((route) => {
        if (!route || typeof route !== "object") return null;
        const source = route as Record<string, unknown>;
        return {
          id: source.id,
          is_public: source.is_public,
          mood: source.mood,
          theme: source.theme,
          extra_minutes: source.extra_minutes,
          title: source.title,
          start_address: source.start_address,
          end_address: source.end_address,
          scenic_score: source.scenic_score,
          narrative: source.narrative,
        };
      })
    : null;
  if (safeList === null) return Promise.resolve();
  return write("saved-routes", SAVED_ROUTES_KEY, safeList);
}

export async function loadSavedRoutes<T>(): Promise<T | null> {
  return (await read<{ list: T }>("saved-routes", SAVED_ROUTES_KEY))?.list ?? null;
}

async function clearProtectedOwner(): Promise<void> {
  const plugin = await protectedJourneyStorage();
  if (!plugin) return;
  try {
    await plugin.clearActiveOwner();
  } catch {
    /* bounded, payload-free failure */
  }
}

function clearLegacyPlaintext(): void {
  if (typeof window === "undefined") return;
  const storages: Storage[] = [];
  try {
    storages.push(window.sessionStorage);
  } catch {
    /* unavailable storage */
  }
  try {
    storages.push(window.localStorage);
  } catch {
    /* unavailable storage */
  }
  for (const storage of storages) {
    try {
      storage.removeItem(LAST_PLAN_KEY);
      storage.removeItem(SAVED_ROUTES_KEY);
      storage.removeItem(CACHE_OWNER_KEY);
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key?.startsWith(`${LAST_PLAN_KEY}:`) || key?.startsWith(`${SAVED_ROUTES_KEY}:`))
          storage.removeItem(key);
      }
    } catch {
      /* unavailable storage */
    }
  }
}

async function migrateLegacyNativeCache(owner: string): Promise<void> {
  if (typeof window === "undefined") return;
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  const ownerMatches = storage.getItem(CACHE_OWNER_KEY)?.trim().toLowerCase() === owner;
  const plugin = await protectedJourneyStorage();
  const entries: Array<[string, NativeJourneySlot]> = [
    [`${LAST_PLAN_KEY}:${owner}`, "last-plan"],
    [`${SAVED_ROUTES_KEY}:${owner}`, "saved-routes"],
  ];
  for (const [key, slot] of entries) {
    const value = storage.getItem(key);
    if (value && ownerMatches && plugin) {
      try {
        const legacy: unknown = JSON.parse(value);
        const record =
          legacy && typeof legacy === "object" ? (legacy as Record<string, unknown>) : null;
        const legacyData = slot === "last-plan" ? record?.result : record?.list;
        const savedAt = typeof record?.savedAt === "number" ? record.savedAt : Date.now();
        const envelope = protectedEnvelope(slot, legacyData, savedAt);
        if (!envelope) throw new Error("INVALID_LEGACY_PAYLOAD");
        const serialized = JSON.stringify(envelope);
        await plugin.set({ slot, value: serialized });
        const verified = await plugin.get({ slot });
        if (!verified.value || !parseProtectedEnvelope(slot, verified.value))
          await plugin.remove({ slot });
      } catch {
        try {
          await plugin.remove({ slot });
        } catch {
          /* fail closed */
        }
      }
    }
    storage.removeItem(key);
  }
  clearLegacyPlaintext();
}

export async function clearSensitiveRouteCache(): Promise<void> {
  const owner = verifiedOwnerId;
  if (owner && isNativePlatform()) await clearProtectedOwner();
  clearLegacyPlaintext();
  verifiedOwnerId = null;
}
