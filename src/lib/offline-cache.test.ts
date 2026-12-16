import type { CachedPlannerState } from "./last-plan-presentation";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  clearSensitiveRouteCache,
  isVerifiedSensitiveCacheOwner,
  loadLastPlan,
  loadSavedRoutes,
  saveLastPlan,
  saveSavedRoutes,
  setVerifiedSensitiveCacheOwner,
} from "./offline-cache";
import {
  NATIVE_OWNER_ACTIVATION_TIMEOUT_MS,
  activateNativeJourneyOwner,
  setNativeOwnerActivationTimeoutSignalForTests,
  setProtectedJourneyStorageForTests,
  setRawProtectedJourneyStorageForTests,
  type NativeJourneySlot,
} from "./native-journey-storage";
import { prepareAuthenticatedRouteEntry } from "./authenticated-route-entry";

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
    setItem: (key, value) => values.set(key, value),
  };
}

type SecurePlugin = NonNullable<Parameters<typeof setProtectedJourneyStorageForTests>[0]>;

function protectedStorage() {
  const values = new Map<NativeJourneySlot, string>();
  const calls: string[] = [];
  let failWrites = false;
  let corruptReads = false;
  let activeOwner: string | null = null;
  let activationMode: "resolve" | "reject" | "stall" | "delay_resolution" = "resolve";
  let releaseDelayedActivation: (() => void) | null = null;
  let signalDelayedActivationStarted: (() => void) | null = null;
  let delayedActivation = Promise.resolve();
  let delayedActivationStarted = Promise.resolve();
  const plugin: SecurePlugin = {
    async setActiveOwner({ owner }) {
      calls.push(`setActiveOwner:${owner}`);
      if (activationMode === "reject") throw new Error("bounded");
      if (activationMode === "stall") await new Promise<void>(() => undefined);
      if (activeOwner && activeOwner !== owner) values.clear();
      activeOwner = owner;
      if (activationMode === "delay_resolution") {
        signalDelayedActivationStarted?.();
        await delayedActivation;
      }
    },
    async clearActiveOwner() {
      calls.push("clearActiveOwner");
      values.clear();
      activeOwner = null;
    },
    async set({ slot, value }) {
      calls.push(`set:${slot}`);
      if (!activeOwner) throw new Error("bounded");
      if (failWrites) throw new Error("bounded");
      values.set(slot, value);
    },
    async get({ slot }) {
      calls.push(`get:${slot}`);
      if (!activeOwner) throw new Error("bounded");
      if (corruptReads) throw new Error("bounded");
      return { value: values.get(slot) ?? null };
    },
    async remove({ slot }) {
      calls.push(`remove:${slot}`);
      if (!activeOwner) throw new Error("bounded");
      values.delete(slot);
    },
  };
  return {
    plugin,
    values,
    calls,
    setRaw: (slot: NativeJourneySlot, value: string) => values.set(slot, value),
    fail: () => {
      failWrites = true;
    },
    corrupt: () => {
      corruptReads = true;
    },
    activationMode: (mode: "resolve" | "reject" | "stall" | "delay_resolution") => {
      activationMode = mode;
      if (mode === "delay_resolution") {
        delayedActivation = new Promise<void>((resolve) => {
          releaseDelayedActivation = resolve;
        });
        delayedActivationStarted = new Promise<void>((resolve) => {
          signalDelayedActivationStarted = resolve;
        });
      }
    },
    activeOwner: () => activeOwner,
    waitForDelayedActivationStart: () => delayedActivationStarted,
    releaseDelayedActivation: () => releaseDelayedActivation?.(),
  };
}

function validPlan(overrides: Record<string, unknown> = {}) {
  return {
    title: "Woodland Escape",
    narrative: "A scenic journey.",
    scenic_score: 70,
    highlights: [],
    journeyTimeline: [],
    narrationEvents: [],
    waypoints: [],
    start: { address: "Start", lat: 51, lng: -1 },
    end: { address: "End", lat: 52, lng: -2 },
    mood: "Calm",
    theme: "Forest",
    extra_minutes: 20,
    fastestRouteDurationSeconds: 3_600,
    selectedRouteDurationSeconds: 4_200,
    measuredExtraTimeSeconds: 600,
    requestedExtraTimeBudgetSeconds: 1_200,
    selectedWinner: "scenik",
    selectedWaypointReason: null,
    timeBudgetApplied: true,
    fullAllowanceSearchCompleted: true,
    timeTargetOutcome: "TARGET_MET",
    alternativesUnavailableReason: null,
    directions: {
      encodedPolyline: "geometry",
      distance: "60 miles",
      duration: "1 hr 10 min",
      distanceMeters: 96_000,
      durationSeconds: 4_200,
      steps: [
        {
          instruction: "Continue",
          distance: "1 mile",
          duration: "2 min",
          distanceMeters: 1_609,
          durationSeconds: 120,
        },
      ],
    },
    ...overrides,
  };
}

