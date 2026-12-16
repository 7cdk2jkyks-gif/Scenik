import assert from "node:assert/strict";
import { test } from "node:test";
import { shortAlternativeSection } from "./small-allowance-section";
import {
  corridorWaypointsWithRequiredStops,
  effectiveRoutePlanSignature,
  prepareRoleSpecificCorridorPlan,
  type ScenicCorridorPlan,
} from "./corridor-exploration";
import { requireScenicDetour } from "./scenic-generation-outcome";
import { selectRouteCandidate, type ScoredRouteCandidate } from "./route-selection";

const baseline = Array.from({ length: 21 }, (_, i) => ({ lat: 0, lng: i * 0.002 }));
const plan: ScenicCorridorPlan = {
  kind: "forest",
  reason: "woodland",
  signature: "test",
  estimatedDetourMeters: 1000,
  waypoints: [
    {
      id: "woodland",
      primaryType: "park",
      types: ["park"],
      lat: 0.003,
      lng: 0.021,
      insertionIndex: 0,
      estimatedDetourMeters: 1000,
      reason: "woodland",
    },
  ],
};

test("+5 and +10 constrain an excursion to an early baseline reconnection", () => {
  for (const allowance of [5, 10]) {
    const result = shortAlternativeSection(plan, baseline, allowance, 1000);
    assert.ok(result?.section);
    const points = corridorWaypointsWithRequiredStops([], [baseline[0], baseline.at(-1)!], result);
    assert.deepEqual(points, [
      result.section.entry,
      { lat: 0.003, lng: 0.021 },
      result.section.exit,
    ]);
    assert.ok(points[0].lng < points[1].lng && points[1].lng < points[2].lng);
    assert.ok(points[2].lng - points[0].lng < 0.015);
    assert.ok(baseline.includes(result.section.entry) && baseline.includes(result.section.exit));
    assert.equal(result.waypoints.length, 1); // constraints are not new evidence
  }
});
test("short routes omit redundant origin and destination routing constraints", () => {
  const short = [
    { lat: 0, lng: 0.018 },
    { lat: 0, lng: 0.024 },
  ];
  const result = shortAlternativeSection(plan, short, 5, 1000)!;
  assert.ok(result);
  assert.deepEqual(corridorWaypointsWithRequiredStops([], short, result), [
    { lat: 0.003, lng: 0.021 },
  ]);
});
test("oversized excursions and tighter duration-feedback budgets fail before requesting", () => {
  assert.equal(
    shortAlternativeSection(
      { ...plan, waypoints: [{ ...plan.waypoints[0], lat: 0.02 }] },
      baseline,
      5,
      10000,
    ),
    null,
  );
  assert.equal(shortAlternativeSection(plan, baseline, 5, 1), null);
  assert.equal(
    shortAlternativeSection(
      plan,
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
      ],
      5,
      10000,
    ),
    null,
  );
});
test("backwards/end extensions and invalid baseline geometry cannot form a section", () => {
  assert.equal(
    shortAlternativeSection(
      { ...plan, waypoints: [{ ...plan.waypoints[0], lng: -0.01 }] },
      baseline,
      5,
      1000,
    ),
    null,
  );
  assert.equal(shortAlternativeSection(plan, [{ lat: NaN, lng: 0 }, baseline[1]], 5, 1000), null);
});
test("production planning uses a bounded distinct section with no extra search slot", () => {
  const input = {
    places: plan.waypoints,
    anchors: [baseline[0], baseline.at(-1)!],
    preferredTypes: new Set(["park"]),
    maximumEstimatedDetourMeters: 2000,
    attemptedSignatures: new Set<string>(),
    attemptedKinds: new Set<"forest">(),
    targetDetourMeters: [1000],
    attemptRole: {
      targetExtraMinutes: 5,
      side: "left" as const,
      progress: "middle" as const,
      waypointForm: "one-waypoint" as const,
      evidencePreference: "preference-match" as const,
    },
    shortSection: { baseline, extraMinutes: 5 },
  };
  const result = prepareRoleSpecificCorridorPlan(input);
  assert.equal(result.plans.length, 1);
  assert.ok(result.plans[0].section);
  input.attemptedSignatures.add(result.plans[0].signature);
  assert.equal(prepareRoleSpecificCorridorPlan(input).plans.length, 0);
  assert.equal(prepareRoleSpecificCorridorPlan(input).rejectedEffectiveCollision, 1);
  assert.notEqual(effectiveRoutePlanSignature(plan), result.plans[0].signature);
  const ordinary = prepareRoleSpecificCorridorPlan({
    ...input,
    shortSection: undefined,
    attemptedSignatures: new Set(),
  });
  assert.equal(ordinary.plans.length, 1);
  assert.equal(ordinary.plans[0].section, undefined);
});
test("large allowances remain outside local-section construction", () => {
  for (const allowance of [15, 30, 60, 90, 240])
    assert.equal(shortAlternativeSection(plan, baseline, allowance, 1000), null);
});
test("measured over-budget and incoherent provider routes remain ineligible", () => {
  const candidate = (index: number, duration: number, safe = true) =>
    ({
      originalIndex: index,
      candidateId: `candidate-${index}`,
      score: 80,
      scoreResult: {},
      routeShapeEligible: safe,
      directions: {
        durationSeconds: duration,
        distanceMeters: 1000 + index * 1000,
        encodedPolyline: `different-${index}`,
        steps: [],
      },
      evidence: { natural: index ? 10 : 0 },
    }) as unknown as ScoredRouteCandidate<object>;
  for (const allowance of [5, 10]) {
    const selected = selectRouteCandidate(
      [candidate(0, 600), candidate(1, 600 + allowance * 60 + 100), candidate(2, 800, false)],
      allowance,
    );
    assert.equal(selected.timeTargetOutcome, "BASELINE_FALLBACK");
    assert.throws(
      () => requireScenicDetour(allowance, selected.timeTargetOutcome),
      /NO_QUALIFYING_SCENIC_ROUTE/,
    );
  }
});
test("zero allowance and legitimate scenic outcomes still return normally", () => {
  for (const outcome of ["TARGET_MET", "WEAK_ROUTE_SELECTED", "MEANINGFUL_FALLBACK"])
    assert.doesNotThrow(() => requireScenicDetour(5, outcome));
  assert.doesNotThrow(() => requireScenicDetour(0, "BASELINE_FALLBACK"));
});

