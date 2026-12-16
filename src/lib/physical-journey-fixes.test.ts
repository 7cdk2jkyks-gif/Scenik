import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FOOD_PLACE_TYPES } from "./journey-preferences";
import { evidenceForRoute } from "./scenic-waypoint";
import {
  buildJourneyTimeline,
  selectJourneyDiscoveries,
  rankJourneyDiscoveries,
  type JourneyTimelineEvent,
} from "./journey-timeline";
import { candidateLogSummary } from "./route-generation-diagnostics";
import {
  canPromoteOriginFix,
  safeLocationDiagnostic,
  recordLocationDiagnostic,
  nativeLocationAuthority,
  type LocationFix,
} from "./location-authority";
import type { GeolocationPlugin, Position } from "@capacitor/geolocation";

const event = (type: string, patch: Partial<JourneyTimelineEvent> = {}): JourneyTimelineEvent => ({
  identity: type,
  name: type,
  category: type,
  evidenceCategory: type,
  evidenceTypes: [type],
  atSeconds: 600,
  description: "Verified place",
  hasVerifiedDisplayName: true,
  distanceToRouteMeters: 200,
  rating: 4.5,
  userRatingCount: 50,
  ...patch,
});
describe("physical food discovery correction", () => {
  it("counts every canonical food type once without changing other categories", () => {
    for (const type of FOOD_PLACE_TYPES) {
      const evidence = evidenceForRoute(
        [{ id: type, lat: 1, lng: 1, primaryType: type, types: [type] }],
        [{ lat: 1, lng: 1 }],
        750,
      );
      assert.equal(evidence.food, 1);
      assert.equal(evidence.natural, 0);
    }
  });
  it("retains typed evidence from provider through timeline and prioritises the requested subtype", () => {
    const timeline = buildJourneyTimeline(
      [
        {
          id: "coffee",
          lat: 1,
          lng: 1,
          primaryType: "cafe",
          types: ["cafe", "coffee_shop"],
          displayName: "Good coffee",
          rating: 4.5,
          userRatingCount: 50,
        },
      ],
      [{ endLat: 1, endLng: 1, durationSeconds: 600 }],
    );
    assert.deepEqual(timeline[0].evidenceTypes, ["cafe", "coffee_shop"]);
    const options = [
      event("park", { atSeconds: 100 }),
      event("beach", { atSeconds: 200 }),
      event("museum", { atSeconds: 500 }),
      event("pub", { rating: 5 }),
      ...timeline,
    ];
    const prefs = {
      discover: "Food & drink",
      foodSubtype: "Coffee & cake",
      moods: "Peaceful",
      themes: "Coastal",
    };
    const selected = selectJourneyDiscoveries(options, 1200, 10000, prefs);
    assert.ok(selected.some((p) => p.identity === "coffee"));
    assert.equal(new Set(selected.map((p) => p.identity)).size, selected.length);
    assert.equal(rankJourneyDiscoveries(options, prefs, 1)[0].identity, "coffee");
  });
  it("does not boost wrong subtype, weak food or food outside the route corridor", () => {
    const baseline = event("park");
    const preferences = {
      discover: "Food & drink",
      foodSubtype: "Coffee & cake",
      moods: "Peaceful",
    };
    for (const food of [
      event("pub"),
      event("cafe", { rating: 3 }),
      event("cafe", { userRatingCount: 2 }),
      event("cafe", { distanceToRouteMeters: 751 }),
    ]) {
      assert.equal(rankJourneyDiscoveries([baseline, food], preferences, 1)[0].identity, "park");
    }
  });
  it("also prioritises explicit non-food Discover without changing no-preference ranking", () => {
    const options = [event("park"), event("art_gallery")];
    assert.equal(rankJourneyDiscoveries(options, { moods: "Peaceful" }, 1)[0].identity, "park");
    assert.equal(
      rankJourneyDiscoveries(options, { moods: "Peaceful", discover: "Arts & culture" }, 1)[0]
        .identity,
      "art_gallery",
    );
  });
});
describe("origin accuracy and privacy", () => {
  const now = 100000;
  const previous: LocationFix = {
    lat: 1.1234567,
    lng: 2.1234567,
    accuracy: 300,
    timestamp: now - 1000,
    source: "native",
  };
  const next = { ...previous, accuracy: 8, timestamp: now };
  it("promotes only fresh better fixes before generation without overriding edits", () => {
    assert.equal(canPromoteOriginFix(previous, next, true, false, now), true);
    for (const [unchanged, generating] of [
      [false, false],
      [true, true],
    ])
      assert.equal(canPromoteOriginFix(previous, next, unchanged, generating, now), false);
    for (const bad of [
      { ...next, accuracy: 400 },
      { ...next, timestamp: now - 60000 },
      { ...next, timestamp: now + 60000 },
      { ...next, accuracy: NaN },
    ])
      assert.equal(canPromoteOriginFix(previous, bad, true, false, now), false);
  });
  it("diagnostics explicitly project metadata only", () => {
    assert.deepEqual(safeLocationDiagnostic(previous), {
      source: "native",
      accuracyMeters: 300,
      timestamp: now - 1000,
    });
    assert.ok(!JSON.stringify(safeLocationDiagnostic(previous)).includes("1234567"));
  });
});
describe("native tracking authority", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  it("never requests permission or browser fallback when native permission is missing", async () => {
    let calls = 0;
    const codes: number[] = [];
    const plugin = {
      checkPermissions: async () => ({ location: "prompt" }),
      requestPermissions: async () => {
        calls++;
      },
      watchPosition: async () => {
        calls++;
      },
      getCurrentPosition: async () => {
        calls++;
      },
    } as unknown as GeolocationPlugin;
    const authority = nativeLocationAuthority(plugin);
    const id = authority.watchPosition(
      () => assert.fail(),
      (e) => codes.push(e.code),
    );
    authority.getCurrentPosition(
      () => assert.fail(),
      (e) => codes.push(e.code),
    );
    await flush();
    authority.clearWatch(id);
    assert.equal(calls, 0);
    assert.deepEqual(codes, [1, 1]);
  });
  it("clears an asynchronously registered watch and suppresses callbacks after stop", async () => {
    let finish!: (id: string) => void;
    let callback!: (p: Position) => void;
    const cleared: string[] = [];
    let updates = 0;
    const plugin = {
      checkPermissions: async () => ({ location: "granted" }),
      watchPosition: (_: unknown, cb: typeof callback) => {
        callback = cb;
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      },
      clearWatch: async ({ id }: { id: string }) => {
        cleared.push(id);
      },
    } as unknown as GeolocationPlugin;
    const authority = nativeLocationAuthority(plugin);
    const id = authority.watchPosition(() => updates++);
    await flush();
    authority.clearWatch(id);
    finish("native-1");
    await flush();
    callback({} as Position);
    assert.deepEqual(cleared, ["native-1"]);
    assert.equal(updates, 0);
  });
});
it("candidate logs are bounded, allowlisted and contain no arbitrary identifiers or payloads", () => {
  const candidate = {
    candidateId: "secret-user",
    candidateSource: "scenik",
    intendedTargetMinutes: 75,
    adaptiveTargetMinutes: 70,
    actualAddedMinutes: 36.6,
    selected: true,
    rejectionReason: "INCOHERENT_ROUTE",
    outcomeClassification: "ELIGIBLE",
    coordinates: [1.1234567, 2.1234567],
  };
  const result = candidateLogSummary(
    Array.from({ length: 30 }, () => candidate) as unknown as Parameters<
      typeof candidateLogSummary
    >[0],
  );
  assert.equal(result.length, 20);
  assert.equal(result[0].actualAddedSeconds, 2196);
  assert.equal(result[0].rejection, "INCOHERENT_ROUTE");
  assert.ok(!JSON.stringify(result).includes("secret"));
  assert.ok(!JSON.stringify(result).includes("1234567"));
  const unsafe = candidateLogSummary([
    { ...candidate, rejectionReason: "secret-user", actualAddedMinutes: Infinity },
  ] as unknown as Parameters<typeof candidateLogSummary>[0]);
  assert.equal(unsafe[0].rejection, "UNKNOWN");
  assert.equal(unsafe[0].actualAddedSeconds, null);
});

