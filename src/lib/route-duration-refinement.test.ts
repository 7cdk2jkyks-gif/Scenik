import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DERIVED_MOVEMENT_NUMERICAL_EPSILON_METERS,
  CORRIDOR_PROGRESS_COMPARISON_EPSILON,
  MIN_DERIVED_WAYPOINT_SEPARATION_METERS,
  MAX_SCENIC_ROUTE_ATTEMPTS,
  MIN_ANTIPODAL_CLEARANCE_RADIANS,
  classifyProviderResultForOrchestration,
  classifyConstructionRecoveryPreflight,
  classifyRecoveryContinuationStop,
  classifyRecoveryRefinementOutcome,
  MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS,
  createRequestLocalCalibrationFamily,
  createRequestLocalPlanFamily,
  deriveShapeRecoveryPlan,
  deriveRouteShapingPlan,
  executeDerivedRouteRequest,
  effectiveConstructionMetadata,
  evaluateRefinedProviderCandidate,
  isCalibrationSafeObservation,
  hasSafeDerivedWaypointSeparation,
  isSafeRefinementCorridorPlan,
  orchestrateDurationRefinement,
  planFamilyStructuralKey,
  recordRefinedProviderCandidate,
  registerRequestLocalPlanFamily,
  runBoundedDurationRefinement,
  scoreAndSelectRouteCandidateCollection,
  selectConstructionRecoverySeed,
  type DurationConstructionObservation,
  type RouteCandidateForFinalScoring,
} from "./route-duration-refinement";
import { haversineDistanceMeters } from "./scenic-waypoint";
import { sphericalPointToSegmentDistanceMeters } from "./route-evidence-association";
import { evaluateRouteCoherence } from "./route-coherence";
import {
  candidateSelectionDiagnostics,
  maximumAllowedDurationSeconds,
  selectRouteCandidate,
} from "./route-selection";
import type { ComputedDirections } from "./google-maps.server";

function encode(points: Array<{ lat: number; lng: number }>): string {
  let priorLat = 0;
  let priorLng = 0;
  const encodeDelta = (delta: number) => {
    let encoded = "";
    let shifted = delta < 0 ? ~(delta << 1) : delta << 1;
    while (shifted >= 0x20) {
      encoded += String.fromCharCode((0x20 | (shifted & 0x1f)) + 63);
      shifted >>= 5;
    }
    return encoded + String.fromCharCode(shifted + 63);
  };
  return points
    .map((point) => {
      const lat = Math.round(point.lat * 1e5);
      const lng = Math.round(point.lng * 1e5);
      const value = encodeDelta(lat - priorLat) + encodeDelta(lng - priorLng);
      priorLat = lat;
      priorLng = lng;
      return value;
    })
    .join("");
}

function computed(
  points: Array<{ lat: number; lng: number }>,
  durationSeconds: number,
  distanceMeters: number,
): ComputedDirections {
  return {
    encodedPolyline: encode(points),
    durationSeconds,
    distanceMeters,
    duration: `${Math.round(durationSeconds / 60)} min`,
    distance: `${distanceMeters} m`,
    steps: points.slice(1).map((point, index) => ({
      instruction: index % 2 ? "Turn right" : "Continue",
      maneuver: index % 2 ? "turn-right" : "straight",
      distance: "",
      duration: "",
      distanceMeters: Math.round(distanceMeters / (points.length - 1)),
      durationSeconds: Math.round(durationSeconds / (points.length - 1)),
      endLat: point.lat,
      endLng: point.lng,
    })),
  };
}

function sphericalInterpolateForTest(
  start: { lat: number; lng: number },
  end: { lat: number; lng: number },
  fraction: number,
) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const vector = (point: { lat: number; lng: number }) => {
    const latitude = radians(point.lat);
    const longitude = radians(point.lng);
    return [
      Math.cos(latitude) * Math.cos(longitude),
      Math.cos(latitude) * Math.sin(longitude),
      Math.sin(latitude),
    ] as const;
  };
  const from = vector(start);
  const to = vector(end);
  const angle = Math.acos(
    Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2])),
  );
  const sine = Math.sin(angle);
  assert.ok(Number.isFinite(angle) && sine > 0);
  const fromWeight = Math.sin((1 - fraction) * angle) / sine;
  const toWeight = Math.sin(fraction * angle) / sine;
  const point = [
    from[0] * fromWeight + to[0] * toWeight,
    from[1] * fromWeight + to[1] * toWeight,
    from[2] * fromWeight + to[2] * toWeight,
  ];
  return {
    lat: (Math.atan2(point[2], Math.hypot(point[0], point[1])) * 180) / Math.PI,
    lng: (Math.atan2(point[1], point[0]) * 180) / Math.PI,
  };
}

function observation(
  candidateId: string,
  actualAddedMinutes: number,
  constructionValue: number,
  overrides: Partial<DurationConstructionObservation> = {},
): DurationConstructionObservation {
  return {
    candidateId,
    relatedPlanKey: "forest:1",
    actualAddedSeconds: actualAddedMinutes * 60,
    constructionValue,
    withinBudget: actualAddedMinutes <= 30,
    routeShapeEligible: true,
    duplicate: false,
    qualityEligible: true,
    calibrationSafe: true,
    intendedTargetSeconds: actualAddedMinutes * 60,
    constructionTargetSeconds: actualAddedMinutes * 60,
    adaptiveTargetSeconds: null,
    requestedRole: null,
    effectiveConstruction: {
      waypointForm: "one-waypoint",
      insertionPositions: [0],
      progress: "middle",
      orientation: "left",
    },
    effectiveWaypointCount: 1,
    ...overrides,
  };
}

function evaluated(value: DurationConstructionObservation) {
  return { status: "PROVIDER_RESPONSE_EVALUATED" as const, observation: value };
}

const productionGap = [
  observation("scenic-stage-5", 18.1, 18_000),
  observation("scenic-stage-6", 12.6, 13_000),
  observation("scenic-stage-7", 13.3, 14_000),
  observation("scenic-stage-4", 41.4, 42_000),
];