test("duration refinement retains fixed entry/reconnection and distinct family identity", async () => {
  const { createRequestLocalPlanFamily, deriveRouteShapingPlan, planFamilyStructuralKey } =
    await import("./route-duration-refinement");
  const local = shortAlternativeSection(plan, baseline, 5, 1000)!;
  const input = {
    familyId: "family-1",
    origin: baseline[0],
    destination: baseline.at(-1)!,
    requiredStops: [],
    anchors: [baseline[0], baseline.at(-1)!],
    sourceWaypointIds: ["evidence-1"],
    plan: local,
  };
  const family = createRequestLocalPlanFamily(input);
  assert.ok(family);
  const refined = deriveRouteShapingPlan(family, family.currentDisplacementMeters * 0.5);
  assert.ok(refined);
  assert.deepEqual(refined.section, local.section);
  const points = corridorWaypointsWithRequiredStops([], input.anchors, refined);
  assert.deepEqual(points[0], local.section!.entry);
  assert.deepEqual(points.at(-1), local.section!.exit);
  assert.notEqual(
    planFamilyStructuralKey(input),
    planFamilyStructuralKey({ ...input, plan: { ...local, section: undefined } }),
  );
});

test("real engine bounds +5/+10, preserves large construction, and rejects baseline fallback", async () => {
  const { generateScenicJourney } = await import("./scenic-journey-engine.server");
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
  for (const extra_minutes of [5, 10, 15, 30, 60, 90]) {
    const requests: Array<typeof baseline> = [];
    let searches = 0;
    let neutralSearches = 0;
    const originalLog = console.info;
    console.info = () => {};
    try {
      await assert.rejects(
        generateScenicJourney(
          {
            start_address: "fixture start",
            end_address: "fixture end",
            mood: "Peaceful",
            theme: "Forest",
            discover: "Food & drink",
            foodSubtype: "Cafes",
            extra_minutes,
            stops: [],
          },
          "fixture-owner",
          true,
          {
            locations: [
              { ...baseline[0], formatted: "fixture start" },
              { ...baseline.at(-1)!, formatted: "fixture end" },
            ],
            baseline: computed(baseline, 600),
            providers: {
              geocodeAddress: async () => {
                throw new Error("unexpected geocode");
              },
              searchNearbyScenicPlaces: async ({ center, includedTypes }) => {
                const { GENERIC_SCENIC_TYPES } = await import("./journey-preferences");
                if (JSON.stringify(includedTypes) === JSON.stringify(GENERIC_SCENIC_TYPES))
                  neutralSearches++;
                if (extra_minutes <= 10) {
                  assert.equal(center.lat, 0);
                  assert.ok(baseline.some((point) => Math.abs(point.lng - center.lng) < 1e-8));
                }
                searches++;
                return plan.waypoints;
              },
              computeDirections: async (input) => {
                if (input.alternatives) return computed(baseline, 600);
                requests.push(input.waypoints);
                return computed(
                  [input.origin, ...input.waypoints, input.destination],
                  600 + extra_minutes * 60 + 900,
                );
              },
            },
          },
        ),
        /NO_QUALIFYING_SCENIC_ROUTE/,
      );
    } finally {
      console.info = originalLog;
    }
    assert.ok(requests.length > 0 && requests.length <= 6);
    assert.ok(searches > 0 && searches <= 15);
    assert.equal(neutralSearches, 1, "one existing generic slot bypasses Discover injection");
    if (extra_minutes > 10) {
      assert.ok(requests[0].length <= 2);
      continue;
    }
    assert.equal(requests[0].length, 3);
    assert.ok(requests[0][0].lng < requests[0][1].lng && requests[0][1].lng < requests[0][2].lng);
    assert.ok(requests[0][2].lng - requests[0][0].lng < 0.015);
  }
});