it("native origin acquisition uses the same provider and preserves navigation accuracy metadata", async () => {
  const position = {
    timestamp: 1000,
    coords: {
      latitude: 1,
      longitude: 2,
      accuracy: 7,
      altitudeAccuracy: undefined,
      altitude: null,
      speed: 3,
      heading: 90,
    },
  };
  const plugin = {
    checkPermissions: async () => ({ location: "granted" }),
    getCurrentPosition: async () => position,
  } as unknown as GeolocationPlugin;
  const received = await new Promise<GeolocationPosition>((resolve, reject) =>
    nativeLocationAuthority(plugin).getCurrentPosition(resolve, reject),
  );
  assert.equal(received.coords.accuracy, 7);
  assert.equal(received.coords.altitudeAccuracy, null);
  assert.equal(received.timestamp, 1000);
});

it("retains only bounded sanitized session diagnostics, stripping unknown prior fields", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const info = console.info;
  let stored = JSON.stringify([
    { source: "native", accuracyMeters: 20, timestamp: 1, lat: 51.1234567, token: "private" },
  ]);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: () => stored,
      setItem: (_: string, value: string) => {
        stored = value;
      },
    },
  });
  console.info = () => {};
  try {
    const fix: LocationFix = {
      lat: 51.1234567,
      lng: -1.1234567,
      accuracy: 5,
      timestamp: 1234,
      source: "native",
    };
    recordLocationDiagnostic(fix);
    assert.ok(!stored.includes("1234567"));
    assert.ok(!stored.includes("private"));
    for (let i = 0; i < 30; i++) recordLocationDiagnostic(fix);
    const rows = JSON.parse(stored);
    assert.equal(rows.length, 20);
    assert.deepEqual(Object.keys(rows[0]), ["source", "accuracyMeters", "timestamp"]);
  } finally {
    console.info = info;
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
