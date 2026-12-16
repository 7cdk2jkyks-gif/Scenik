import assert from "node:assert/strict";
import { test } from "node:test";
import { generateScenicJourney } from "./scenic-journey-engine.server";
import { GENERIC_SCENIC_TYPES } from "./journey-preferences";
import {
  createPositiveAllowanceProductionCoordinator,
  positiveAllowanceAttemptRoles,
  positiveAllowanceTargetLadder,
} from "./corridor-exploration";
const baseline = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 0.04 },
];

test("coincident search centres retain distinct slot identities within the same budget", async () => {
  const coordinator = createPositiveAllowanceProductionCoordinator({ candidates: [] });
  const seen: number[] = [];
  await coordinator.collectPlaces([baseline[0], baseline[0]], async (_point, index) => {
    seen.push(index);
    return [];
  });
  assert.deepEqual(seen, [0, 1]);
  assert.equal(coordinator.counts().placesRequestsStarted, 2);
});
const encode = (points: Array<{ lat: number; lng: number }>) => {
  let lat = 0,
    lng = 0;
  const delta = (d: number) => {
    let n = d < 0 ? ~(d << 1) : d << 1,
      value = "";
    while (n >= 32) {
      value += String.fromCharCode((32 | (n & 31)) + 63);
      n >>= 5;
    }
    return value + String.fromCharCode(n + 63);
  };
  return points
    .map((p) => {
      const a = Math.round(p.lat * 1e5),
        b = Math.round(p.lng * 1e5);
      const value = delta(a - lat) + delta(b - lng);
      lat = a;
      lng = b;
      return value;
    })
    .join("");
};
const computed = (points: typeof baseline, duration: number) => ({
  encodedPolyline: encode(points),
  durationSeconds: duration,
  distanceMeters: 4500,
  distance: "4.5 km",
  duration: "10 min",
  steps: points.slice(1).map((p, i) => ({
    instruction: "Continue",
    distance: "",
    duration: "",
    distanceMeters: 220,
    durationSeconds: 30,
    startLat: points[i].lat,
    startLng: points[i].lng,
    endLat: p.lat,
    endLng: p.lng,
  })),
});

test("every positive allowance reserves exactly one neutral role without adding targets", () => {
  for (const allowance of [5, 10, 15, 30, 45, 60, 90, 180]) {
    const targets = positiveAllowanceTargetLadder(allowance);
    const roles = positiveAllowanceAttemptRoles(targets);
    assert.equal(roles.length, targets.length);
    assert.equal(roles.filter((role) => role.evidencePreference === "overall-scenic").length, 1);
  }
});

test("real engine can select a generic scenic route despite unavailable Forest/Discover preferences", async () => {
  let searches = 0,
    neutral = 0,
    routes = 0;
  const original = console.info;
  console.info = () => {};
  try {
    const journey = await generateScenicJourney(
      {
        start_address: "fixture start",
        end_address: "fixture end",
        stops: [],
        mood: "Romantic",
        theme: "Forest",
        discover: "Food & drink",
        foodSubtype: "Cafes",
        extra_minutes: 45,
      },
      "fixture-owner",
      true,
      {
        locations: [
          { ...baseline[0], formatted: "fixture start" },
          { ...baseline[1], formatted: "fixture end" },
        ],
        baseline: computed(baseline, 600),
        providers: {
          geocodeAddress: async () => {
            throw Error("unexpected geocode");
          },
          searchNearbyScenicPlaces: async ({ includedTypes }) => {
            searches++;
            if (JSON.stringify(includedTypes) !== JSON.stringify(GENERIC_SCENIC_TYPES)) return [];
            neutral++;
            return Array.from({ length: 8 }, (_, i) => ({
              id: `generic-${i}`,
              displayName: `Fixture ${i}`,
              lat: 0.02,
              lng: 0.012 + i * 0.002,
              primaryType: "scenic_spot",
              types: ["scenic_spot", "historical_landmark", "museum"],
              rating: 4.8,
              userRatingCount: 100,
            }));
          },
          computeDirections: async (input) => {
            if (input.alternatives) return computed(baseline, 600);
            routes++;
            return computed([input.origin, ...input.waypoints, input.destination], 3100);
          },
        },
      },
    );
    assert.equal(journey.directions.durationSeconds, 3100);
    assert.ok(journey.scenic_score >= 60);
    assert.equal(neutral, 1);
    assert.ok(searches <= 9);
    assert.ok(routes > 0 && routes <= 6);
  } finally {
    console.info = original;
  }
});
