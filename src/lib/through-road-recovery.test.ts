import assert from "node:assert/strict";
import { test } from "node:test";
import { throughRoadRecovery } from "./through-road-recovery";
import {
  corridorWaypointsWithRequiredStops,
  type ScenicCorridorPlan,
} from "./corridor-exploration";
import {
  classifyConstructionRecoveryPreflight,
  MAX_SCENIC_ROUTE_ATTEMPTS,
} from "./route-duration-refinement";

const baseline = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 0.04 },
];
const road = [baseline[0], { lat: 0.01, lng: 0.01 }, { lat: 0.01, lng: 0.03 }, baseline[1]];
const place = (id: string, lat: number, lng: number) => ({
  id,
  lat,
  lng,
  primaryType: "park",
  types: ["park"],
});
const plan: ScenicCorridorPlan = {
  kind: "forest",
  reason: "verified woodland",
  signature: "old",
  estimatedDetourMeters: 5000,
  waypoints: [
    {
      ...place("spur", 0.015, 0.01),
      insertionIndex: 0,
      reason: "woodland",
      estimatedDetourMeters: 5000,
    },
  ],
};
const input = () => ({
  plan,
  anchors: baseline,
  baseline,
  alternatives: [road],
  places: [place("entry-place", 0.01, 0.01), place("exit-place", 0.01, 0.03)],
  extraMinutes: 45,
  requiredStopCount: 0,
  desiredAddedSeconds: 2430,
  observedAddedSeconds: 3132,
  rejectionReason: "WAYPOINT_SPUR" as const,
  affectedWaypointIndex: 0,
  attemptedSignatures: new Set<string>(),
});

test("spur and retrace recovery replace rejected places with an ordered supported through section", () => {
  for (const rejectionReason of ["WAYPOINT_SPUR", "MATERIAL_REVERSE_RETRACE"] as const) {
    const source = input();
    const before = JSON.stringify(source.plan);
    const result = throughRoadRecovery({ ...source, rejectionReason });
    assert.ok(result);
    assert.deepEqual(
      result.waypoints.map((p) => p.id),
      ["entry-place", "exit-place"],
    );
    assert.deepEqual(corridorWaypointsWithRequiredStops([], baseline, result), road.slice(1, -1));
    assert.deepEqual(
      result.waypoints.map(({ lat, lng }) => ({ lat, lng })),
      road.slice(1, -1),
    );
    assert.notEqual(result.signature, plan.signature);
    assert.equal(JSON.stringify(source.plan), before);
  }
});

test("no geometry, unsupported places, reverse reconnection and short routes fail closed", () => {
  assert.equal(throughRoadRecovery({ ...input(), alternatives: [] }), null);
  assert.equal(throughRoadRecovery({ ...input(), places: [place("far", 1, 1)] }), null);
  assert.equal(throughRoadRecovery({ ...input(), alternatives: [[...road].reverse()] }), null);
  assert.equal(
    throughRoadRecovery({ ...input(), alternatives: [[road[0], road[1], road[0], road[0]]] }),
    null,
  );
  assert.equal(throughRoadRecovery({ ...input(), places: [input().places[0]] }), null);
  assert.equal(throughRoadRecovery({ ...input(), affectedWaypointIndex: null }), null);
});

test("small allowances, required stops, duration envelope and duplicate constructions are preserved", () => {
  for (const extraMinutes of [5, 10])
    assert.equal(throughRoadRecovery({ ...input(), extraMinutes }), null);
  assert.equal(throughRoadRecovery({ ...input(), requiredStopCount: 1 }), null);
  assert.equal(throughRoadRecovery({ ...input(), observedAddedSeconds: 100000 }), null);
  const result = throughRoadRecovery(input());
  assert.ok(result);
  assert.equal(
    throughRoadRecovery({ ...input(), attemptedSignatures: new Set([result.signature]) }),
    null,
  );
  assert.equal(
    classifyConstructionRecoveryPreflight({
      plan: result,
      attemptedSignatures: new Set(),
      attemptsAlreadyUsed: MAX_SCENIC_ROUTE_ATTEMPTS,
    }),
    "SHARED_CAPACITY_EXHAUSTED",
  );
});