function validSavedRoute(overrides: Record<string, unknown> = {}) {
  return {
    id: "route-id",
    title: "Woodland",
    mood: "Calm",
    theme: "Forest",
    extra_minutes: 20,
    start_address: "Start",
    end_address: "End",
    scenic_score: 70,
    narrative: "Summary",
    is_public: false,
    ...overrides,
  };
}

const webLastPlanKey = (owner: string) => `scenik:offline:last-plan:v1:${owner}`;
const webSavedRoutesKey = (owner: string) => `scenik:offline:saved-routes:v1:${owner}`;

const originalWindow = globalThis.window;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function setPlatform(platform: "web" | "ios" | "android") {
  Object.assign(globalThis, {
    window: {
      sessionStorage: storage(),
      localStorage: storage(),
      Capacitor: {
        isNativePlatform: () => platform !== "web",
        getPlatform: () => platform,
      },
    },
  });
}

describe("protected sensitive route cache", () => {
  beforeEach(() => setPlatform("web"));

  afterEach(async () => {
    await clearSensitiveRouteCache();
    setNativeOwnerActivationTimeoutSignalForTests(undefined);
    setProtectedJourneyStorageForTests(undefined);
    if (originalWindow === undefined) delete (globalThis as { window?: Window }).window;
    else Object.assign(globalThis, { window: originalWindow });
  });

  test("web remains account-bound and session-scoped", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan({ providerResponse: "raw", user_id: A }));
    await saveSavedRoutes([validSavedRoute({ start_lat: 51, placeId: "private" })]);
    expect((await loadLastPlan<{ title: string }>())?.result.title).toBe("Woodland Escape");
    expect((await loadSavedRoutes<Array<{ title: string }>>())?.[0]?.title).toBe("Woodland");
    expect(window.sessionStorage.getItem(webLastPlanKey(A))).toContain('"version":1');
    expect(window.sessionStorage.getItem(webSavedRoutesKey(A))).toContain('"version":1');
    expect(window.sessionStorage.getItem(webLastPlanKey(A))).not.toMatch(
      /providerResponse|user_id/,
    );
    expect(window.sessionStorage.getItem(webSavedRoutesKey(A))).not.toMatch(/start_lat|placeId/);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBeGreaterThan(0);
  });

  test("web round-trips a Production-shaped Google winner in its versioned owner scope", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(
      validPlan({
        selectedWinner: "google",
        providerResponse: { raw: true },
        diagnostics: { private: true },
        user_id: A,
      }),
    );
    const raw = window.sessionStorage.getItem(webLastPlanKey(A)) ?? "";
    expect(raw).toContain('"version":1');
    expect(raw).toContain('"selectedWinner":"google"');
    expect(raw).not.toMatch(/providerResponse|diagnostics|user_id/);
    const cached = await loadLastPlan<ReturnType<typeof validPlan>>();
    expect(cached?.result.selectedWinner).toBe("google");
    expect(cached?.result.directions.encodedPolyline).toBe("geometry");
    expect(cached?.result.directions.steps[0]?.instruction).toBe("Continue");
    expect(window.localStorage.length).toBe(0);
  });

  test("web rejects malformed, unsupported, invalid and excessive protected payloads", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    const invalidPayloads = [
      "not-json",
      JSON.stringify({ version: 2, data: validPlan(), savedAt: 1 }),
      JSON.stringify({ version: 1, data: validPlan(), savedAt: "invalid" }),
      JSON.stringify({ version: 1, data: { ...validPlan(), start: { lat: 999 } }, savedAt: 1 }),
      JSON.stringify({
        version: 1,
        data: { ...validPlan(), scenic_score: Number.NaN },
        savedAt: 1,
      }),
      JSON.stringify({
        version: 1,
        data: { ...validPlan(), highlights: Array.from({ length: 71 }, () => "excess") },
        savedAt: 1,
      }),
      JSON.stringify({
        version: 1,
        data: { ...validPlan(), title: "x".repeat(501) },
        savedAt: 1,
      }),
    ];
    for (const payload of invalidPayloads) {
      window.sessionStorage.setItem(webLastPlanKey(A), payload);
      expect(await loadLastPlan()).toBeNull();
      expect(window.sessionStorage.getItem(webLastPlanKey(A))).toBeNull();
    }
  });

  test("web strips hostile nested fields through the shared allowlist", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(
      validPlan({
        providerResponse: { raw: true },
        diagnostics: { private: true },
        correlationId: "private",
        user_id: A,
        placeId: "private",
        arbitrary: { nested: { secret: true } },
      }),
    );
    const raw = window.sessionStorage.getItem(webLastPlanKey(A)) ?? "";
    expect(raw).not.toMatch(
      /providerResponse|diagnostics|correlationId|user_id|placeId|arbitrary|secret/,
    );
    expect(JSON.stringify(await loadLastPlan())).not.toMatch(
      /providerResponse|diagnostics|correlationId|user_id|placeId|arbitrary|secret/,
    );
  });

  test("web saved routes use the shared slot schema as their sole write allowlist", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    await saveSavedRoutes([
      validSavedRoute({
        start_lat: 51,
        start_lng: -1,
        end_lat: 52,
        end_lng: -2,
        coordinates: { start: [51, -1], end: [52, -2] },
        waypoints: [{ placeId: "provider-place" }],
        highlights: ["private"],
        diagnostics: { private: true },
        providerResponse: { raw: true },
        user_id: A,
        arbitrary: { nested: { secret: true } },
      }),
    ]);

    const raw = window.sessionStorage.getItem(webSavedRoutesKey(A)) ?? "";
    expect(raw).toContain('"version":1');
    expect(raw).not.toMatch(
      /start_lat|start_lng|end_lat|end_lng|coordinates|waypoints|placeId|highlights|diagnostics|providerResponse|user_id|arbitrary|secret/,
    );
    expect(JSON.stringify(await loadSavedRoutes())).not.toMatch(
      /coordinates|waypoints|placeId|diagnostics|providerResponse|user_id|arbitrary|secret/,
    );

    window.sessionStorage.setItem(
      webSavedRoutesKey(A),
      JSON.stringify({
        version: 1,
        data: [validSavedRoute({ scenic_score: Number.POSITIVE_INFINITY })],
        savedAt: 1,
      }),
    );
    expect(await loadSavedRoutes()).toBeNull();
    expect(window.sessionStorage.getItem(webSavedRoutesKey(A))).toBeNull();
  });

  test("current unversioned web wrappers migrate once and invalid wrappers are discarded", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    window.sessionStorage.setItem(
      webLastPlanKey(A),
      JSON.stringify({
        result: validPlan({ selectedWinner: "google", providerResponse: "strip" }),
        savedAt: 1,
      }),
    );
    expect((await loadLastPlan<{ selectedWinner: string }>())?.result.selectedWinner).toBe(
      "google",
    );
    const migrated = window.sessionStorage.getItem(webLastPlanKey(A)) ?? "";
    expect(migrated).toContain('"version":1');
    expect(migrated).not.toContain("providerResponse");
    expect((await loadLastPlan<{ selectedWinner: string }>())?.result.selectedWinner).toBe(
      "google",
    );

    window.sessionStorage.setItem(
      webSavedRoutesKey(A),
      JSON.stringify({ list: [validSavedRoute({ user_id: A })], savedAt: 2 }),
    );
    expect((await loadSavedRoutes<Array<{ title: string }>>())?.[0]?.title).toBe("Woodland");
    expect(window.sessionStorage.getItem(webSavedRoutesKey(A))).toContain('"version":1');
    expect(window.sessionStorage.getItem(webSavedRoutesKey(A))).not.toContain("user_id");

    window.sessionStorage.setItem(
      webLastPlanKey(A),
      JSON.stringify({ result: { directions: { encodedPolyline: "incomplete" } }, savedAt: 1 }),
    );
    expect(await loadLastPlan()).toBeNull();
    expect(window.sessionStorage.getItem(webLastPlanKey(A))).toBeNull();

    window.sessionStorage.setItem(
      webLastPlanKey(A),
      JSON.stringify({ result: validPlan(), savedAt: 1, unexpected: true }),
    );
    expect(await loadLastPlan()).toBeNull();
    expect(window.sessionStorage.getItem(webLastPlanKey(A))).toBeNull();
  });

  test("web owner mismatch, logout and A-to-B switch cannot expose prior cache", async () => {
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan({ title: "A" }));
    window.sessionStorage.setItem("scenik:offline:owner:v1", B);
    expect(await loadLastPlan()).toBeNull();

    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan({ title: "A" }));
    await setVerifiedSensitiveCacheOwner(B);
    expect(await loadLastPlan()).toBeNull();
    await setVerifiedSensitiveCacheOwner(null);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  test("native writes and restores only through protected storage", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan());
    expect(secure.calls).toContain("set:last-plan");
    expect(window.localStorage.length).toBe(0);
    await setVerifiedSensitiveCacheOwner(A); // restored verified session after an app restart
    expect((await loadLastPlan<{ directions: object }>())?.result.directions).toBeTruthy();
  });

  test("authenticated route entry does not assimilate the raw Capacitor plugin proxy", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    let syntheticThenCalls = 0;
    const rawPlugin = new Proxy(secure.plugin, {
      get(target, property, receiver) {
        if (property === "then") {
          return (resolve: (value: string) => void) => {
            syntheticThenCalls += 1;
            resolve("assimilated");
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    setRawProtectedJourneyStorageForTests(rawPlugin);

    const result = await prepareAuthenticatedRouteEntry({
      sessionOutcome: "authenticated",
      userId: A,
      activateOwner: setVerifiedSensitiveCacheOwner,
    });

    expect(result).toEqual({ kind: "authenticated", ownerActivation: "activated" });
    expect(syntheticThenCalls).toBe(0);
    expect(secure.calls).toEqual([`setActiveOwner:${A}`]);
    expect(isVerifiedSensitiveCacheOwner(A)).toBeTrue();
  });

  test("the Production persistence promise settles only after the native write", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    let releaseWrite!: () => void;
    const writeReleased = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const originalSet = secure.plugin.set;
    secure.plugin.set = async (options) => {
      await writeReleased;
      await originalSet(options);
    };
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    let settled = false;
    const persistence = saveLastPlan(validPlan()).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBeFalse();
    releaseWrite();
    await persistence;
    expect(settled).toBeTrue();
    expect(secure.calls).toContain("set:last-plan");
  });

  test("native round-trips a sanitized Production-shaped Google winner", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(
      validPlan({
        selectedWinner: "google",
        providerResponse: { raw: true },
        routeGenerationDiagnostics: { private: true },
        user_id: A,
      }),
    );
    const payload = secure.values.get("last-plan") ?? "";
    expect(payload).toContain('"version":1');
    expect(payload).toContain('"selectedWinner":"google"');
    expect(payload).not.toMatch(/providerResponse|routeGenerationDiagnostics|user_id/);
    const cached = await loadLastPlan<ReturnType<typeof validPlan>>();
    expect(cached?.result.selectedWinner).toBe("google");
    expect(cached?.result.start.address).toBe("Start");
    expect(cached?.result.end.address).toBe("End");
    expect(cached?.result.directions.steps[0]?.instruction).toBe("Continue");
  });

  test("protected planner presentation round-trips only its bounded allowlist", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(
      validPlan({
        plannerState: {
          start: "Oxford",
          end: "York",
          stops: ["Blenheim", "Harrogate"],
          moods: ["Peaceful"],
          themes: ["Historic"],
          discover: "Food & drink",
          foodSubtype: "Country pub",
          requestedExtraMinutes: 30,
          placeId: "provider-private",
          userId: A,
        },
      }),
    );

    const raw = secure.values.get("last-plan") ?? "";
    expect(raw).toContain('"requestedExtraMinutes":30');
    expect(raw).not.toMatch(/placeId|provider-private|userId/);
    const cached = await loadLastPlan<
      ReturnType<typeof validPlan> & { plannerState?: CachedPlannerState }
    >();
    expect(cached?.result.plannerState).toEqual({
      start: "Oxford",
      end: "York",
      stops: ["Blenheim", "Harrogate"],
      moods: ["Peaceful"],
      themes: ["Historic"],
      discover: "Food & drink",
      foodSubtype: "Country pub",
      requestedExtraMinutes: 30,
    });
  });

  test("winner allowlist matches Production sources and rejects arbitrary values", async () => {
    const production = await readFile("src/lib/scenic-journey-engine.server.ts", "utf8");
    expect(production).toContain('source: "fastest" | "google" | "scenik"');
    for (const platform of ["web", "ios"] as const) {
      for (const selectedWinner of ["apple", "unknown", ""]) {
        setPlatform(platform);
        const secure = protectedStorage();
        if (platform === "ios") setProtectedJourneyStorageForTests(secure.plugin);
        await setVerifiedSensitiveCacheOwner(A);
        await saveLastPlan(validPlan({ selectedWinner }));
        expect(await loadLastPlan()).toBeNull();
        expect(window.sessionStorage.getItem(webLastPlanKey(A))).toBeNull();
        expect(secure.values.size).toBe(0);
        await clearSensitiveRouteCache();
        setProtectedJourneyStorageForTests(undefined);
      }
    }
  });

  test("native account switch and SIGNED_OUT cannot expose the prior route", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan({ title: "A" }));
    await setVerifiedSensitiveCacheOwner(B);
    expect(await loadLastPlan()).toBeNull();
    await saveLastPlan(validPlan({ title: "B" }));
    await setVerifiedSensitiveCacheOwner(null);
    expect(await loadLastPlan()).toBeNull();
    expect(secure.calls.filter((call) => call === "clearActiveOwner").length).toBe(1);
  });

  test("native activation is bounded and classifies immediate success, rejection and timeout", async () => {
    const secure = protectedStorage();
    expect(await activateNativeJourneyOwner(secure.plugin, A)).toBe("activated");
    secure.activationMode("reject");
    expect(await activateNativeJourneyOwner(secure.plugin, A)).toBe("failed");
    secure.activationMode("stall");
    expect(
      await activateNativeJourneyOwner(secure.plugin, A, {
        timeoutSignal: Promise.resolve(),
      }),
    ).toBe("timed_out");
  });

  test("native timeout keeps cache inactive with no plaintext fallback", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    secure.activationMode("stall");
    setProtectedJourneyStorageForTests(secure.plugin);
    setNativeOwnerActivationTimeoutSignalForTests(Promise.resolve());

    expect(await setVerifiedSensitiveCacheOwner(A)).toBe("timed_out");
    expect(isVerifiedSensitiveCacheOwner(A)).toBe(false);
    await saveLastPlan(validPlan());
    expect(await loadLastPlan()).toBeNull();
    expect(secure.calls).not.toContain("set:last-plan");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  test("a native success callback released after timeout stays inactive and B recovers", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    secure.activationMode("delay_resolution");
    setProtectedJourneyStorageForTests(secure.plugin);
    expect(NATIVE_OWNER_ACTIVATION_TIMEOUT_MS).toBe(1_500);

    let fireTimeout!: () => void;
    setNativeOwnerActivationTimeoutSignalForTests(
      new Promise<void>((resolve) => {
        fireTimeout = resolve;
      }),
    );
    const activation = setVerifiedSensitiveCacheOwner(A);
    await secure.waitForDelayedActivationStart();
    expect(secure.activeOwner()).toBe(A);

    fireTimeout();
    expect(await activation).toBe("timed_out");
    expect(isVerifiedSensitiveCacheOwner(A)).toBe(false);
    expect(secure.calls).toContain("clearActiveOwner");
    expect(secure.activeOwner()).toBeNull();

    secure.releaseDelayedActivation();
    await Promise.resolve();
    expect(isVerifiedSensitiveCacheOwner(A)).toBe(false);
    expect(secure.activeOwner()).toBeNull();
    await saveLastPlan(validPlan({ title: "A" }));
    expect(await loadLastPlan()).toBeNull();

    setNativeOwnerActivationTimeoutSignalForTests(undefined);
    secure.activationMode("resolve");
    expect(await setVerifiedSensitiveCacheOwner(B)).toBe("activated");
    expect(isVerifiedSensitiveCacheOwner(B)).toBe(true);
    expect(secure.activeOwner()).toBe(B);
    expect(await loadLastPlan()).toBeNull();
    await saveLastPlan(validPlan({ title: "B" }));
    expect((await loadLastPlan<{ title: string }>())?.result.title).toBe("B");
  });

  test("failed A-to-B activation clears A and a later successful activation recovers", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    expect(await setVerifiedSensitiveCacheOwner(A)).toBe("activated");
    await saveLastPlan(validPlan({ title: "A" }));

    secure.activationMode("reject");
    expect(await setVerifiedSensitiveCacheOwner(B)).toBe("failed");
    expect(isVerifiedSensitiveCacheOwner(A)).toBe(false);
    expect(isVerifiedSensitiveCacheOwner(B)).toBe(false);
    expect(await loadLastPlan()).toBeNull();
    expect(secure.values.size).toBe(0);

    secure.activationMode("resolve");
    expect(await setVerifiedSensitiveCacheOwner(B)).toBe("activated");
    expect(isVerifiedSensitiveCacheOwner(B)).toBe(true);
    await saveLastPlan(validPlan({ title: "B" }));
    expect((await loadLastPlan<{ title: string }>())?.result.title).toBe("B");
  });

  test("legacy native plaintext is discarded without invoking uncancellable bridge writes", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    const legacy = JSON.stringify({
      result: validPlan({ providerResponse: { secret: true }, user_id: A }),
      savedAt: 1,
    });
    window.localStorage.setItem("scenik:offline:owner:v1", A);
    window.localStorage.setItem(`scenik:offline:last-plan:v1:${A}`, legacy);
    expect(await setVerifiedSensitiveCacheOwner(A)).toBe("activated");
    expect(window.localStorage.length).toBe(0);
    expect(secure.calls).not.toContain("set:last-plan");
    expect(secure.calls).not.toContain("get:last-plan");
    expect(secure.calls).not.toContain("remove:last-plan");
    expect(await loadLastPlan()).toBeNull();
  });

  test("legacy plaintext with unverifiable ownership is discarded", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    window.localStorage.setItem("scenik:offline:owner:v1", B);
    window.localStorage.setItem(`scenik:offline:last-plan:v1:${A}`, "private");
    await setVerifiedSensitiveCacheOwner(A);
    expect(await loadLastPlan()).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(secure.calls).not.toContain("set:last-plan");
  });

  test("protected-storage failure never falls back to plaintext", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    secure.fail();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan({ polyline: "must-not-be-plaintext" });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(await loadLastPlan()).toBeNull();
  });

  test("corrupt protected payload is discarded safely", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan());
    secure.corrupt();
    expect(await loadLastPlan()).toBeNull();
    expect(secure.calls).toContain("remove:last-plan");
  });

  test("successful account-deletion cleanup removes protected native data", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan());
    await saveSavedRoutes([]);
    await clearSensitiveRouteCache();
    expect(secure.values.size).toBe(0);
    expect(secure.calls).toContain("clearActiveOwner");
  });

  test("protected payload strips provider, diagnostic, scoring and Place identifiers", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(
      validPlan({
        providerResponse: { secret: true },
        routeGenerationDiagnostics: { private: true },
        scoreBreakdown: { internal: true },
        placeId: "provider-place",
      }),
    );
    const payload = [...secure.values.values()][0];
    expect(payload).toContain("geometry");
    expect(payload).not.toMatch(/providerResponse|Diagnostics|scoreBreakdown|provider-place/);
  });

  test("versioned native payload rejects malformed, unsupported and invalid schemas", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    for (const payload of [
      "not-json",
      JSON.stringify({ version: 2, data: validPlan(), savedAt: 1 }),
      JSON.stringify({ version: 1, data: { ...validPlan(), start: { lat: 999 } }, savedAt: 1 }),
    ]) {
      secure.setRaw("last-plan", payload);
      expect(await loadLastPlan()).toBeNull();
    }
  });

  test("hostile and invalid legacy payloads are discarded rather than adopted", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    window.localStorage.setItem("scenik:offline:owner:v1", A);
    window.localStorage.setItem(
      `scenik:offline:last-plan:v1:${A}`,
      JSON.stringify({
        result: validPlan({
          providerResponse: { raw: true },
          diagnostics: { private: true },
          user_id: A,
          nested: { placeId: "secret" },
        }),
        savedAt: 1,
      }),
    );
    await setVerifiedSensitiveCacheOwner(A);
    expect(secure.values.size).toBe(0);
    expect(window.localStorage.length).toBe(0);
    expect(secure.calls).not.toContain("set:last-plan");
    await clearSensitiveRouteCache();

    window.localStorage.setItem("scenik:offline:owner:v1", A);
    window.localStorage.setItem(
      `scenik:offline:last-plan:v1:${A}`,
      JSON.stringify({ result: { directions: { encodedPolyline: "incomplete" } }, savedAt: 1 }),
    );
    await setVerifiedSensitiveCacheOwner(A);
    expect(await loadLastPlan()).toBeNull();
  });

  test("native operations expose no per-operation owner and no owner fails closed", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await saveLastPlan(validPlan());
    expect(secure.calls).toEqual([]);
    expect(secure.plugin.set({ slot: "last-plan", value: "bounded" })).rejects.toThrow();
    const source = await readFile("src/lib/native-journey-storage.ts", "utf8");
    expect(source).toContain("setActiveOwner(options: { owner: string })");
    expect(source).not.toMatch(/(?:set|get|remove)\(options: \{ owner:/);
  });

  test("Android protected persistence is deliberately unsupported and fails closed", async () => {
    setPlatform("android");
    await setVerifiedSensitiveCacheOwner(A);
    await saveLastPlan(validPlan());
    expect(await loadLastPlan()).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  test("saved-route cache retains only fields rendered by the offline list", async () => {
    setPlatform("ios");
    const secure = protectedStorage();
    setProtectedJourneyStorageForTests(secure.plugin);
    await setVerifiedSensitiveCacheOwner(A);
    await saveSavedRoutes([
      {
        id: "route-id",
        title: "Woodland",
        mood: "Calm",
        theme: "Forest",
        extra_minutes: 20,
        start_address: "Start",
        end_address: "End",
        scenic_score: 70,
        narrative: "Summary",
        is_public: false,
        user_id: A,
        start_lat: 1,
        start_lng: 2,
        end_lat: 3,
        end_lng: 4,
        waypoints: [{ placeId: "provider" }],
        highlights: ["unused"],
      },
    ]);
    const payload = [...secure.values.values()][0];
    expect(JSON.parse(payload).version).toBe(1);
    expect(payload).toContain("Woodland");
    expect(payload).not.toMatch(/user_id|start_lat|start_lng|end_lat|end_lng|waypoints|highlights/);
    expect((await loadSavedRoutes<Array<{ title: string }>>())?.[0]?.title).toBe("Woodland");
  });

  test("Production sign-out and account deletion await central cleanup", async () => {
    const root = await readFile("src/routes/__root.tsx", "utf8");
    const route = await readFile("src/routes/_authenticated/route.tsx", "utf8");
    const settings = await readFile("src/routes/_authenticated/settings.tsx", "utf8");
    expect(root).toContain('event === "SIGNED_OUT"');
    expect(root).toContain("clearSensitiveRouteCache().then");
    expect(route).toContain("await clearSensitiveRouteCache()");
    expect(settings.match(/await clearSensitiveRouteCache\(\)/g)?.length).toBe(2);
  });

  test("native implementation uses Keychain-held random key and encrypted protected files", async () => {
    const swift = await readFile(
      "packages/secure-journey-storage/ios/Sources/SecureJourneyStoragePlugin/SecureJourneyStoragePlugin.swift",
      "utf8",
    );
    expect(swift).toContain("SecRandomCopyBytes");
    expect(swift).toContain("SecItemDelete(keyIdentity");
    expect(swift).toContain("kSecAttrAccessibleWhenUnlockedThisDeviceOnly");
    expect(swift).toContain("AES.GCM.seal");
    expect(swift).toContain("completeFileProtection");
    expect(swift).toContain("maximumEncryptedFileBytes");
    expect(swift).toContain("private let maximumPlaintextBytes = 5_000_000");
    expect(swift).toContain("private let maximumEncryptedFileBytes = 5_000_128");
    expect(swift.indexOf("attributesOfItem")).toBeLessThan(swift.indexOf("Data(contentsOf:"));
    expect(swift).toContain("plaintext.count <= maximumPlaintextBytes");
    expect(swift).toContain("AES.GCM.SealedBox(combined: encrypted)");
    expect(swift).toContain("isExcludedFromBackup = true");
    expect(swift).not.toMatch(/console|print\(|NSLog|os_log/);
    expect(swift).not.toMatch(/call\.reject\([^"].*error/);
  });
});
