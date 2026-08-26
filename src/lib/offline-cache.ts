// Client-side cache for route data so navigation continues offline.
// We only cache app-generated route metadata, polylines, and turn-by-turn
// instructions — never Google Maps tiles or imagery (per Maps Platform ToS).

import { isNativePlatform } from "./native";

const LAST_PLAN_KEY = "scenik:offline:last-plan:v1";
const SAVED_ROUTES_KEY = "scenik:offline:saved-routes:v1";
const CACHE_OWNER_KEY = "scenik:offline:owner:v1";
let verifiedOwnerId: string | null = null;

function scopedKey(key: string): string | null {
  return verifiedOwnerId ? `${key}:${verifiedOwnerId}` : null;
}

/** Called only with the user id from a verified Supabase session. */
export function setVerifiedSensitiveCacheOwner(userId: string | null): void {
  const next = typeof userId === "string" && userId.trim() ? userId : null;
  const s = safeStorage();
  if (!s) {
    verifiedOwnerId = next;
    return;
  }
  try {
    const previous = s.getItem(CACHE_OWNER_KEY);
    if (!next || (previous && previous !== next)) clearSensitiveRouteCache();
    verifiedOwnerId = next;
    if (next) s.setItem(CACHE_OWNER_KEY, next);
    else s.removeItem(CACHE_OWNER_KEY);
  } catch {
    verifiedOwnerId = null;
  }
}

function safeStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return isNativePlatform() ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export interface CachedPlan<TResult> {
  result: TResult;
  savedAt: number;
}

function offlineSafeCopy<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, nested) =>
      /^(providerResponse|routeGenerationDiagnostics|scoringDiagnostics|internalRouteDiagnosticFields)$/i.test(
        key,
      )
        ? undefined
        : nested,
    ),
  ) as T;
}

export function saveLastPlan<T>(result: T): void {
  const s = safeStorage();
  const key = scopedKey(LAST_PLAN_KEY);
  if (!s || !key) return;
  try {
    s.setItem(key, JSON.stringify({ result: offlineSafeCopy(result), savedAt: Date.now() }));
  } catch {
    /* quota or serialization failure — silent, cache is best-effort */
  }
}

export function loadLastPlan<T>(): CachedPlan<T> | null {
  const s = safeStorage();
  const key = scopedKey(LAST_PLAN_KEY);
  if (!s || !key || s.getItem(CACHE_OWNER_KEY) !== verifiedOwnerId) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as CachedPlan<T>;
  } catch {
    return null;
  }
}

export function clearLastPlan(): void {
  const s = safeStorage();
  const key = scopedKey(LAST_PLAN_KEY);
  if (!s || !key) return;
  try {
    s.removeItem(key);
  } catch {
    /* noop */
  }
}

export function saveSavedRoutes<T>(list: T): void {
  const s = safeStorage();
  const key = scopedKey(SAVED_ROUTES_KEY);
  if (!s || !key) return;
  try {
    s.setItem(key, JSON.stringify({ list: offlineSafeCopy(list), savedAt: Date.now() }));
  } catch {
    /* noop */
  }
}

export function loadSavedRoutes<T>(): T | null {
  const s = safeStorage();
  const key = scopedKey(SAVED_ROUTES_KEY);
  if (!s || !key || s.getItem(CACHE_OWNER_KEY) !== verifiedOwnerId) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    return (JSON.parse(raw) as { list: T }).list ?? null;
  } catch {
    return null;
  }
}

export function clearSensitiveRouteCache(): void {
  if (typeof window === "undefined") return;
  for (const storage of [window.sessionStorage, window.localStorage]) {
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
  verifiedOwnerId = null;
}
