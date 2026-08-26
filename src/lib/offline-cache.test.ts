import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  clearSensitiveRouteCache,
  loadLastPlan,
  saveLastPlan,
  saveSavedRoutes,
  setVerifiedSensitiveCacheOwner,
} from "./offline-cache";

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const originalWindow = globalThis.window;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("sensitive route cache", () => {
  beforeEach(() => {
    Object.assign(globalThis, {
      window: {
        sessionStorage: storage(),
        localStorage: storage(),
        Capacitor: { isNativePlatform: () => false },
      },
    });
  });
  afterEach(() => {
    clearSensitiveRouteCache();
    if (originalWindow === undefined) delete (globalThis as { window?: Window }).window;
    else Object.assign(globalThis, { window: originalWindow });
  });

  test("owner can read its sanitized web session cache", () => {
    setVerifiedSensitiveCacheOwner(A);
    saveLastPlan({ polyline: "private", providerResponse: "raw" });
    saveSavedRoutes([{ address: "private" }]);
    expect(loadLastPlan()).not.toBeNull();
    expect(JSON.stringify(loadLastPlan())).not.toContain("providerResponse");
    expect(window.localStorage.length).toBe(0);
  });

  test("SIGNED_OUT semantics and later user cannot read the prior cache", () => {
    setVerifiedSensitiveCacheOwner(A);
    saveLastPlan({ owner: "A" });
    setVerifiedSensitiveCacheOwner(null);
    expect(loadLastPlan()).toBeNull();
    setVerifiedSensitiveCacheOwner(B);
    expect(loadLastPlan()).toBeNull();
  });

  test("direct account switch clears prior data before the new owner is active", () => {
    setVerifiedSensitiveCacheOwner(A);
    saveLastPlan({ owner: "A" });
    setVerifiedSensitiveCacheOwner(B);
    expect(loadLastPlan()).toBeNull();
  });

  test("explicit exit removes scoped and legacy keys from both stores", () => {
    setVerifiedSensitiveCacheOwner(A);
    saveLastPlan({ owner: "A" });
    window.sessionStorage.setItem("scenik:offline:last-plan:v1", "legacy");
    window.localStorage.setItem("scenik:offline:saved-routes:v1", "legacy");
    clearSensitiveRouteCache();
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  test("Production auth and account-deletion paths use central cleanup", async () => {
    const root = await readFile("src/routes/__root.tsx", "utf8");
    const settings = await readFile("src/routes/_authenticated/settings.tsx", "utf8");
    expect(root).toContain('event === "SIGNED_OUT"');
    expect(root).toContain("clearSensitiveRouteCache()");
    expect(root).toContain("setVerifiedSensitiveCacheOwner(session.user.id)");
    expect(settings.match(/clearSensitiveRouteCache\(\)/g)?.length).toBe(2);
  });
});
