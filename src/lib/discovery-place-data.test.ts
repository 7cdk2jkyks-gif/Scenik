import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mapDiscoveryPlaceData,
  safePlaceLink,
  withoutDiscoveryDetails,
  SCENIC_NEARBY_FIELDS,
} from "./discovery-place-data";
import { searchNearbyScenicPlaces } from "./google-maps.server";
import { buildJourneyTimeline } from "./journey-timeline";
import { withIntroductoryJourney } from "./introductory-journey.server";
import type { GeneratedJourneyHistory } from "./journey-history";

const raw = {
  formattedAddress: "1 River Road",
  websiteUri: "https://example.invalid/",
  regularOpeningHours: { openNow: true, weekdayDescriptions: ["Monday: 09:00–17:00"] },
  attributions: [{ provider: "Local source", providerUri: "https://source.invalid/" }],
};

test("existing Nearby request carries verified details into timeline without extra calls", async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.GOOGLE_MAPS_API_KEY;
  let calls = 0;
  process.env.GOOGLE_MAPS_API_KEY = "fixture-only";
  globalThis.fetch = (async (url, init) => {
    calls++;
    assert.equal(url, "https://places.googleapis.com/v1/places:searchNearby");
    assert.equal(new Headers(init?.headers).get("X-Goog-FieldMask"), SCENIC_NEARBY_FIELDS);
    assert.doesNotMatch(SCENIC_NEARBY_FIELDS, /editorialSummary|reviews|photos|\*/);
    assert.equal(JSON.parse(String(init?.body)).maxResultCount, 10);
    return new Response(
      JSON.stringify({
        places: [
          {
            ...raw,
            id: "park",
            displayName: { text: "River Park" },
            primaryType: "park",
            types: ["park"],
            location: { latitude: 50, longitude: -4 },
          },
        ],
      }),
    );
  }) as typeof fetch;
  try {
    const places = await searchNearbyScenicPlaces({
      center: { lat: 50, lng: -4 },
      radiusMeters: 1500,
      includedTypes: ["park"],
    });
    const timeline = buildJourneyTimeline(places, [
      { durationSeconds: 300, endLat: 50, endLng: -4 },
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(timeline[0].googlePlaceDetails, mapDiscoveryPlaceData(raw).googlePlaceDetails);
    assert.deepEqual(timeline[0].googleAttributions, raw.attributions);
    assert.equal(timeline[0].atSeconds, 300);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = previousKey;
  }
});

test("missing or unsafe data is omitted; open-now is never propagated", () => {
  for (const value of [
    "javascript:alert(1)",
    "data:text/html,x",
    "https://user:pass@example.invalid/",
  ])
    assert.equal(safePlaceLink(value), undefined);
  assert.equal(mapDiscoveryPlaceData({}).googlePlaceDetails, undefined);
  assert.equal(
    mapDiscoveryPlaceData({
      regularOpeningHours: { openNow: true },
      websiteUri: "javascript:alert(1)",
    }).googlePlaceDetails,
    undefined,
  );
  assert.doesNotMatch(JSON.stringify(mapDiscoveryPlaceData(raw)), /openNow/);
});

test("discovery enrichment never bypasses introductory authorization", async () => {
  let generated = false;
  await assert.rejects(
    withIntroductoryJourney({
      client: {
        async rpc() {
          return { data: { kind: "unavailable" }, error: null };
        },
      },
      userId: "fixture",
      requestId: "fixture",
      mode: "planner",
      request: {},
      readPremium: async () => false,
      generate: async () => {
        generated = true;
        return {};
      },
    }),
    /SCENIK_SUBSCRIPTION_REQUIRED/,
  );
  assert.equal(generated, false);
});

test("intro completion keeps live details but strips durable replay, including nested upgrade data", async () => {
  const event = { name: "River Park", ...mapDiscoveryPlaceData(raw) };
  const journey = {
    journey_history_id: "fixture",
    journeyTimeline: [event],
    routeUpgradeCandidate: { payload: { journeyTimeline: [event] } },
  };
  let stored: unknown;
  const calls: string[] = [];
  const client = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push(name);
      if (name === "complete_introductory_journey_with_device") stored = args.p_journey;
      return {
        data: name === "reserve_introductory_journey" ? { kind: "reserved" } : null,
        error: null,
      };
    },
  };
  const result = await withIntroductoryJourney({
    client,
    userId: "fixture",
    requestId: "fixture",
    mode: "planner",
    request: {},
    readPremium: async () => false,
    deviceCheck: {
      check: async () => ({ verdict: "eligible", classification: "unused", envelope: "fixture" }),
      reconcile: async () => {},
    },
    generate: async (persist) => {
      await persist({
        plannedDurationS: 600,
        plannedDistanceM: 1000,
        requestedExtraMinutes: 5,
      } as GeneratedJourneyHistory);
      return journey;
    },
  });
  assert.equal(result, journey);
  assert.deepEqual(stored, withoutDiscoveryDetails(journey));
  assert.doesNotMatch(JSON.stringify(stored), /googlePlaceDetails|River Road|weekdayDescriptions/);
  assert.match(JSON.stringify(stored), /Local source/);
  assert.deepEqual(calls, [
    "reserve_introductory_journey",
    "complete_introductory_journey_with_device",
  ]);
});