test("stage counters preserve returned plans and identify existing rejection exits", async () => {
  const { createThroughRoadRecoveryCounts } = await import("./through-road-recovery-diagnostics");
  const run = (overrides: Partial<Parameters<typeof throughRoadRecovery>[0]> = {}) => {
    const diagnostics = createThroughRoadRecoveryCounts();
    const source = { ...input(), ...overrides };
    const before = structuredClone(source);
    const expected = throughRoadRecovery(source);
    assert.deepEqual(throughRoadRecovery({ ...source, diagnostics }), expected);
    assert.deepEqual(source, before);
    assert.equal(diagnostics.invocations, 1);
    return diagnostics;
  };
  const success = run();
  assert.equal(success.forwardSections, 1);
  assert.equal(success.supportedPlacePairs, 1);
  assert.equal(success.constructionsProduced, 1);
  assert.equal(run({ alternatives: [] }).alternativesConsidered, 0);
  const unsupported = run({ places: [] });
  assert.equal(unsupported.forwardSections, 1);
  assert.equal(unsupported.supportedPlacePairs, 0);
  assert.equal(run({ observedAddedSeconds: 100000 }).durationEnvelopeRejected, 1);
  assert.equal(run({ anchors: [...baseline].reverse() }).forwardOrderRejected, 1);
  assert.equal(run({ alternatives: [[...road].reverse()] }).nonForwardReconnections, 1);
  assert.equal(
    run({ alternatives: [[road[0], road[1], road[2], road[2]]] }).missingReconnections,
    1,
  );
  assert.equal(
    run({ places: [input().places[0], { ...input().places[0], id: "same-vertex" }] })
      .pairSupportRejected,
    1,
  );
  assert.equal(run({ anchors: [road[1], road[2]] }).metadataRejected, 1);
  const plan = throughRoadRecovery(input());
  assert.ok(plan);
  assert.equal(run({ attemptedSignatures: new Set([plan.signature]) }).duplicateConstructions, 1);
  assert.equal(run({ baseline: Array(250001).fill(baseline[0]) }).comparisonLimitExits, 1);
  assert.equal(run({ extraMinutes: 5 }).inputRejected, 1);
  assert.equal(run({ affectedWaypointIndex: null }).missingSeeds, 1);
  assert.equal(run({ alternatives: [[road[0]]] }).invalidAlternatives, 1);
  const aggregate = createThroughRoadRecoveryCounts();
  throughRoadRecovery({ ...input(), diagnostics: aggregate });
  throughRoadRecovery({ ...input(), diagnostics: aggregate });
  assert.equal(aggregate.invocations, 2);
  assert.equal(aggregate.forwardSections, 2); // occurrences, not unique sections
});

test("long sparse roads recover the same section without Cartesian preflight rejection", async () => {
  const { createThroughRoadRecoveryCounts } = await import("./through-road-recovery-diagnostics");
  const prefix = Array.from({ length: 1000 }, (_, i) => ({ lat: 0, lng: (i - 1000) * 0.001 }));
  const source = {
    ...input(),
    baseline: [...prefix, ...baseline],
    alternatives: [[...prefix, ...road]],
  };
  assert.ok(source.baseline.length * source.alternatives[0].length > 250000);
  const diagnostics = createThroughRoadRecoveryCounts();
  assert.deepEqual(throughRoadRecovery({ ...source, diagnostics }), throughRoadRecovery(input()));
  assert.equal(diagnostics.constructionsProduced, 1);
  assert.equal(diagnostics.comparisonLimitExits, 0);
});

test("dense road comparisons exhaust the shared cap before producing a recovery", async () => {
  const { createThroughRoadRecoveryCounts } = await import("./through-road-recovery-diagnostics");
  const diagnostics = createThroughRoadRecoveryCounts();
  const repeated = Array(1000).fill(baseline[0]);
  assert.equal(
    throughRoadRecovery({
      ...input(),
      baseline: [...repeated, ...baseline],
      alternatives: [[...repeated, ...road]],
      diagnostics,
    }),
    null,
  );
  assert.equal(diagnostics.comparisonLimitExits, 1);
  assert.equal(diagnostics.constructionsProduced, 0);
});