describe("bounded duration refinement", () => {
  it("classifies calibration and recovery from orthogonal provider facts", () => {
    const base = {
      authoritativeAddedSeconds: 31 * 60,
      overBudget: true,
      submittedConstructionValid: true,
      effectiveConstruction: {
        waypointForm: "one-waypoint" as const,
        insertionPositions: [0],
        progress: "middle" as const,
        orientation: "left" as const,
      },
      effectiveWaypointCount: 1,
      routeShapeEligible: true,
      routeShapeRejectionReason: null,
      affectedWaypointIndex: null,
      anchorsValid: true,
      duplicateEligible: true,
      providerResponseValid: true,
    };
    assert.deepEqual(classifyProviderResultForOrchestration(base), {
      calibrationEligible: true,
      recoveryEligible: false,
    });
    assert.deepEqual(
      classifyProviderResultForOrchestration({
        ...base,
        routeShapeEligible: false,
        routeShapeRejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
      }),
      { calibrationEligible: false, recoveryEligible: true },
    );
    assert.deepEqual(
      classifyProviderResultForOrchestration({
        ...base,
        routeShapeEligible: false,
        routeShapeRejectionReason: "MATERIAL_REVERSE_RETRACE",
      }),
      { calibrationEligible: false, recoveryEligible: true },
    );
    assert.deepEqual(classifyProviderResultForOrchestration({ ...base, overBudget: false }), {
      calibrationEligible: true,
      recoveryEligible: false,
    });
    for (const override of [
      { duplicateEligible: false },
      { anchorsValid: false },
      { providerResponseValid: false },
      { authoritativeAddedSeconds: null },
      { effectiveConstruction: null },
    ]) {
      assert.deepEqual(classifyProviderResultForOrchestration({ ...base, ...override }), {
        calibrationEligible: false,
        recoveryEligible: false,
      });
    }
    assert.deepEqual(
      classifyProviderResultForOrchestration({
        ...base,
        overBudget: false,
        routeShapeEligible: false,
        routeShapeRejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
      }),
      { calibrationEligible: false, recoveryEligible: true },
    );

    for (const affectedWaypointIndex of [
      undefined,
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      0.5,
      1,
      2,
    ]) {
      assert.deepEqual(
        classifyProviderResultForOrchestration({
          ...base,
          routeShapeEligible: false,
          routeShapeRejectionReason: "WAYPOINT_SPUR",
          affectedWaypointIndex,
        }),
        { calibrationEligible: false, recoveryEligible: false },
      );
    }
    const twoWaypoint = {
      ...base,
      effectiveConstruction: {
        waypointForm: "two-waypoint-arc" as const,
        insertionPositions: [0, 1],
        progress: "distributed" as const,
        orientation: "alternating-mixed" as const,
      },
      effectiveWaypointCount: 2,
      routeShapeEligible: false,
      routeShapeRejectionReason: "WAYPOINT_SPUR",
    };
    for (const affectedWaypointIndex of [0, 1])
      assert.deepEqual(
        classifyProviderResultForOrchestration({ ...twoWaypoint, affectedWaypointIndex }),
        { calibrationEligible: false, recoveryEligible: true },
      );
    assert.deepEqual(
      classifyProviderResultForOrchestration({ ...twoWaypoint, affectedWaypointIndex: 2 }),
      { calibrationEligible: false, recoveryEligible: false },
    );
    assert.deepEqual(
      classifyProviderResultForOrchestration({
        ...base,
        effectiveConstruction: null,
        effectiveWaypointCount: 0,
        routeShapeEligible: false,
        routeShapeRejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
      }),
      { calibrationEligible: false, recoveryEligible: false },
    );
  });
  const sourcePlan = {
    kind: "forest" as const,
    reason: "Forest corridor",
    estimatedDetourMeters: 1_113,
    signature: "provider-place-secret",
    waypoints: [
      {
        id: "provider-place-secret",
        lat: 0.01,
        lng: 0.5,
        primaryType: "woods",
        types: ["woods"],
        reason: "Woodland",
        insertionIndex: 0,
        estimatedDetourMeters: 1_113,
      },
    ],
  };

  function family(overrides: Partial<Parameters<typeof createRequestLocalPlanFamily>[0]> = {}) {
    return createRequestLocalPlanFamily({
      familyId: "family-1",
      origin: { lat: 0, lng: 0 },
      destination: { lat: 0, lng: 1 },
      requiredStops: [],
      anchors: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
      ],
      sourceWaypointIds: ["evidence-1"],
      plan: sourcePlan,
      ...overrides,
    });
  }

  it("derives a monotonic same-side shaping coordinate without changing verified lineage", () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    const target = exactFamily.currentDisplacementMeters + 1_000;
    const derived = deriveRouteShapingPlan(exactFamily, target);
    assert.ok(derived);
    assert.equal(derived.waypoints.length, 1);
    assert.equal(derived.waypoints[0].id, sourcePlan.waypoints[0].id);
    assert.equal(derived.waypoints[0].insertionIndex, 0);
    assert.ok(derived.waypoints[0].lat > sourcePlan.waypoints[0].lat);
    assert.notEqual(derived.waypoints[0].lat, sourcePlan.waypoints[0].lat);
    assert.equal(exactFamily.sourcePlan.waypoints[0].lat, sourcePlan.waypoints[0].lat);
    const next = deriveRouteShapingPlan(
      { ...exactFamily, currentDisplacementMeters: target },
      target + 500,
    );
    assert.ok(next);
    assert.ok(next.waypoints[0].lat > derived.waypoints[0].lat);
    assert.ok(
      haversineDistanceMeters(sourcePlan.waypoints[0], next.waypoints[0]) <=
        MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS +
          DERIVED_MOVEMENT_NUMERICAL_EPSILON_METERS,
    );
  });

  it("reassociates derived evidence from returned geometry without inheriting parent proximity", () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    const derived = deriveRouteShapingPlan(
      exactFamily,
      exactFamily.currentDisplacementMeters + 2_400,
    );
    assert.ok(derived);
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baseline = computed([start, end], 3_600, 111_000);
    const response = computed([start, derived.waypoints[0], end], 6_600, 120_000);
    const evaluation = evaluateRefinedProviderCandidate({
      baseline,
      directions: response,
      priorDirections: [baseline],
      shapingPlan: derived,
      evidencePlaces: [
        {
          ...exactFamily.sourcePlan.waypoints[0],
          id: "parent-only-place",
        },
        ...Array.from({ length: 4 }, (_, index) => ({
          ...derived.waypoints[0],
          id: `response-adjacent-place-${index}`,
        })),
      ],
      start,
      end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 65,
      requiredStopCount: 0,
    });

    assert.equal(evaluation.evidenceAssociation.evidenceConsidered, 5);
    assert.equal(evaluation.evidenceAssociation.evidenceMatchedToGeometry, 4);
    assert.equal(evaluation.evidenceAssociation.evidenceMatchedThroughWaypoints, 0);
    assert.equal(
      evaluation.evidenceAssociation.matchedGeometryPlaces[0]?.id,
      "response-adjacent-place-0",
    );
    assert.ok(evaluation.scoreResult.total >= 50);
  });

  it("derives inward for one- and two-waypoint families while preserving topology", () => {
    const one = family();
    assert.ok(one);
    const inward = deriveRouteShapingPlan(one, one.currentDisplacementMeters * 0.5);
    assert.ok(inward);
    assert.equal(inward.waypoints.length, 1);
    assert.equal(inward.waypoints[0].id, sourcePlan.waypoints[0].id);
    assert.equal(inward.waypoints[0].insertionIndex, 0);
    assert.ok(Math.abs(inward.waypoints[0].lat) < Math.abs(sourcePlan.waypoints[0].lat));
    assert.equal(inward.waypoints.at(-1)?.lng, sourcePlan.waypoints.at(-1)?.lng);

    const twoPlan = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "evidence-1", lng: 0.25, insertionIndex: 0 },
        { ...sourcePlan.waypoints[0], id: "evidence-2", lng: 0.75, insertionIndex: 0 },
      ],
    };
    const two = family({ sourceWaypointIds: ["evidence-1", "evidence-2"], plan: twoPlan });
    assert.ok(two);
    const twoInward = deriveRouteShapingPlan(two, two.currentDisplacementMeters * 0.4);
    assert.ok(twoInward);
    assert.deepEqual(
      twoInward.waypoints.map(({ id, insertionIndex }) => ({ id, insertionIndex })),
      [
        { id: "evidence-1", insertionIndex: 0 },
        { id: "evidence-2", insertionIndex: 0 },
      ],
    );
    assert.ok(twoInward.waypoints.every((waypoint) => waypoint.lat > 0 && waypoint.lat < 0.01));
  });

  it("derives bounded spur and retrace recovery from the submitted construction", () => {
    const anchors = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
    ];
    const spur = deriveShapeRecoveryPlan({
      plan: sourcePlan,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 40 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 1,
    });
    assert.ok(spur);
    assert.equal(spur.waypoints.length, 1);
    assert.ok(spur.waypoints[0].lat > 0 && spur.waypoints[0].lat < sourcePlan.waypoints[0].lat);
    assert.notEqual(spur.signature, sourcePlan.signature);

    const retrace = deriveShapeRecoveryPlan({
      plan: sourcePlan,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 55.9 * 60,
      rejectionReason: "MATERIAL_REVERSE_RETRACE",
      affectedWaypointIndex: null,
      attemptNumber: 2,
    });
    assert.ok(retrace);
    assert.ok(retrace.waypoints[0].lat < spur.waypoints[0].lat);
  });

  it("fails closed for invalid recovery indices, separation and construction inputs", () => {
    const anchors = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
    ];
    assert.equal(
      deriveShapeRecoveryPlan({
        plan: sourcePlan,
        anchors,
        desiredAddedSeconds: 27 * 60,
        observedAddedSeconds: 40 * 60,
        rejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 1,
        attemptNumber: 1,
      }),
      null,
    );
    const tooClose = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "a", lng: 0.5 },
        { ...sourcePlan.waypoints[0], id: "b", lng: 0.50001 },
      ],
    };
    assert.equal(
      deriveShapeRecoveryPlan({
        plan: tooClose,
        anchors,
        desiredAddedSeconds: 27 * 60,
        observedAddedSeconds: 55.9 * 60,
        rejectionReason: "MATERIAL_REVERSE_RETRACE",
        affectedWaypointIndex: null,
        attemptNumber: 1,
      }),
      null,
    );
    assert.equal(
      deriveShapeRecoveryPlan({
        plan: sourcePlan,
        anchors,
        desiredAddedSeconds: Number.NaN,
        observedAddedSeconds: 40 * 60,
        rejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
        attemptNumber: 1,
      }),
      null,
    );
  });

  it("truthfully reduces an unsafe two-waypoint spur recovery to one waypoint", () => {
    const plan = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "outer", lat: 0.02 },
        { ...sourcePlan.waypoints[0], id: "inner", lat: 0.01 },
      ],
    };
    const recovered = deriveShapeRecoveryPlan({
      plan,
      anchors: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
      ],
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 40 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 1,
    });
    assert.ok(recovered);
    assert.equal(recovered.waypoints.length, 1);
    assert.equal(recovered.waypoints[0].id, "inner");
    assert.equal(
      effectiveConstructionMetadata(recovered, [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
      ])?.waypointForm,
      "one-waypoint",
    );
  });

  it("moves recovery waypoints inward on spherical arcs across global edge cases", () => {
    const cases = [
      {
        name: "UK",
        anchors: [
          { lat: 51, lng: -1 },
          { lat: 51, lng: 1 },
        ],
        point: { lat: 51.2, lng: 0 },
      },
      {
        name: "eastbound antimeridian",
        anchors: [
          { lat: 10, lng: 179 },
          { lat: 10, lng: -179 },
        ],
        point: { lat: 10.2, lng: 180 },
      },
      {
        name: "westbound antimeridian",
        anchors: [
          { lat: 10, lng: -179 },
          { lat: 10, lng: 179 },
        ],
        point: { lat: 9.8, lng: -180 },
      },
      {
        name: "north",
        anchors: [
          { lat: 82, lng: -10 },
          { lat: 82, lng: 10 },
        ],
        point: { lat: 81.7, lng: 0 },
      },
      {
        name: "south",
        anchors: [
          { lat: -82, lng: -10 },
          { lat: -82, lng: 10 },
        ],
        point: { lat: -81.7, lng: 0 },
      },
      {
        name: "near pole",
        anchors: [
          { lat: 89, lng: -30 },
          { lat: 89, lng: 30 },
        ],
        point: { lat: 88.8, lng: 0 },
      },
    ];
    for (const { name, anchors, point } of cases) {
      const plan = {
        ...sourcePlan,
        waypoints: [{ ...sourcePlan.waypoints[0], ...point }],
      };
      const recovered = deriveShapeRecoveryPlan({
        plan,
        anchors,
        desiredAddedSeconds: 27 * 60,
        observedAddedSeconds: 40 * 60,
        rejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
        attemptNumber: 1,
      });
      assert.ok(recovered, name);
      const before = sphericalPointToSegmentDistanceMeters(point, anchors[0], anchors[1]);
      const after = sphericalPointToSegmentDistanceMeters(
        recovered.waypoints[0],
        anchors[0],
        anchors[1],
      );
      assert.ok(Number.isFinite(after), name);
      assert.ok(after < before, name);
      assert.ok(recovered.waypoints[0].lng >= -180 && recovered.waypoints[0].lng <= 180, name);
    }
  });

  it("fails spherical recovery closed for coincident, antipodal and invalid geometry", () => {
    const recover = (
      anchors: Array<{ lat: number; lng: number }>,
      point: { lat: number; lng: number },
    ) =>
      deriveShapeRecoveryPlan({
        plan: { ...sourcePlan, waypoints: [{ ...sourcePlan.waypoints[0], ...point }] },
        anchors,
        desiredAddedSeconds: 27 * 60,
        observedAddedSeconds: 40 * 60,
        rejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
        attemptNumber: 1,
      });
    assert.equal(
      recover(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        { lat: 0, lng: 0.5 },
      ),
      null,
    );
    const degrees = (radians: number) => (radians * 180) / Math.PI;
    const nearAntipodalLongitude = 179.999999;
    for (const anchors of [
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: nearAntipodalLongitude },
      ],
      [
        { lat: 0, lng: nearAntipodalLongitude },
        { lat: 0, lng: 0 },
      ],
    ])
      assert.equal(recover(anchors, { lat: 1, lng: 90 }), null);
    assert.equal(
      recover(
        [
          { lat: 30, lng: 0 },
          { lat: -30, lng: nearAntipodalLongitude },
        ],
        { lat: 1, lng: 90 },
      ),
      null,
    );
    for (const clearance of [
      MIN_ANTIPODAL_CLEARANCE_RADIANS * 0.5,
      MIN_ANTIPODAL_CLEARANCE_RADIANS,
    ])
      assert.equal(
        recover(
          [
            { lat: 0, lng: 0 },
            { lat: 0, lng: 180 - degrees(clearance) },
          ],
          { lat: 1, lng: 90 },
        ),
        null,
      );
    const outsideBoundary = recover(
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 - degrees(MIN_ANTIPODAL_CLEARANCE_RADIANS * 2) },
      ],
      { lat: 1, lng: 90 },
    );
    assert.ok(outsideBoundary);
    assert.equal(
      recover(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 180 },
        ],
        { lat: 1, lng: 90 },
      ),
      null,
    );
    for (const point of [
      { lat: 91, lng: 0 },
      { lat: 0, lng: 181 },
      { lat: Number.NaN, lng: 0 },
      { lat: 0, lng: Number.POSITIVE_INFINITY },
    ])
      assert.equal(
        recover(
          [
            { lat: 0, lng: 0 },
            { lat: 0, lng: 1 },
          ],
          point,
        ),
        null,
      );
  });

  it("uses both bounded spherical ratio extremes without moving outward", () => {
    const anchors = [
      { lat: 51, lng: -1 },
      { lat: 51, lng: 1 },
    ];
    const point = { lat: 51.2, lng: 0 };
    const plan = { ...sourcePlan, waypoints: [{ ...sourcePlan.waypoints[0], ...point }] };
    const sourceDistance = sphericalPointToSegmentDistanceMeters(point, anchors[0], anchors[1]);
    for (const [observedAddedSeconds, expectedRatio] of [
      [10_000, 0.2],
      [1_700, 0.8],
    ] as const) {
      const recovered = deriveShapeRecoveryPlan({
        plan,
        anchors,
        desiredAddedSeconds: 1_620,
        observedAddedSeconds,
        rejectionReason: "WAYPOINT_SPUR",
        affectedWaypointIndex: 0,
        attemptNumber: 1,
      });
      assert.ok(recovered);
      const recoveredDistance = sphericalPointToSegmentDistanceMeters(
        recovered.waypoints[0],
        anchors[0],
        anchors[1],
      );
      assert.ok(Math.abs(recoveredDistance / sourceDistance - expectedRatio) < 0.001);
    }
  });

  it("derives attempt two from the current plan, duration, reason and affected waypoint", () => {
    const anchors = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
    ];
    const original = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "first", lng: 0.25 },
        { ...sourcePlan.waypoints[0], id: "second", lng: 0.75 },
      ],
    };
    const responseOnePlan = deriveShapeRecoveryPlan({
      plan: original,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 91 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 1,
    });
    assert.ok(responseOnePlan);
    const responseTwoPlan = deriveShapeRecoveryPlan({
      plan: responseOnePlan,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 45 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 1,
      attemptNumber: 2,
    });
    assert.ok(responseTwoPlan);
    assert.deepEqual(responseTwoPlan.waypoints[0], responseOnePlan.waypoints[0]);
    assert.notDeepEqual(responseTwoPlan.waypoints[1], responseOnePlan.waypoints[1]);

    const retraceTransition = deriveShapeRecoveryPlan({
      plan: responseOnePlan,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 45 * 60,
      rejectionReason: "MATERIAL_REVERSE_RETRACE",
      affectedWaypointIndex: null,
      attemptNumber: 2,
    });
    assert.ok(retraceTransition);
    assert.notDeepEqual(retraceTransition.waypoints[0], responseOnePlan.waypoints[0]);
    assert.notDeepEqual(retraceTransition.waypoints[1], responseOnePlan.waypoints[1]);
  });

  it("continues recovery truthfully after a two-to-one topology reduction", () => {
    const anchors = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
    ];
    const reduced = deriveShapeRecoveryPlan({
      plan: {
        ...sourcePlan,
        waypoints: [
          { ...sourcePlan.waypoints[0], id: "outer", lat: 0.02 },
          { ...sourcePlan.waypoints[0], id: "inner", lat: 0.01 },
        ],
      },
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 40 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 1,
    });
    assert.ok(reduced);
    assert.equal(reduced.waypoints.length, 1);
    const continued = deriveShapeRecoveryPlan({
      plan: reduced,
      anchors,
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 45 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 2,
    });
    assert.ok(continued);
    assert.equal(continued.waypoints.length, 1);
    assert.equal(continued.waypoints[0].id, "inner");
  });

  it("selects the same recovery seed when ordinary observations are permuted", () => {
    const seeds = [
      {
        candidateId: "candidate-3",
        plan: sourcePlan,
        actualAddedSeconds: 91 * 60,
        rejectionReason: "WAYPOINT_SPUR" as const,
        affectedWaypointIndex: 0,
        effectiveConstruction: effectiveConstructionMetadata(sourcePlan, [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ])!,
        familyId: "family-3",
        rootSeedCandidateId: "candidate-3",
        parentCandidateId: null,
        lineageDepth: 0 as const,
      },
      {
        candidateId: "candidate-1",
        plan: sourcePlan,
        actualAddedSeconds: 40 * 60,
        rejectionReason: "WAYPOINT_SPUR" as const,
        affectedWaypointIndex: 0,
        effectiveConstruction: effectiveConstructionMetadata(sourcePlan, [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ])!,
        familyId: "family-1",
        rootSeedCandidateId: "candidate-1",
        parentCandidateId: null,
        lineageDepth: 0 as const,
      },
      {
        candidateId: "candidate-2",
        plan: sourcePlan,
        actualAddedSeconds: 55.9 * 60,
        rejectionReason: "MATERIAL_REVERSE_RETRACE" as const,
        affectedWaypointIndex: null,
        effectiveConstruction: effectiveConstructionMetadata(sourcePlan, [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ])!,
        familyId: "family-2",
        rootSeedCandidateId: "candidate-2",
        parentCandidateId: null,
        lineageDepth: 0 as const,
      },
    ];
    assert.equal(selectConstructionRecoverySeed(seeds, 27 * 60)?.candidateId, "candidate-1");
    assert.equal(
      selectConstructionRecoverySeed([...seeds].reverse(), 27 * 60)?.candidateId,
      "candidate-1",
    );
    assert.equal(selectConstructionRecoverySeed([], 27 * 60), null);
  });

  it("rejects recovery collisions and exhausted shared request capacity before Routes", () => {
    assert.equal(
      classifyConstructionRecoveryPreflight({
        plan: sourcePlan,
        attemptedSignatures: new Set([sourcePlan.signature]),
        attemptsAlreadyUsed: 3,
      }),
      "NO_DISTINCT_RECOVERY_CONSTRUCTION",
    );
    assert.equal(
      classifyConstructionRecoveryPreflight({
        plan: sourcePlan,
        attemptedSignatures: new Set(),
        attemptsAlreadyUsed: MAX_SCENIC_ROUTE_ATTEMPTS,
      }),
      "SHARED_CAPACITY_EXHAUSTED",
    );
  });

  it("reports recovery and refinement lifecycle stops from work actually performed", () => {
    assert.deepEqual(
      [
        { total: 6, recovery: 2, unused: false },
        { total: 5, recovery: 2, unused: false },
        { total: 5, recovery: 1, unused: false },
        { total: 5, recovery: 1, unused: true },
      ].map(({ total, recovery, unused }) =>
        classifyRecoveryContinuationStop({
          totalScenicRequestsStarted: total,
          recoveryRequestsStarted: recovery,
          hasUnusedRecoverableSeed: unused,
        }),
      ),
      [
        "SHARED_CAPACITY_EXHAUSTED",
        "RECOVERY_ATTEMPT_LIMIT_REACHED",
        "NO_UNUSED_RECOVERABLE_SEED",
        null,
      ],
    );
    assert.equal(
      classifyRecoveryContinuationStop({
        totalScenicRequestsStarted: 5,
        recoveryRequestsStarted: 2,
        hasUnusedRecoverableSeed: true,
      }),
      "RECOVERY_ATTEMPT_LIMIT_REACHED",
    );
    assert.equal(
      classifyRecoveryContinuationStop({
        totalScenicRequestsStarted: 4,
        recoveryRequestsStarted: 1,
        hasUnusedRecoverableSeed: false,
      }),
      "NO_UNUSED_RECOVERABLE_SEED",
    );
    assert.equal(
      classifyRecoveryContinuationStop({
        totalScenicRequestsStarted: 6,
        recoveryRequestsStarted: 1,
        hasUnusedRecoverableSeed: true,
      }),
      "SHARED_CAPACITY_EXHAUSTED",
    );
    assert.equal(
      classifyRecoveryRefinementOutcome({
        refinementProviderRequestsStarted: 0,
        hasValidSameFamilyBracket: false,
        totalScenicRequestsStarted: 6,
        recoveryRequestsStarted: 1,
        priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
      }),
      "SHARED_CAPACITY_EXHAUSTED",
    );
    assert.equal(
      classifyRecoveryRefinementOutcome({
        refinementProviderRequestsStarted: 0,
        hasValidSameFamilyBracket: false,
        totalScenicRequestsStarted: 5,
        recoveryRequestsStarted: 2,
        priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
      }),
      "RECOVERY_ATTEMPT_LIMIT_REACHED",
    );
    assert.equal(
      classifyRecoveryRefinementOutcome({
        refinementProviderRequestsStarted: 0,
        hasValidSameFamilyBracket: false,
        totalScenicRequestsStarted: 5,
        recoveryRequestsStarted: 1,
        priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
      }),
      "NO_DISTINCT_RECOVERY_CONSTRUCTION",
    );
    assert.equal(
      classifyRecoveryRefinementOutcome({
        refinementProviderRequestsStarted: 1,
        hasValidSameFamilyBracket: true,
        totalScenicRequestsStarted: 6,
        recoveryRequestsStarted: 1,
        priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
      }),
      "SAFE_RESPONSE_DEFERRED_TO_REFINEMENT",
    );
    assert.equal(
      classifyRecoveryRefinementOutcome({
        refinementProviderRequestsStarted: 1,
        hasValidSameFamilyBracket: false,
        totalScenicRequestsStarted: 5,
        recoveryRequestsStarted: 1,
        priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
      }),
      "RECOVERY_RESPONSE_RECORDED",
    );
    assert.deepEqual(
      [
        { bracket: false, total: 6, recovery: 1 },
        { bracket: false, total: 5, recovery: 2 },
        { bracket: false, total: 5, recovery: 1 },
        { bracket: true, total: 6, recovery: 2 },
      ].map(({ bracket, total, recovery }) =>
        classifyRecoveryRefinementOutcome({
          refinementProviderRequestsStarted: 1,
          hasValidSameFamilyBracket: bracket,
          totalScenicRequestsStarted: total,
          recoveryRequestsStarted: recovery,
          priorRecoveryStopReason: "RECOVERY_RESPONSE_RECORDED",
        }),
      ),
      [
        "SHARED_CAPACITY_EXHAUSTED",
        "RECOVERY_ATTEMPT_LIMIT_REACHED",
        "RECOVERY_RESPONSE_RECORDED",
        "SAFE_RESPONSE_DEFERRED_TO_REFINEMENT",
      ],
    );
  });

  it("rejects a near-antipodal recovery before the provider preflight can start a request", () => {
    const clearanceDegrees = (MIN_ANTIPODAL_CLEARANCE_RADIANS * 180) / Math.PI;
    const plan = {
      ...sourcePlan,
      waypoints: [{ ...sourcePlan.waypoints[0], lat: 1, lng: 90 }],
    };
    const recovered = deriveShapeRecoveryPlan({
      plan,
      anchors: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 - clearanceDegrees / 2 },
      ],
      desiredAddedSeconds: 27 * 60,
      observedAddedSeconds: 40 * 60,
      rejectionReason: "WAYPOINT_SPUR",
      affectedWaypointIndex: 0,
      attemptNumber: 1,
    });
    let providerCalls = 0;
    const preflight = classifyConstructionRecoveryPreflight({
      plan: recovered,
      attemptedSignatures: new Set(),
      attemptsAlreadyUsed: 3,
    });
    if (preflight === "READY") providerCalls += 1;
    assert.equal(recovered, null);
    assert.equal(preflight, "NO_DISTINCT_RECOVERY_CONSTRUCTION");
    assert.equal(providerCalls, 0);
  });

  it("derives coordinate-free effective form, progress and orientation from the selected plan", () => {
    const one = effectiveConstructionMetadata(sourcePlan, [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
    ]);
    assert.deepEqual(one, {
      waypointForm: "one-waypoint",
      insertionPositions: [0],
      progress: "middle",
      orientation: "left",
    });
    assert.deepEqual(
      effectiveConstructionMetadata(
        {
          ...sourcePlan,
          waypoints: [{ ...sourcePlan.waypoints[0], lat: -0.01 }],
        },
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
      ),
      {
        waypointForm: "one-waypoint",
        insertionPositions: [0],
        progress: "middle",
        orientation: "right",
      },
    );
    const mixedPlan = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "evidence-1", lng: 0.5, insertionIndex: 0 },
        {
          ...sourcePlan.waypoints[0],
          id: "evidence-2",
          lat: -0.01,
          lng: 1.5,
          insertionIndex: 1,
        },
      ],
    };
    assert.deepEqual(
      effectiveConstructionMetadata(mixedPlan, [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
        { lat: 0, lng: 2 },
      ]),
      {
        waypointForm: "two-waypoint-arc",
        insertionPositions: [0, 1],
        progress: "distributed",
        orientation: "alternating-mixed",
      },
    );
    const submittedNearSegmentEnds = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "evidence-1", lat: 0.01, lng: 0.01, insertionIndex: 0 },
        {
          ...sourcePlan.waypoints[0],
          id: "evidence-2",
          lat: -0.01,
          lng: 1.99,
          insertionIndex: 1,
        },
      ],
    };
    assert.deepEqual(
      effectiveConstructionMetadata(submittedNearSegmentEnds, [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
        { lat: 0, lng: 2 },
      ]),
      {
        waypointForm: "two-waypoint-arc",
        insertionPositions: [0, 1],
        progress: "distributed",
        orientation: "alternating-mixed",
      },
    );
  });

  it("rejects an inward two-waypoint family that converges below the ordinary separation", async () => {
    const closeAnchors = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
      { lat: 0, lng: 0.02 },
    ];
    const convergingPlan = {
      ...sourcePlan,
      waypoints: [
        { ...sourcePlan.waypoints[0], id: "evidence-1", lat: 0.01, lng: 0.009, insertionIndex: 0 },
        { ...sourcePlan.waypoints[0], id: "evidence-2", lat: -0.01, lng: 0.011, insertionIndex: 1 },
      ],
    };
    const converging = family({
      destination: closeAnchors[2],
      requiredStops: [closeAnchors[1]],
      anchors: closeAnchors,
      sourceWaypointIds: ["evidence-1", "evidence-2"],
      plan: convergingPlan,
    });
    assert.ok(converging);
    assert.ok(
      haversineDistanceMeters(
        converging.sourcePlan.waypoints[0],
        converging.sourcePlan.waypoints[1],
      ) >= MIN_DERIVED_WAYPOINT_SEPARATION_METERS,
    );
    assert.equal(
      deriveRouteShapingPlan(converging, converging.currentDisplacementMeters * 0.1),
      null,
    );
    let providerCalls = 0;
    const execution = await executeDerivedRouteRequest({
      family: converging,
      targetDisplacementMeters: converging.currentDisplacementMeters * 0.1,
      request: async () => {
        providerCalls += 1;
        return {};
      },
      evaluate: () => observation("never", 1, 1),
    });
    assert.equal(execution.status, "NO_SAFE_CONSTRUCTION");
    assert.equal(providerCalls, 0);
  });

  it("applies an inclusive finite 1 km separation policy globally", () => {
    const base = sourcePlan.waypoints[0];
    let lower = 0;
    let upper = 0.02;
    for (let iteration = 0; iteration < 80; iteration += 1) {
      const midpoint = (lower + upper) / 2;
      if (haversineDistanceMeters({ lat: 0, lng: 0 }, { lat: midpoint, lng: 0 }) < 1_000)
        lower = midpoint;
      else upper = midpoint;
    }
    const exact = upper;
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: 0, lng: 0 },
        { ...base, id: "evidence-2", lat: exact, lng: 0 },
      ]),
      true,
    );
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: 0, lng: 0 },
        { ...base, id: "evidence-2", lat: exact + 1e-8, lng: 0 },
      ]),
      true,
    );
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: 0, lng: 0 },
        { ...base, id: "evidence-2", lat: exact - 1e-8, lng: 0 },
      ]),
      false,
    );
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: 10, lng: 179.999 },
        { ...base, id: "evidence-2", lat: 10.01, lng: -179.999 },
      ]),
      true,
    );
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: 89.98, lng: -90 },
        { ...base, id: "evidence-2", lat: 89.98, lng: 90 },
      ]),
      true,
    );
    assert.equal(
      hasSafeDerivedWaypointSeparation([
        { ...base, lat: Number.NaN, lng: 0 },
        { ...base, id: "evidence-2", lat: 0, lng: 0 },
      ]),
      false,
    );
  });

  it("derives inward safely near the antimeridian and high latitude", () => {
    const polarPlan = {
      ...sourcePlan,
      waypoints: [{ ...sourcePlan.waypoints[0], lat: 84.01, lng: 179.9 }],
    };
    const polar = family({
      origin: { lat: 84, lng: 179.5 },
      destination: { lat: 84, lng: -179.5 },
      anchors: [
        { lat: 84, lng: 179.5 },
        { lat: 84, lng: -179.5 },
      ],
      plan: polarPlan,
    });
    assert.ok(polar);
    const inward = deriveRouteShapingPlan(polar, polar.currentDisplacementMeters * 0.5);
    assert.ok(inward);
    assert.ok(Number.isFinite(inward.waypoints[0].lat));
    assert.ok(inward.waypoints[0].lat <= 90 && inward.waypoints[0].lat >= -90);
    assert.ok(inward.waypoints[0].lng <= 180 && inward.waypoints[0].lng >= -180);
  });

  it("enforces the physical displacement cap exactly and fails beyond it", () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    const atCap = deriveRouteShapingPlan(
      exactFamily,
      exactFamily.currentDisplacementMeters + MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS,
    );
    assert.ok(atCap);
    assert.ok(
      haversineDistanceMeters(sourcePlan.waypoints[0], atCap.waypoints[0]) <=
        MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS +
          DERIVED_MOVEMENT_NUMERICAL_EPSILON_METERS,
    );
    assert.equal(
      deriveRouteShapingPlan(
        exactFamily,
        exactFamily.currentDisplacementMeters +
          MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS +
          1,
      ),
      null,
    );
  });

  it("rejects projection-safe movement whose physical distance exceeds 2,500 metres", () => {
    const southernPlan = {
      ...sourcePlan,
      waypoints: [{ ...sourcePlan.waypoints[0], lat: -76.5, lng: 2.5 }],
    };
    const southern = family({
      origin: { lat: -75, lng: 0 },
      destination: { lat: -80, lng: 5 },
      anchors: [
        { lat: -75, lng: 0 },
        { lat: -80, lng: 5 },
      ],
      plan: southernPlan,
    });
    assert.ok(southern);
    assert.equal(
      deriveRouteShapingPlan(
        southern,
        southern.currentDisplacementMeters + MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS,
      ),
      null,
    );
    let lower = 1;
    let upper = MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS;
    let accepted = deriveRouteShapingPlan(southern, southern.currentDisplacementMeters + lower);
    for (let iteration = 0; iteration < 60; iteration += 1) {
      const midpoint = (lower + upper) / 2;
      const candidate = deriveRouteShapingPlan(
        southern,
        southern.currentDisplacementMeters + midpoint,
      );
      if (candidate) {
        lower = midpoint;
        accepted = candidate;
      } else {
        upper = midpoint;
      }
    }
    assert.ok(accepted);
    const acceptedDistance = haversineDistanceMeters(
      southern.sourcePlan.waypoints[0],
      accepted.waypoints[0],
    );
    assert.ok(acceptedDistance >= 2_499.999);
    assert.ok(
      acceptedDistance <=
        MAX_DERIVED_WAYPOINT_DISPLACEMENT_FROM_SOURCE_METERS +
          DERIVED_MOVEMENT_NUMERICAL_EPSILON_METERS,
    );
    assert.equal(
      deriveRouteShapingPlan(southern, southern.currentDisplacementMeters + upper),
      null,
    );
  });

  it("keeps structural lineage ordered and rejects malformed or unrelated families", () => {
    const base = {
      origin: { lat: 0, lng: 0 },
      destination: { lat: 0, lng: 1 },
      requiredStops: [
        { lat: 0, lng: 0.25 },
        { lat: 0, lng: 0.75 },
      ],
      anchors: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.5 },
        { lat: 0, lng: 1 },
      ],
      sourceWaypointIds: ["evidence-1", "evidence-2"],
      plan: {
        ...sourcePlan,
        waypoints: [
          sourcePlan.waypoints[0],
          { ...sourcePlan.waypoints[0], id: "other", lng: 0.7, insertionIndex: 1 },
        ],
      },
    };
    const key = planFamilyStructuralKey(base);
    assert.ok(key);
    assert.notEqual(
      key,
      planFamilyStructuralKey({ ...base, sourceWaypointIds: ["evidence-2", "evidence-1"] }),
    );
    assert.notEqual(
      key,
      planFamilyStructuralKey({ ...base, requiredStops: [...base.requiredStops].reverse() }),
    );
    assert.notEqual(key, planFamilyStructuralKey({ ...base, origin: { lat: 0.1, lng: 0 } }));
    assert.notEqual(key, planFamilyStructuralKey({ ...base, destination: { lat: 0.1, lng: 1 } }));
    assert.equal(
      planFamilyStructuralKey({ ...base, sourceWaypointIds: ["evidence-1", "evidence-1"] }),
      null,
    );
  });

  it("groups only structurally compatible request-local families", () => {
    const first = family({ familyId: "family-1" });
    const compatible = family({ familyId: "family-2" });
    assert.ok(first);
    assert.ok(compatible);
    const registry = new Map();
    assert.equal(registerRequestLocalPlanFamily(registry, first), first);
    assert.equal(registerRequestLocalPlanFamily(registry, compatible), first);
    assert.equal(registry.size, 1);

    const oppositePlan = {
      ...compatible.sourcePlan,
      waypoints: compatible.sourcePlan.waypoints.map((waypoint) => ({
        ...waypoint,
        lat: -waypoint.lat,
      })),
    };
    const unrelated = createRequestLocalCalibrationFamily({
      familyId: "family-3",
      origin: compatible.origin,
      destination: compatible.destination,
      requiredStops: compatible.requiredStops,
      anchors: compatible.anchors,
      sourceWaypointIds: compatible.sourceWaypointIds,
      plan: oppositePlan,
    });
    assert.ok(unrelated);
    assert.notEqual(unrelated.structuralKey, first.structuralKey);
    assert.equal(registerRequestLocalPlanFamily(registry, unrelated), unrelated);
    assert.equal(registry.size, 2);
  });

  it("admits only a bounded edge-safe submitted construction for synthetic-zero calibration", () => {
    const input = {
      familyId: "family-7",
      origin: { lat: 51, lng: -1 },
      destination: { lat: 51, lng: 1 },
      requiredStops: [{ lat: 51, lng: 0 }],
      anchors: [
        { lat: 51, lng: -1 },
        { lat: 51, lng: 0 },
        { lat: 51, lng: 1 },
      ],
      sourceWaypointIds: ["evidence-7"],
      plan: {
        ...sourcePlan,
        signature: "submitted-edge-plan",
        waypoints: [
          {
            ...sourcePlan.waypoints[0],
            id: "submitted-edge-waypoint",
            lat: 50.96,
            lng: 0.96,
            insertionIndex: 1,
          },
        ],
      },
    };
    assert.equal(createRequestLocalPlanFamily(input), null);
    const calibrationFamily = createRequestLocalCalibrationFamily(input);
    assert.ok(calibrationFamily);
    assert.equal(calibrationFamily.projectionPolicy, "bounded-edge-corridor");
    assert.deepEqual(calibrationFamily.sourcePlan, input.plan);
    const inward = deriveRouteShapingPlan(
      calibrationFamily,
      calibrationFamily.currentDisplacementMeters * 0.75,
    );
    assert.ok(inward);
    assert.equal(inward.waypoints.length, 1);
    assert.equal(inward.waypoints[0].insertionIndex, 1);

    assert.equal(
      createRequestLocalCalibrationFamily({
        ...input,
        plan: {
          ...input.plan,
          waypoints: [{ ...input.plan.waypoints[0], lng: 0.995 }],
        },
      }),
      null,
    );
    assert.equal(
      createRequestLocalCalibrationFamily({
        ...input,
        plan: {
          ...input.plan,
          waypoints: [{ ...input.plan.waypoints[0], lat: Number.NaN }],
        },
      }),
      null,
    );
    assert.equal(
      createRequestLocalCalibrationFamily({
        ...input,
        plan: {
          ...input.plan,
          waypoints: [{ ...input.plan.waypoints[0], insertionIndex: 2 }],
        },
      }),
      null,
    );
  });

  it("applies numerically stable inclusive conventional and calibration progress boundaries", () => {
    assert.equal(CORRIDOR_PROGRESS_COMPARISON_EPSILON, 1e-12);
    const start = { lat: 0, lng: 0 };
    const end = { lat: 0, lng: 1 };
    const inputAt = (progress: number) => {
      const interpolated = sphericalInterpolateForTest(start, end, progress);
      return {
        familyId: "family-8",
        origin: start,
        destination: end,
        requiredStops: [],
        anchors: [start, end],
        sourceWaypointIds: ["evidence-8"],
        plan: {
          ...sourcePlan,
          signature: `progress-${progress}`,
          waypoints: [
            {
              ...sourcePlan.waypoints[0],
              lat: interpolated.lat + 0.01,
              lng: interpolated.lng,
            },
          ],
        },
      };
    };
    const cases = [
      { progress: 0, ordinary: false, calibration: false },
      { progress: 0.009999, ordinary: false, calibration: false },
      { progress: 0.01, ordinary: false, calibration: true },
      { progress: 0.010001, ordinary: false, calibration: true },
      { progress: 0.049999, ordinary: false, calibration: true },
      { progress: 0.05, ordinary: true, calibration: true },
      { progress: 0.95, ordinary: true, calibration: true },
      { progress: 0.950001, ordinary: false, calibration: true },
      { progress: 0.99, ordinary: false, calibration: true },
      { progress: 0.990001, ordinary: false, calibration: false },
      { progress: 1, ordinary: false, calibration: false },
    ];
    for (const expected of cases) {
      assert.equal(
        createRequestLocalPlanFamily(inputAt(expected.progress)) != null,
        expected.ordinary,
        `ordinary progress ${expected.progress}`,
      );
      assert.equal(
        createRequestLocalCalibrationFamily(inputAt(expected.progress)) != null,
        expected.calibration,
        `calibration progress ${expected.progress}`,
      );
    }
  });

  it("rejects ambiguous calibration segments before the connected provider preflight", async () => {
    const clearanceDegrees = (MIN_ANTIPODAL_CLEARANCE_RADIANS * 180) / Math.PI;
    const inputFor = (start: { lat: number; lng: number }, end: { lat: number; lng: number }) => ({
      familyId: "family-9",
      origin: start,
      destination: end,
      requiredStops: [],
      anchors: [start, end],
      sourceWaypointIds: ["evidence-9"],
      plan: {
        ...sourcePlan,
        signature: "spherical-calibration-boundary",
        waypoints: [
          {
            ...sourcePlan.waypoints[0],
            lat: 1,
            lng: 90,
          },
        ],
      },
    });
    const rejectedSegments = [
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0 },
      ],
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 },
      ],
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 179.999999 },
      ],
      [
        { lat: 0, lng: 179.999999 },
        { lat: 0, lng: 0 },
      ],
      [
        { lat: 10, lng: 0 },
        { lat: -10, lng: 179.999999 },
      ],
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 - clearanceDegrees },
      ],
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 - clearanceDegrees / 2 },
      ],
    ] as const;
    for (const [start, end] of rejectedSegments)
      assert.equal(createRequestLocalCalibrationFamily(inputFor(start, end)), null);

    const clearlySafeEnd = { lat: 0, lng: 180 - clearanceDegrees * 4 };
    assert.ok(createRequestLocalCalibrationFamily(inputFor({ lat: 0, lng: 0 }, clearlySafeEnd)));

    let providerRequests = 0;
    const ambiguousFamily = createRequestLocalCalibrationFamily(
      inputFor({ lat: 0, lng: 0 }, { lat: 0, lng: 179.999999 }),
    );
    if (ambiguousFamily)
      await executeDerivedRouteRequest({
        family: ambiguousFamily,
        targetDisplacementMeters: ambiguousFamily.currentDisplacementMeters * 0.75,
        request: async () => {
          providerRequests += 1;
          return "unexpected";
        },
        evaluate: () => null,
      });
    assert.equal(ambiguousFamily, null);
    assert.equal(providerRequests, 0);
  });

  it("fails closed for ambiguous, polar, invalid and topology-crossing derivations", () => {
    assert.equal(
      family({ plan: { ...sourcePlan, waypoints: [{ ...sourcePlan.waypoints[0], lat: 0 }] } }),
      null,
    );
    assert.equal(
      family({
        origin: { lat: 89.9999, lng: 0 },
        destination: { lat: 89.9999, lng: 1 },
        anchors: [
          { lat: 89.9999, lng: 0 },
          { lat: 89.9999, lng: 1 },
        ],
        plan: { ...sourcePlan, waypoints: [{ ...sourcePlan.waypoints[0], lat: 89.9998 }] },
      }),
      null,
    );
    assert.equal(family({ destination: { lat: Number.NaN, lng: 1 } }), null);
    assert.equal(
      family({ plan: { ...sourcePlan, waypoints: [{ ...sourcePlan.waypoints[0], lng: 0.01 }] } }),
      null,
    );
  });

  it("derives safely across the dateline and normalises longitude", () => {
    const dateline = family({
      origin: { lat: 10, lng: 179.5 },
      destination: { lat: 10, lng: -179.5 },
      anchors: [
        { lat: 10, lng: 179.5 },
        { lat: 10, lng: -179.5 },
      ],
      plan: {
        ...sourcePlan,
        waypoints: [{ ...sourcePlan.waypoints[0], lat: 10.01, lng: 179.9 }],
      },
    });
    assert.ok(dateline);
    const derived = deriveRouteShapingPlan(dateline, dateline.currentDisplacementMeters + 500);
    assert.ok(derived);
    assert.ok(derived.waypoints[0].lng >= -180 && derived.waypoints[0].lng <= 180);

    const westbound = family({
      origin: { lat: 10, lng: -179.5 },
      destination: { lat: 10, lng: 179.5 },
      anchors: [
        { lat: 10, lng: -179.5 },
        { lat: 10, lng: 179.5 },
      ],
      plan: {
        ...sourcePlan,
        waypoints: [{ ...sourcePlan.waypoints[0], lat: 10.01, lng: -179.9 }],
      },
    });
    assert.ok(westbound);
    const westboundDerived = deriveRouteShapingPlan(
      westbound,
      westbound.currentDisplacementMeters + 500,
    );
    assert.ok(westboundDerived);
    assert.ok(
      westboundDerived.waypoints[0].lng >= -180 && westboundDerived.waypoints[0].lng <= 180,
    );
  });

  it("supports bounded northern and southern high-latitude derivation", () => {
    for (const latitude of [65, -65]) {
      const highLatitude = family({
        origin: { lat: latitude, lng: 0 },
        destination: { lat: latitude, lng: 2 },
        anchors: [
          { lat: latitude, lng: 0 },
          { lat: latitude, lng: 2 },
        ],
        plan: {
          ...sourcePlan,
          waypoints: [{ ...sourcePlan.waypoints[0], lat: latitude + 0.01, lng: 1 }],
        },
      });
      assert.ok(highLatitude);
      const derived = deriveRouteShapingPlan(
        highLatitude,
        highLatitude.currentDisplacementMeters + 500,
      );
      assert.ok(derived);
      assert.ok(
        haversineDistanceMeters(highLatitude.sourcePlan.waypoints[0], derived.waypoints[0]) < 501,
      );
    }
  });

  it("counts only actual requests at the Production-used derived provider boundary", async () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    let providerCalls = 0;
    const noDerivation = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters,
      request: async () => {
        providerCalls += 1;
        return { durationSeconds: 1 };
      },
      evaluate: () => observation("never", 0, 0),
    });
    assert.equal(noDerivation.providerRequested, false);
    assert.equal(providerCalls, 0);

    const collision = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters * 0.5,
      isEffectiveCollision: () => true,
      request: async () => {
        providerCalls += 1;
        return { durationSeconds: 1 };
      },
      evaluate: () => observation("never", 0, 0),
    });
    assert.deepEqual(collision, {
      status: "EFFECTIVE_COLLISION",
      providerRequested: false,
      observation: null,
    });
    assert.equal(providerCalls, 0);

    const requested = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters + 500,
      request: async (plan) => {
        providerCalls += 1;
        assert.notEqual(plan.waypoints[0].lat, sourcePlan.waypoints[0].lat);
        return { durationSeconds: 26.2 * 60 };
      },
      evaluate: (_plan, result) =>
        result.status === "fulfilled" ? observation("refined", 26.2, 1_600) : null,
    });
    assert.equal(requested.providerRequested, true);
    assert.equal(requested.observation?.actualAddedSeconds, 26.2 * 60);
    assert.equal(providerCalls, 1);

    const responseRejected = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters + 550,
      request: async () => {
        providerCalls += 1;
        return { durationSeconds: Number.NaN };
      },
      evaluate: () => null,
    });
    assert.deepEqual(responseRejected, {
      status: "PROVIDER_RESPONSE_REJECTED",
      providerRequested: true,
      observation: null,
    });

    const rejected = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters + 600,
      request: async () => {
        providerCalls += 1;
        throw new Error("provider failed");
      },
      evaluate: (_plan, result) => {
        assert.equal(result.status, "rejected");
        return null;
      },
    });
    assert.equal(rejected.providerRequested, true);
    assert.equal(providerCalls, 3);

    for (const failure of [
      new DOMException("timed out", "AbortError"),
      new Error("provider rejected"),
    ]) {
      const providerFailureResult: {
        status: string;
        providerRequested: boolean;
        observation: null;
      } = await executeDerivedRouteRequest({
        family: exactFamily,
        targetDisplacementMeters: exactFamily.currentDisplacementMeters + 700,
        request: async () => {
          throw failure;
        },
        evaluate: () => null,
      });
      assert.equal(providerFailureResult.status, "PROVIDER_REQUEST_FAILED");
    }

    const evaluationFailure = await executeDerivedRouteRequest({
      family: exactFamily,
      targetDisplacementMeters: exactFamily.currentDisplacementMeters + 800,
      request: async () => ({ durationSeconds: 1_572 }),
      evaluate: () => {
        throw new Error("private evaluator detail");
      },
    });
    assert.deepEqual(evaluationFailure, {
      status: "PROVIDER_EVALUATION_FAILED",
      providerRequested: true,
      observation: null,
    });
  });

  it("records a provider rejection as one attempted execution and stops", async () => {
    let calls = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 60,
      attemptsAlreadyUsed: 4,
      observations: [observation("lower", 18, 1_000)],
      maximumConstructionValue: 2_000,
      construct: async () => {
        calls += 1;
        return { status: "PROVIDER_REQUEST_FAILED" };
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.attempted, true);
    assert.equal(result.executions.length, 1);
    assert.equal(result.executions[0].providerResult, "PROVIDER_REQUEST_FAILED");
    assert.equal(result.executions[0].observation, null);
    assert.equal(result.stopReason, "PROVIDER_REQUEST_FAILED");
    assert.deepEqual(result.stateCounts, {
      safeConstructionsProduced: 1,
      providerRequestsStarted: 1,
      providerResponsesReturned: 0,
      providerRequestsFailed: 1,
      providerResponsesEvaluated: 0,
    });

    const evaluatorFailed = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 60,
      attemptsAlreadyUsed: 4,
      observations: [observation("lower", 18, 1_000)],
      maximumConstructionValue: 2_000,
      construct: async () => ({ status: "PROVIDER_EVALUATION_FAILED" }),
    });
    assert.equal(evaluatorFailed.stopReason, "PROVIDER_EVALUATION_FAILED");
    assert.deepEqual(evaluatorFailed.stateCounts, {
      safeConstructionsProduced: 1,
      providerRequestsStarted: 1,
      providerResponsesReturned: 1,
      providerRequestsFailed: 0,
      providerResponsesEvaluated: 0,
    });

    const responseRejected = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 60,
      attemptsAlreadyUsed: 4,
      observations: [observation("lower", 18, 1_000)],
      maximumConstructionValue: 2_000,
      construct: async () => ({ status: "PROVIDER_RESPONSE_REJECTED" }),
    });
    assert.equal(responseRejected.stopReason, "PROVIDER_RESPONSE_REJECTED");
    assert.deepEqual(responseRejected.stateCounts, {
      safeConstructionsProduced: 1,
      providerRequestsStarted: 1,
      providerResponsesReturned: 1,
      providerRequestsFailed: 0,
      providerResponsesEvaluated: 1,
    });
  });

  it("executes derived provider geometry through Production evaluation and existing selection", async () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baseline = computed([start, end], 3_600, 111_000);
    const ordinary = computed([start, { lat: 0.01, lng: 0.5 }, end], 3_600 + 18.1 * 60, 114_000);
    const evidencePlaces = [
      ["woods", "nature_preserve"],
      ["historical_place", "museum"],
      ["scenic_spot", "observation_deck"],
      ["beach", "marina"],
      ["wildlife_refuge", "wildlife_park"],
      ["farmers_market", "locality"],
    ].map(([primaryType, secondaryType], index) => ({
      id: `verified-near-route-${index}`,
      lat: 0.009 + index * 0.0001,
      lng: 0.75,
      primaryType,
      types: [primaryType, secondaryType, "woods"],
      displayName: `Verified place ${index}`,
    }));
    const candidates: RouteCandidateForFinalScoring[] = [
      {
        candidateId: "baseline-0",
        explorationStage: null,
        directions: baseline,
        source: "fastest",
        selectedWaypointReason: null,
        intendedAddedMinutes: null,
        constructionTargetMinutes: null,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: true,
      },
      {
        candidateId: "ordinary-lower",
        explorationStage: 1,
        directions: ordinary,
        source: "scenik",
        selectedWaypointReason: "Verified woodland",
        intendedAddedMinutes: null,
        constructionTargetMinutes: null,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: true,
      },
    ];
    let providerCalls = 4;
    let providerDirections: ComputedDirections | null = null;
    const orchestration = await orchestrateDurationRefinement({
      candidates,
      relatedCandidates: [{ candidateId: "ordinary-lower", family: exactFamily }],
      evidencePlaces,
      start,
      end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 30,
      requiredStopCount: 0,
      attemptsAlreadyUsed: 4,
      maximumConstructionValue: exactFamily.currentDisplacementMeters + 1_000,
      explorationStage: 2,
      request: (plan) => ({
        candidateId: "duration-refinement-2",
        expectedAnchors: [start, ...plan.waypoints, end],
        response: (async () => {
          providerCalls += 1;
          assert.equal(providerCalls, 5);
          assert.notEqual(plan.waypoints[0].lat, exactFamily.sourcePlan.waypoints[0].lat);
          providerDirections = computed(
            [start, plan.waypoints[0], { lat: 0.009, lng: 0.75 }, end],
            3_600 + 27 * 60,
            118_000,
          );
          return providerDirections;
        })(),
      }),
    });
    assert.equal(orchestration.initialPass.selection.timeTargetOutcome, "MEANINGFUL_FALLBACK");
    assert.equal(orchestration.initialPass.selection.selected.candidateId, "ordinary-lower");
    assert.equal(orchestration.controllerInvocations, 1);
    assert.equal(orchestration.controller.executions.length, 1);
    assert.equal(orchestration.controller.executions[0].parentCandidateId, "ordinary-lower");
    assert.equal(orchestration.controller.executions[0].strategy, "BOUNDED_EXPANSION");
    assert.equal(orchestration.controller.stateCounts.providerRequestsStarted, 1);
    assert.equal(orchestration.controller.stateCounts.providerResponsesEvaluated, 1);
    assert.equal(orchestration.controller.stopReason, "TARGET_REACHED");
    assert.ok(providerDirections);
    assert.equal(candidates.length, 3);
    assert.deepEqual(candidates[2].refinementLineage, {
      parentCandidateId: "ordinary-lower",
      familyId: exactFamily.familyId,
      attemptNumber: 1,
    });
    assert.equal(candidates[2].scenicWaypoints.length, 0);
    assert.deepEqual(
      candidates[2].evidenceAssociationWaypoints?.map(({ id }) => id),
      exactFamily.sourcePlan.waypoints.map(({ id }) => id),
    );
    const finalPass = orchestration.finalPass;
    const refined = finalPass.scoredCandidates.find(
      (candidate) => candidate.candidateId === "duration-refinement-2",
    );
    assert.ok(refined);
    assert.equal(refined.directions, providerDirections);
    assert.equal(refined.evidenceAssociation.evidenceMatchedThroughWaypoints, 0);
    assert.equal(refined.evidenceAssociation.evidenceMatchedToGeometry, 6);
    assert.equal(refined.scoreResult.total, 78);
    assert.equal(refined.durationTargetClassification, "TARGET_BAND");
    const after = finalPass.selection;
    assert.equal(after.selected.candidateId, "duration-refinement-2");
    assert.equal(after.timeTargetOutcome, "TARGET_MET");
    assert.equal(
      orchestration.finalPassWithoutRecordedCandidates.selection.timeTargetOutcome,
      "MEANINGFUL_FALLBACK",
    );
  });

  it("keeps family-null observations out of executable refinement selection", async () => {
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baseline = computed([start, end], 3_600, 111_000);
    let requests = 0;
    const orchestration = await orchestrateDurationRefinement({
      candidates: [
        {
          candidateId: "baseline-0",
          explorationStage: null,
          directions: baseline,
          source: "fastest",
          selectedWaypointReason: null,
          intendedAddedMinutes: null,
          constructionTargetMinutes: null,
          durationTargetClassification: null,
          scenicWaypoints: [],
          routeShapeEligible: true,
        },
      ],
      relatedCandidates: [],
      existingObservations: [
        observation("familyless-upper", 130, 40_000, {
          relatedPlanKey: "submitted-familyless-upper",
          withinBudget: false,
        }),
      ],
      evidencePlaces: [],
      start,
      end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 120,
      requiredStopCount: 0,
      attemptsAlreadyUsed: 4,
      maximumConstructionValue: 70_000,
      explorationStage: 3,
      request: () => {
        requests += 1;
        throw new Error("FAMILY_NULL_REQUEST_MUST_NOT_START");
      },
    });
    assert.equal(requests, 0);
    assert.equal(orchestration.controller.attempted, false);
    assert.equal(orchestration.controller.stopReason, "NO_SAFE_CALIBRATION_UPPER");
    assert.notEqual(orchestration.controller.stopReason, "NO_RELATED_PLAN_FAMILY");
    assert.equal(orchestration.finalPass.selection.selected.candidateId, "baseline-0");
  });

  it("scores and selects all three live-shaped quality cases from response geometry", () => {
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baselineSeconds = 20_000;
    const route = (id: string, index: number, addedMinutes: number, latitude: number) => {
      const directions = computed(
        [start, { lat: latitude, lng: 0.5 }, end],
        baselineSeconds + addedMinutes * 60,
        latitude < 0 ? 115_000 : 116_000,
      );
      return {
        candidateId: id,
        explorationStage: index,
        directions,
        source: "scenik" as const,
        selectedWaypointReason: null,
        intendedAddedMinutes: addedMinutes,
        constructionTargetMinutes: addedMinutes,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: evaluateRouteCoherence(directions.encodedPolyline).routeShapeEligible,
      };
    };
    const baseline = {
      ...route("baseline-0", 0, 0, 0),
      source: "fastest" as const,
      routeShapeEligible: true,
    };
    const evidenceAt = (latitude: number, count: number, prefix: string) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${index}`,
        lat: latitude,
        lng: 0.5,
        primaryType: index <= 2 ? "woods" : "farmers_market",
        types:
          index === 0
            ? ["woods", "museum", "scenic_spot", "tourist_attraction"]
            : index <= 2
              ? ["woods"]
              : ["farmers_market"],
      }));
    const run = (
      allowance: number,
      candidates: RouteCandidateForFinalScoring[],
      evidencePlaces: ReturnType<typeof evidenceAt>,
    ) =>
      scoreAndSelectRouteCandidateCollection({
        candidates,
        evidencePlaces,
        start,
        end,
        mood: "Peaceful",
        theme: "Forest",
        requestedExtraMinutes: allowance,
        requiredStopCount: 0,
      });

    const firstResponse = route("live-65-one", 1, 46, 0.1);
    const first = run(65, [baseline, firstResponse], evidenceAt(0.1, 1, "one"));
    const firstCandidate = first.scoredCandidates.find(
      ({ candidateId }) => candidateId === "live-65-one",
    );
    assert.ok(firstCandidate);
    const firstDiagnostic = candidateSelectionDiagnostics(
      first.scoredCandidates,
      first.selection,
      65,
    ).find(({ candidateId }) => candidateId === "live-65-one");
    assert.ok(firstDiagnostic);
    assert.equal(first.selection.selected.candidateId, firstCandidate.candidateId);
    assert.equal(firstCandidate.directions, firstResponse.directions);
    assert.equal(firstCandidate.directions.durationSeconds, baselineSeconds + 46 * 60);
    assert.equal(firstCandidate.score, 44);
    assert.equal(firstCandidate.evidenceAssociation.evidenceMatchedToGeometry, 1);
    assert.equal(firstCandidate.evidenceAssociation.evidenceMatchedThroughWaypoints, 0);
    assert.equal(firstDiagnostic.eligible, true);
    assert.equal(firstDiagnostic.duplicate, false);
    assert.equal(firstCandidate.routeShapeEligible, true);
    assert.ok(
      firstCandidate.directions.durationSeconds <=
        maximumAllowedDurationSeconds(baselineSeconds, 65),
    );
    assert.equal(firstDiagnostic.evidenceStrength, 4);
    assert.equal(firstDiagnostic.timeCommitmentEligible, true);
    assert.equal(firstDiagnostic.preferredQualityEligible, false);
    assert.equal(firstDiagnostic.selectionReason, "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
    assert.equal(
      first.scoredCandidates.some(({ originalIndex, score }) => originalIndex !== 0 && score >= 50),
      false,
    );

    const secondTargetResponse = route("live-65-target", 1, 61.7, 0.1);
    const secondQualityResponse = route("live-65-quality", 2, 41.8, -0.1);
    const second = run(
      65,
      [baseline, secondTargetResponse, secondQualityResponse],
      [...evidenceAt(0.1, 1, "weak"), ...evidenceAt(-0.1, 4, "quality")],
    );
    const secondTarget = second.scoredCandidates.find(
      ({ candidateId }) => candidateId === "live-65-target",
    );
    const secondQuality = second.scoredCandidates.find(
      ({ candidateId }) => candidateId === "live-65-quality",
    );
    assert.ok(secondTarget && secondQuality);
    assert.equal(secondTarget.score, 44);
    assert.equal(secondQuality.score, 59);
    assert.equal(secondQuality.directions, secondQualityResponse.directions);
    assert.equal(secondQuality.directions.durationSeconds, baselineSeconds + 41.8 * 60);
    assert.deepEqual(secondQuality.evidence, {
      natural: 3,
      historic: 0,
      cultural: 1,
      coastal: 0,
      viewpoint: 1,
      wildlife: 0,
      food: 1,
      otherPoi: 1,
    });
    assert.equal(second.selection.selected.candidateId, "live-65-target");

    const thirdTargetResponse = route("live-120-target", 1, 82, 0.1);
    const thirdQualityResponse = route("live-120-quality", 2, 42, -0.1);
    const third = run(
      120,
      [baseline, thirdTargetResponse, thirdQualityResponse],
      [...evidenceAt(0.1, 1, "weak-120"), ...evidenceAt(-0.1, 3, "quality-120")],
    );
    const thirdTarget = third.scoredCandidates.find(
      ({ candidateId }) => candidateId === "live-120-target",
    );
    const thirdQuality = third.scoredCandidates.find(
      ({ candidateId }) => candidateId === "live-120-quality",
    );
    assert.ok(thirdTarget && thirdQuality);
    assert.equal(thirdTarget.score, 44);
    assert.equal(thirdQuality.score, 57);
    assert.equal(thirdQuality.directions, thirdQualityResponse.directions);
    assert.equal(thirdQuality.directions.durationSeconds, baselineSeconds + 42 * 60);
    assert.equal(third.selection.selected.candidateId, "live-120-target");
  });

  it("executes the captured +30 downward fixture through Production recording and selection", async () => {
    const exactFamily = family();
    assert.ok(exactFamily);
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baseline = computed([start, end], 3_600, 111_000);
    const candidates: RouteCandidateForFinalScoring[] = [
      {
        candidateId: "baseline-0",
        explorationStage: null,
        directions: baseline,
        source: "fastest",
        selectedWaypointReason: null,
        intendedAddedMinutes: null,
        constructionTargetMinutes: null,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: true,
      },
    ];
    const evidencePlaces = [
      "woods",
      "historical_place",
      "scenic_spot",
      "beach",
      "wildlife_refuge",
      "farmers_market",
    ].map((primaryType, index) => ({
      id: `verified-downward-${index}`,
      lat: 0.009 + index * 0.0001,
      lng: 0.75,
      primaryType,
      types: [primaryType, "woods", "nature_preserve"],
      displayName: `Verified downward evidence ${index}`,
    }));
    const existingObservations = [
      observation("target-15-spur", 33.5, exactFamily.currentDisplacementMeters * 0.6, {
        relatedPlanKey: exactFamily.familyId,
        withinBudget: false,
        routeShapeEligible: false,
        calibrationSafe: false,
      }),
      observation("target-23-spur", 37.7, exactFamily.currentDisplacementMeters * 0.8, {
        relatedPlanKey: exactFamily.familyId,
        withinBudget: false,
        routeShapeEligible: false,
        calibrationSafe: false,
      }),
      observation("target-27-upper", 97.7, exactFamily.currentDisplacementMeters, {
        relatedPlanKey: exactFamily.familyId,
        withinBudget: false,
        qualityEligible: false,
      }),
    ];
    const constructionRatios: number[] = [];
    let calls = 3;
    let selectedGeometry = "";
    const result = await orchestrateDurationRefinement({
      candidates,
      relatedCandidates: [{ candidateId: "target-27-upper", family: exactFamily }],
      existingObservations,
      evidencePlaces,
      start,
      end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 30,
      requiredStopCount: 0,
      attemptsAlreadyUsed: 3,
      maximumConstructionValue: 70_000,
      explorationStage: 2,
      request: (plan) => {
        calls += 1;
        constructionRatios.push(plan.estimatedDetourMeters / exactFamily.currentDisplacementMeters);
        const addedSeconds = calls === 4 ? 35 * 60 : 27 * 60;
        const directions = computed(
          [start, plan.waypoints[0], { lat: 0.009, lng: 0.75 }, end],
          baseline.durationSeconds + addedSeconds,
          118_000,
        );
        if (addedSeconds === 27 * 60) selectedGeometry = directions.encodedPolyline;
        return {
          candidateId: `duration-refinement-${calls - 3}`,
          expectedAnchors: [start, plan.waypoints[0], end],
          response: Promise.resolve(directions),
        };
      },
    });
    assert.equal(calls, 5);
    assert.ok(Math.abs(constructionRatios[0] - 27 / 97.7) < 0.001);
    assert.ok(constructionRatios[1] < constructionRatios[0]);
    assert.equal(result.controller.stopReason, "TARGET_REACHED");
    assert.equal(result.controller.stateCounts.providerRequestsStarted, 2);
    assert.equal(result.finalPass.selection.selected.candidateId, "duration-refinement-2");
    assert.equal(result.finalPass.selection.selected.directions.encodedPolyline, selectedGeometry);
    assert.equal(result.finalPass.selection.timeTargetOutcome, "TARGET_MET");
    const selected = result.finalPass.scoredCandidates.find(
      (candidate) => candidate.candidateId === "duration-refinement-2",
    );
    assert.ok(selected);
    assert.ok(selected.scoreResult.total >= 60);
    assert.equal(selected.evidenceAssociation.evidenceMatchedThroughWaypoints, 0);
    assert.equal(selected.evidenceAssociation.evidenceMatchedToGeometry, 6);
    assert.equal(
      candidates.some((candidate) => candidate.candidateId === "duration-refinement-1"),
      false,
    );
    assert.deepEqual(candidates.at(-1)?.refinementLineage, {
      parentCandidateId: "duration-refinement-1",
      familyId: exactFamily.familyId,
      attemptNumber: 2,
    });
  });

  it("classifies full-chain provider failures and the one-second boundary", async () => {
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const evidencePlaces = Array.from({ length: 6 }, (_, index) => ({
      id: `verified-near-route-${index}`,
      lat: 0.009 + index * 0.0001,
      lng: 0.75,
      primaryType: "woods",
      types: ["woods", "nature_preserve"],
      displayName: `Verified place ${index}`,
    }));
    const run = async (response: () => Promise<ComputedDirections>) => {
      const exactFamily = family();
      assert.ok(exactFamily);
      const baseline = computed([start, end], 3_600, 111_000);
      const candidates: RouteCandidateForFinalScoring[] = [
        {
          candidateId: "baseline-0",
          explorationStage: null,
          directions: baseline,
          source: "fastest",
          selectedWaypointReason: null,
          intendedAddedMinutes: null,
          constructionTargetMinutes: null,
          durationTargetClassification: null,
          scenicWaypoints: [],
          routeShapeEligible: true,
        },
        {
          candidateId: "ordinary-lower",
          explorationStage: 1,
          directions: computed(
            [start, exactFamily.sourcePlan.waypoints[0], end],
            3_600 + 18.1 * 60,
            114_000,
          ),
          source: "scenik",
          selectedWaypointReason: "Verified woodland",
          intendedAddedMinutes: null,
          constructionTargetMinutes: null,
          durationTargetClassification: null,
          scenicWaypoints: [],
          routeShapeEligible: true,
        },
      ];
      const result = await orchestrateDurationRefinement({
        candidates,
        relatedCandidates: [{ candidateId: "ordinary-lower", family: exactFamily }],
        evidencePlaces,
        start,
        end,
        mood: "Peaceful",
        theme: "Forest",
        requestedExtraMinutes: 30,
        requiredStopCount: 0,
        attemptsAlreadyUsed: 5,
        maximumConstructionValue: exactFamily.currentDisplacementMeters + 1_000,
        explorationStage: 2,
        request: () => ({ candidateId: "duration-refinement-failure", response: response() }),
      });
      return { result, candidates, baseline };
    };

    const rejected = await run(async () => {
      throw new Error("provider rejected");
    });
    assert.equal(rejected.result.controller.stopReason, "PROVIDER_REQUEST_FAILED");
    assert.equal(rejected.result.controller.stateCounts.providerRequestsFailed, 1);
    assert.equal(rejected.result.finalPass.selection.timeTargetOutcome, "MEANINGFUL_FALLBACK");

    const unusable = await run(async () =>
      computed([start, { lat: 0.01, lng: 0.5 }, end], Number.NaN, 118_000),
    );
    assert.equal(unusable.result.controller.stopReason, "PROVIDER_RESPONSE_REJECTED");
    assert.equal(unusable.result.controller.stateCounts.providerResponsesEvaluated, 1);
    assert.equal(unusable.candidates.length, 2);
    assert.equal(unusable.result.finalPass.selection.timeTargetOutcome, "MEANINGFUL_FALLBACK");

    const evaluationFailed = await run(async () => {
      const directions = computed([start, { lat: 0.01, lng: 0.5 }, end], 5_100, 118_000);
      Object.defineProperty(directions, "durationSeconds", {
        get() {
          throw new Error("private evaluator detail");
        },
      });
      return directions;
    });
    assert.equal(evaluationFailed.result.controller.stopReason, "PROVIDER_EVALUATION_FAILED");
    assert.equal(evaluationFailed.result.controller.stateCounts.providerResponsesEvaluated, 0);

    const boundary = await run(async () =>
      computed([start, { lat: 0.006, lng: 0.68 }, end], 3_600 + 30 * 60 * 0.75 - 1, 117_000),
    );
    const recorded = boundary.candidates.find(
      ({ candidateId }) => candidateId === "duration-refinement-failure",
    );
    assert.ok(recorded);
    assert.equal(recorded.durationTargetClassification, "MODERATE_UNDERSHOOT");
    assert.ok(boundary.result.controller.executions[0].observation);
    assert.equal(boundary.result.controller.reachedTargetBand, false);
    assert.equal(boundary.result.finalPass.selection.timeTargetOutcome, "MEANINGFUL_FALLBACK");
  });

  function recordConnectedNegative(directions: ComputedDirections) {
    const exactFamily = family();
    assert.ok(exactFamily);
    const shapingPlan = deriveRouteShapingPlan(
      exactFamily,
      exactFamily.currentDisplacementMeters + 500,
    );
    assert.ok(shapingPlan);
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const baseline = computed([start, end], 3_600, 111_000);
    const candidates: RouteCandidateForFinalScoring[] = [
      {
        candidateId: "baseline-0",
        explorationStage: null,
        directions: baseline,
        source: "fastest",
        selectedWaypointReason: null,
        intendedAddedMinutes: null,
        constructionTargetMinutes: null,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: true,
      },
    ];
    const recorded = recordRefinedProviderCandidate({
      candidates,
      candidateId: "duration-refinement-negative",
      parentCandidateId: "baseline-0",
      familyId: exactFamily.familyId,
      attemptNumber: 1,
      explorationStage: 2,
      directions,
      shapingPlan,
      evidencePlaces: [],
      start,
      end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 30,
      requiredStopCount: 0,
      intendedAddedMinutes: 27,
      constructionTargetMinutes: 27,
    });
    return { candidates, recorded, baseline, shapingPlan, start, end };
  }

  it("rejects a duplicate parent route through the Production recorder", () => {
    const fixture = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        3_600,
        111_000,
      ),
    );
    const duplicate = recordConnectedNegative(fixture.baseline);
    assert.equal(duplicate.recorded.evaluation.meaningfullyDifferent, false);
    assert.equal(duplicate.candidates.length, 1);
  });

  it("rejects returned geometry that violates the submitted anchor order", () => {
    const start = { lat: 0, lng: 0, formatted: "Start" };
    const required = { lat: 0, lng: 0.3 };
    const end = { lat: 0, lng: 1, formatted: "End" };
    const candidates: RouteCandidateForFinalScoring[] = [
      {
        candidateId: "baseline",
        explorationStage: null,
        directions: computed([start, required, end], 3_600, 111_000),
        source: "fastest",
        selectedWaypointReason: null,
        intendedAddedMinutes: null,
        constructionTargetMinutes: null,
        durationTargetClassification: null,
        scenicWaypoints: [],
        routeShapeEligible: true,
      },
    ];
    const reversed = recordRefinedProviderCandidate({
      candidates,
      candidateId: "invalid-order",
      parentCandidateId: "parent",
      familyId: "family",
      attemptNumber: 1,
      explorationStage: 1,
      directions: computed([start, required, sourcePlan.waypoints[0], end], 4_800, 120_000),
      shapingPlan: sourcePlan,
      evidencePlaces: [],
      start,
      end,
      mood: "",
      theme: "",
      requestedExtraMinutes: 30,
      requiredStopCount: 1,
      expectedAnchors: [start, sourcePlan.waypoints[0], required, end],
      intendedAddedMinutes: 27,
      constructionTargetMinutes: 27,
    });
    assert.equal(reversed.inserted, false);
    assert.equal(reversed.evaluation.routeShape.routeShapeRejectionReason, "ANCHOR_ORDER_INVALID");
    assert.equal(candidates.length, 1);
  });

  it("rejects a reversed-equivalent parent route through the Production recorder", () => {
    const fixture = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        3_600,
        111_000,
      ),
    );
    const reversed = recordConnectedNegative({
      ...fixture.baseline,
      encodedPolyline: encode([fixture.end, fixture.start]),
      steps: [...fixture.baseline.steps].reverse(),
    });
    assert.equal(reversed.recorded.inserted, false);
  });

  it("rejects an over-budget provider route through the Production recorder", () => {
    const fixture = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        3_600,
        111_000,
      ),
    );
    const overBudget = recordConnectedNegative(
      computed([fixture.start, fixture.shapingPlan.waypoints[0], fixture.end], 5_401, 118_000),
    );
    assert.equal(overBudget.recorded.evaluation.withinBudget, false);
    assert.equal(overBudget.candidates.length, 1);
  });

  it("rejects malformed duration with otherwise valid geometry", () => {
    const malformed = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0.01, lng: 0.5 },
          { lat: 0, lng: 1 },
        ],
        Number.NaN,
        118_000,
      ),
    );
    assert.equal(malformed.recorded.evaluation.withinBudget, false);
    assert.equal(malformed.candidates.length, 1);
  });

  it("rejects malformed geometry with otherwise valid duration", () => {
    const malformed = recordConnectedNegative({
      ...computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0.01, lng: 0.5 },
          { lat: 0, lng: 1 },
        ],
        5_100,
        118_000,
      ),
      encodedPolyline: "malformed",
    });
    assert.equal(malformed.recorded.evaluation.routeShape.routeShapeEligible, false);
    assert.equal(malformed.candidates.length, 1);
  });

  it("rejects valid provider metrics when coherence evaluation fails", () => {
    const incoherent = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 0.45 },
          { lat: 0, lng: 0 },
          { lat: 0.02, lng: 0.5 },
          { lat: 0, lng: 1 },
        ],
        5_100,
        180_000,
      ),
    );
    assert.equal(incoherent.recorded.evaluation.withinBudget, true);
    assert.equal(incoherent.recorded.evaluation.routeShape.routeShapeEligible, false);
    assert.equal(incoherent.candidates.length, 1);
  });

  it("calculates zero associated evidence for an evidence-free route", () => {
    const fixture = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        3_600,
        111_000,
      ),
    );
    const evidenceFree = recordConnectedNegative(
      computed(
        [fixture.start, fixture.shapingPlan.waypoints[0], { lat: 0.01, lng: 0.8 }, fixture.end],
        5_100,
        118_000,
      ),
    );
    assert.equal(evidenceFree.recorded.inserted, true);
    const finalPass = scoreAndSelectRouteCandidateCollection({
      candidates: evidenceFree.candidates,
      evidencePlaces: [],
      start: fixture.start,
      end: fixture.end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 30,
      requiredStopCount: 0,
    });
    const refined = finalPass.scoredCandidates.find(
      (candidate) => candidate.candidateId === "duration-refinement-negative",
    );
    assert.ok(refined);
    assert.equal(refined.evidenceAssociation.evidenceMatchedToGeometry, 0);
    assert.equal(refined.evidenceAssociation.evidenceMatchedThroughWaypoints, 0);
    assert.equal(
      evidenceFree.candidates[1].evidenceAssociationWaypoints?.[0]?.id,
      fixture.shapingPlan.waypoints[0].id,
    );
  });

  it("keeps a naturally calculated sub-60 route out of final selection", () => {
    const fixture = recordConnectedNegative(
      computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 1 },
        ],
        3_600,
        111_000,
      ),
    );
    const subSixty = recordConnectedNegative(
      computed(
        [fixture.start, fixture.shapingPlan.waypoints[0], { lat: 0.01, lng: 0.8 }, fixture.end],
        5_100,
        118_000,
      ),
    );
    const finalPass = scoreAndSelectRouteCandidateCollection({
      candidates: subSixty.candidates,
      evidencePlaces: [],
      start: fixture.start,
      end: fixture.end,
      mood: "Peaceful",
      theme: "Forest",
      requestedExtraMinutes: 30,
      requiredStopCount: 0,
    });
    const refined = finalPass.scoredCandidates.find(
      (candidate) => candidate.candidateId === "duration-refinement-negative",
    );
    assert.ok(refined);
    assert.ok(refined.scoreResult.total < 60);
    assert.equal(finalPass.selection.selected.candidateId, "baseline-0");
  });

  it("covers allowance, baseline, utilisation and expansion boundaries without non-finite targets", async () => {
    for (const requestedExtraMinutes of [0, 1, 5, 15, 30, 31, 70, 120]) {
      for (const baselineDurationMinutes of [0, 0.5, 1, 10, 60, 360, -1, Number.NaN, Infinity]) {
        const targets: number[] = [];
        const result = await runBoundedDurationRefinement({
          requestedExtraMinutes,
          baselineDurationMinutes,
          attemptsAlreadyUsed: 5,
          observations: [observation("lower", Math.max(0.1, requestedExtraMinutes * 0.5), 1_000)],
          maximumConstructionValue: 2_000,
          construct: async (input) => {
            targets.push(input.constructionValue);
            return evaluated(
              observation("result", requestedExtraMinutes * 0.75, input.constructionValue),
            );
          },
        });
        assert.ok(result.executions.length <= 1);
        assert.ok(targets.every((target) => Number.isFinite(target) && target > 0));
      }
    }
    for (const utilisation of [0.75, 0.9 - 1e-6, 0.9, 0.9 + 1e-6, 1, 1 + 1e-6]) {
      const calls: number[] = [];
      await runBoundedDurationRefinement({
        requestedExtraMinutes: 30,
        baselineDurationMinutes: 60,
        attemptsAlreadyUsed: 5,
        observations: [
          observation("candidate", 30 * utilisation, 1_000, { withinBudget: utilisation <= 1 }),
        ],
        maximumConstructionValue: 1_600,
        construct: async (input) => {
          calls.push(input.constructionValue);
          return { status: "NO_SAFE_CONSTRUCTION" as const };
        },
      });
      assert.equal(calls.length, utilisation < 0.9 || utilisation > 1 ? 1 : 0);
    }
  });

  it("uses authoritative seconds at the 90 and 100 percent selection boundaries", () => {
    const baseline = computed(
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
      ],
      3_600,
      100_000,
    );
    const outcomes = [
      { seconds: 5_219, target: false },
      { seconds: 5_220, target: true },
      { seconds: 5_221, target: true },
      { seconds: 5_400, target: true },
      { seconds: 5_401, target: false },
    ];
    for (const { seconds, target } of outcomes) {
      const route = computed(
        [
          { lat: 0, lng: 0 },
          { lat: 0.02, lng: 0.5 },
          { lat: 0, lng: 1 },
        ],
        seconds,
        110_000 + seconds,
      );
      const selection = selectRouteCandidate(
        [
          {
            candidateId: "baseline",
            directions: baseline,
            score: 70,
            scoreResult: {},
            originalIndex: 0,
          },
          {
            candidateId: "candidate",
            directions: route,
            score: 70,
            scoreResult: {},
            originalIndex: 1,
            evidence: {
              natural: 1,
              historic: 0,
              cultural: 0,
              coastal: 0,
              viewpoint: 0,
              wildlife: 0,
              food: 0,
              otherPoi: 0,
            },
          },
        ],
        30,
      );
      assert.equal(selection.timeTargetOutcome === "TARGET_MET", target);
      assert.equal(
        selection.selected.candidateId,
        target ? "candidate" : seconds < 5_220 ? "candidate" : "baseline",
      );
    }
  });

  it("orders sub-six-second observations without display rounding", async () => {
    const lower = observation("lower", 0, 20_000);
    lower.actualAddedSeconds = 1_618;
    const nearer = observation("nearer", 0, 21_000);
    nearer.actualAddedSeconds = 1_619;
    const parents: string[] = [];
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 20,
      attemptsAlreadyUsed: 4,
      observations: [lower, nearer],
      maximumConstructionValue: 30_000,
      construct: async (input) => {
        parents.push(input.parentCandidateId);
        const target = observation("target", 0, input.constructionValue);
        target.actualAddedSeconds = 1_620;
        return evaluated(target);
      },
    });
    assert.deepEqual(parents, ["nearer"]);
    assert.equal(result.reachedTargetBand, true);
  });

  it("does not invalidate an existing target route for a disproportionate allowance", async () => {
    let calls = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 70,
      baselineDurationMinutes: 10,
      attemptsAlreadyUsed: 4,
      observations: [observation("already-target", 63, 10_000, { withinBudget: true })],
      maximumConstructionValue: 12_000,
      construct: async () => {
        calls += 1;
        return { status: "NO_SAFE_CONSTRUCTION" as const };
      },
    });
    assert.equal(result.stopReason, "TARGET_REACHED");
    assert.equal(result.reachedTargetBand, true);
    assert.equal(calls, 0);
  });
  it("uses a related observed bracket to fill the production-class 30-minute gap", async () => {
    const targets: number[] = [];
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 367.7,
      attemptsAlreadyUsed: 4,
      observations: productionGap,
      maximumConstructionValue: 50_000,
      construct: async (input) => {
        targets.push(input.constructionValue);
        return evaluated(observation("duration-refinement-8", 27, input.constructionValue));
      },
    });
    assert.equal(result.reachedTargetBand, true);
    assert.equal(result.executions.length, 1);
    assert.equal(result.executions[0].strategy, "RELATED_BRACKET");
    assert.equal(result.executions[0].parentCandidateId, "scenic-stage-5");
    assert.equal(result.executions[0].upperCandidateId, "scenic-stage-4");
    assert.ok(targets[0] > 18_000 && targets[0] < 42_000);
  });

  it("updates an undershooting lower bound before the second attempt", async () => {
    const parents: string[] = [];
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 4,
      observations: productionGap,
      maximumConstructionValue: 50_000,
      construct: async (input) => {
        parents.push(input.parentCandidateId);
        return evaluated(
          parents.length === 1
            ? observation("duration-refinement-8", 20, input.constructionValue)
            : observation("duration-refinement-9", 27, input.constructionValue),
        );
      },
    });
    assert.deepEqual(parents, ["scenic-stage-5", "duration-refinement-8"]);
    assert.equal(result.reachedTargetBand, true);
    assert.equal(result.executions.length, 2);
    assert.deepEqual(result.stateCounts, {
      safeConstructionsProduced: 2,
      providerRequestsStarted: 2,
      providerResponsesReturned: 2,
      providerRequestsFailed: 0,
      providerResponsesEvaluated: 2,
    });
  });

  it("updates a coherent over-budget upper bound before the second attempt", async () => {
    const upperIds: Array<string | null> = [];
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 4,
      observations: [observation("lower", 18, 18_000)],
      maximumConstructionValue: 50_000,
      construct: async (input) => {
        upperIds.push(input.upperCandidateId);
        return evaluated(
          upperIds.length === 1
            ? observation("refined-upper", 34, input.constructionValue, { withinBudget: false })
            : observation("target", 27, input.constructionValue),
        );
      },
    });
    assert.deepEqual(upperIds, [null, "refined-upper"]);
    assert.equal(result.reachedTargetBand, true);
  });

  it("uses baseline zero and a safe +97.7 upper for deterministic downward refinement", async () => {
    const constructions: number[] = [];
    const unsafeSpur = (candidateId: string, minutes: number, value: number) =>
      observation(candidateId, minutes, value, {
        withinBudget: false,
        routeShapeEligible: false,
        calibrationSafe: false,
      });
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 367.7,
      attemptsAlreadyUsed: 3,
      observations: [
        unsafeSpur("target-15-spur", 33.5, 6_000),
        unsafeSpur("target-23-spur", 37.7, 8_000),
        observation("target-27-upper", 97.7, 10_000, {
          withinBudget: false,
          qualityEligible: false,
        }),
      ],
      maximumConstructionValue: 70_000,
      construct: async (input) => {
        constructions.push(input.constructionValue);
        return evaluated(
          constructions.length === 1
            ? observation("first-refinement", 35, input.constructionValue, {
                withinBudget: false,
              })
            : observation("selected-refinement", 27, input.constructionValue),
        );
      },
    });
    assert.equal(result.reachedTargetBand, true);
    assert.equal(result.executions.length, 2);
    assert.equal(result.executions[0].strategy, "BASELINE_ZERO_BRACKET");
    assert.equal(result.executions[0].parentCandidateId, "target-27-upper");
    assert.ok(Math.abs(constructions[0] / 10_000 - 27 / 97.7) < 0.001);
    assert.ok(constructions[1] < constructions[0]);
    assert.deepEqual(result.stateCounts, {
      safeConstructionsProduced: 2,
      providerRequestsStarted: 2,
      providerResponsesReturned: 2,
      providerRequestsFailed: 0,
      providerResponsesEvaluated: 2,
    });
  });

  it("separates calibration safety from budget, evidence and score eligibility", () => {
    const safeOverBudget = observation("safe-upper", 97.7, 10_000, {
      withinBudget: false,
      qualityEligible: false,
    });
    const safeScore43 = observation("score-43", 77, 20_000, {
      qualityEligible: false,
    });
    assert.equal(isCalibrationSafeObservation(safeOverBudget), true);
    assert.equal(isCalibrationSafeObservation(safeScore43), true);
    for (const unsafe of [
      { calibrationSafe: false },
      { routeShapeEligible: false },
      { duplicate: true },
      { relatedPlanKey: "" },
      { effectiveWaypointCount: 3 },
    ]) {
      assert.equal(isCalibrationSafeObservation(observation("unsafe", 20, 10_000, unsafe)), false);
    }
  });

  it("uses coherent score-43 calibration for +80, +140 and +180 without selecting it", async () => {
    for (const requestedExtraMinutes of [80, 140, 180]) {
      const constructions: number[] = [];
      const result = await runBoundedDurationRefinement({
        requestedExtraMinutes,
        baselineDurationMinutes: 367.7,
        attemptsAlreadyUsed: 5,
        observations: [
          observation("score-43-lower", 77, 20_000, {
            withinBudget: true,
            qualityEligible: false,
          }),
        ],
        maximumConstructionValue: 70_000,
        construct: async (input) => {
          constructions.push(input.constructionValue);
          return evaluated(
            observation(
              "independently-qualified",
              requestedExtraMinutes * 0.9,
              input.constructionValue,
              { withinBudget: true },
            ),
          );
        },
      });
      assert.equal(result.executions[0].parentCandidateId, "score-43-lower");
      assert.equal(
        result.executions[0].strategy,
        requestedExtraMinutes === 80 ? "BASELINE_ZERO_BRACKET" : "BOUNDED_EXPANSION",
      );
      assert.equal(constructions[0] > 20_000, requestedExtraMinutes !== 80);
      assert.equal(result.reachedTargetBand, true);
    }
  });

  it("chooses the smallest safe upper then the simpler plan deterministically", async () => {
    let selectedParent = "";
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 5,
      observations: [
        observation("larger", 45, 9_000, { withinBudget: false }),
        observation("two-waypoint", 40, 8_000, {
          withinBudget: false,
          effectiveWaypointCount: 2,
        }),
        observation("one-waypoint", 40, 8_000, { withinBudget: false }),
      ],
      maximumConstructionValue: 70_000,
      construct: async (input) => {
        selectedParent = input.parentCandidateId;
        return evaluated(observation("target", 27, input.constructionValue));
      },
    });
    assert.equal(selectedParent, "one-waypoint");
    assert.equal(result.reachedTargetBand, true);
  });

  it("ranks complete real brackets globally by family before expansion or synthetic zero", async () => {
    const fixtures = [
      observation("family-a-high-lower", 26, 26_000, {
        relatedPlanKey: "family-a",
        qualityEligible: false,
      }),
      observation("family-b-lower", 20, 20_000, {
        relatedPlanKey: "family-b",
        qualityEligible: false,
        requestedRole: {
          targetExtraMinutes: 30,
          waypointForm: "two-waypoint-arc",
          progress: "distributed",
          side: "alternating-arc",
          evidencePreference: "alternate-cluster",
        },
      }),
      observation("family-b-upper", 30, 30_000, {
        relatedPlanKey: "family-b",
        withinBudget: true,
        qualityEligible: false,
      }),
      observation("family-c-lower", 18, 18_000, {
        relatedPlanKey: "family-c",
        qualityEligible: false,
      }),
      observation("family-c-upper", 40, 40_000, {
        relatedPlanKey: "family-c",
        withinBudget: false,
      }),
    ];
    const selections: string[] = [];
    for (const observations of [
      fixtures,
      [...fixtures].reverse(),
      [fixtures[2], fixtures[0], fixtures[4], fixtures[1], fixtures[3]],
    ]) {
      const result = await runBoundedDurationRefinement({
        requestedExtraMinutes: 30,
        baselineDurationMinutes: 300,
        attemptsAlreadyUsed: 5,
        observations,
        maximumConstructionValue: 50_000,
        construct: async (input) => {
          selections.push(
            `${input.relatedPlanKey}:${input.parentCandidateId}:${input.upperCandidateId}`,
          );
          return evaluated(
            observation("target", 27, input.constructionValue, {
              relatedPlanKey: input.relatedPlanKey,
            }),
          );
        },
      });
      assert.equal(result.executions[0].strategy, "RELATED_BRACKET");
      assert.equal(result.reachedTargetBand, true);
    }
    assert.deepEqual(selections, [
      "family-b:family-b-lower:family-b-upper",
      "family-b:family-b-lower:family-b-upper",
      "family-b:family-b-lower:family-b-upper",
    ]);
  });

  it("reports an effective derived collision without counting a provider request", async () => {
    let requests = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 3,
      observations: [observation("upper", 97.7, 10_000, { withinBudget: false })],
      maximumConstructionValue: 70_000,
      construct: async () => ({ status: "EFFECTIVE_COLLISION" as const }),
    });
    requests += result.stateCounts.providerRequestsStarted;
    assert.equal(result.stopReason, "NO_DISTINCT_DERIVED_CONSTRUCTION");
    assert.equal(result.attempted, false);
    assert.equal(requests, 0);
  });

  it("stops after the fifth total attempt when the first refinement reaches target", async () => {
    let calls = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 4,
      observations: productionGap,
      maximumConstructionValue: 50_000,
      construct: async (input) => {
        calls += 1;
        return evaluated(observation("target", 27, input.constructionValue));
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.stopReason, "TARGET_REACHED");
  });

  it("does not refine when ordinary exploration already reached the target band", async () => {
    let calls = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 4,
      observations: [...productionGap, observation("ordinary-target", 27, 24_000)],
      maximumConstructionValue: 50_000,
      construct: async () => {
        calls += 1;
        return { status: "NO_SAFE_CONSTRUCTION" as const };
      },
    });
    assert.equal(result.reachedTargetBand, true);
    assert.equal(result.attempted, false);
    assert.equal(calls, 0);
  });

  it("uses bounded expansion when no coherent related upper exists", async () => {
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: 4,
      observations: [
        observation("lower", 18, 18_000),
        observation("incoherent-upper", 41, 42_000, { routeShapeEligible: false }),
      ],
      maximumConstructionValue: 50_000,
      construct: async (input) => evaluated(observation("target", 26, input.constructionValue)),
    });
    assert.equal(result.executions[0].strategy, "BOUNDED_EXPANSION");
    assert.equal(result.executions[0].upperCandidateId, null);
    assert.ok(result.executions[0].constructionValue <= 18_000 * 1.6);
  });

  it("rejects incoherent and low-quality refinement outcomes without changing fallback", async () => {
    for (const overrides of [
      { routeShapeEligible: false },
      { qualityEligible: false },
      { duplicate: true },
    ]) {
      const result = await runBoundedDurationRefinement({
        requestedExtraMinutes: 30,
        baselineDurationMinutes: 300,
        attemptsAlreadyUsed: 5,
        observations: [observation("lower", 18, 18_000)],
        maximumConstructionValue: 50_000,
        construct: async (input) =>
          evaluated(observation("rejected", 27, input.constructionValue, overrides)),
      });
      assert.equal(result.reachedTargetBand, false);
    }
  });

  it("reports construction headroom truthfully while the sixth provider slot remains unused", async () => {
    let providerRequests = 0;
    const result = await runBoundedDurationRefinement({
      requestedExtraMinutes: 120,
      baselineDurationMinutes: 250,
      attemptsAlreadyUsed: 5,
      observations: [observation("safe-lower", 69, 69_000)],
      maximumConstructionValue: 71_500,
      construct: async () => ({ status: "NO_SAFE_CONSTRUCTION" as const }),
    });
    providerRequests += result.stateCounts.providerRequestsStarted;
    assert.equal(result.stopReason, "NO_CONSTRUCTION_HEADROOM");
    assert.equal(result.attempted, false);
    assert.equal(providerRequests, 0);
    assert.equal(MAX_SCENIC_ROUTE_ATTEMPTS - 5, 1);
  });

  it("never makes a seventh request and permits bounded disproportionate short-route refinement", async () => {
    let calls = 0;
    const exhausted = await runBoundedDurationRefinement({
      requestedExtraMinutes: 30,
      baselineDurationMinutes: 300,
      attemptsAlreadyUsed: MAX_SCENIC_ROUTE_ATTEMPTS,
      observations: productionGap,
      maximumConstructionValue: 50_000,
      construct: async () => {
        calls += 1;
        return { status: "NO_SAFE_CONSTRUCTION" as const };
      },
    });
    assert.equal(exhausted.stopReason, "ATTEMPT_CAPACITY_EXHAUSTED");
    const disproportionate = await runBoundedDurationRefinement({
      requestedExtraMinutes: 70,
      baselineDurationMinutes: 10,
      attemptsAlreadyUsed: 4,
      observations: [observation("lower", 12, 12_000)],
      maximumConstructionValue: 15_000,
      construct: async () => {
        calls += 1;
        return { status: "NO_SAFE_CONSTRUCTION" as const };
      },
    });
    assert.notEqual(disproportionate.stopReason, "ATTEMPT_CAPACITY_EXHAUSTED");
    assert.equal(calls, 1);
  });

  it("fails closed for invalid construction bounds", async () => {
    for (const maximumConstructionValue of [Number.NaN, Number.POSITIVE_INFINITY, 0]) {
      const result = await runBoundedDurationRefinement({
        requestedExtraMinutes: 30,
        baselineDurationMinutes: 300,
        attemptsAlreadyUsed: 4,
        observations: [observation("lower", 18, 18_000)],
        maximumConstructionValue,
        construct: async () => {
          throw new Error("must not execute");
        },
      });
      assert.equal(result.attempted, false);
    }
  });

  it("accepts dateline-safe existing plans and rejects malformed coordinates", () => {
    const plan = {
      kind: "forest" as const,
      reason: "Forest corridor",
      estimatedDetourMeters: 20_000,
      signature: "dateline",
      waypoints: [
        {
          id: "dateline-place",
          lat: 10,
          lng: 179.9,
          primaryType: "woods",
          types: ["woods"],
          reason: "Woodland",
          insertionIndex: 0,
          estimatedDetourMeters: 20_000,
        },
      ],
    };
    assert.equal(isSafeRefinementCorridorPlan(plan), true);
    assert.equal(
      isSafeRefinementCorridorPlan({
        ...plan,
        waypoints: [{ ...plan.waypoints[0], lng: Number.POSITIVE_INFINITY }],
      }),
      false,
    );
    assert.equal(
      isSafeRefinementCorridorPlan({
        ...plan,
        waypoints: [{ ...plan.waypoints[0], lng: -179.9 }],
      }),
      true,
    );
  });
});
