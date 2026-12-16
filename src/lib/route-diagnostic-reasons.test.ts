import assert from "node:assert/strict";
import { it } from "node:test";
import {
  candidateLogSummary,
  serializeRouteGenerationDiagnostic,
} from "./route-generation-diagnostics";

function candidate(rejectionReason: string) {
  return {
    candidateId: "candidate-1",
    candidateSource: "google" as const,
    explorationStage: null,
    intendedTargetMinutes: null,
    adaptiveTargetMinutes: null,
    actualAddedMinutes: 9.9,
    outcomeClassification: "ELIGIBLE",
    duplicateEligible: true,
    budgetEligible: true,
    qualityEligible: false,
    scenicScore: 55,
    selected: false,
    rejectionReason,
  };
}

it("preserves existing rejection reasons and continues redacting arbitrary text", () => {
  const reasons = [
    "DUPLICATE_ROUTE",
    "OVER_TIME_BUDGET",
    "INCOHERENT_ROUTE",
    "BELOW_ABSOLUTE_QUALITY_FLOOR",
  ];
  assert.deepEqual(
    candidateLogSummary(reasons.map(candidate)).map((row) => row.rejection),
    reasons,
  );
  const summary = candidateLogSummary([candidate("private provider payload")]);
  assert.equal(summary[0].rejection, "UNKNOWN");
  assert.doesNotMatch(JSON.stringify(summary), /private provider payload/);
});

it("serializes existing shape evidence even when budget rejection takes precedence", () => {
  const shape = {
    routeShapeEligible: false,
    routeShapeRejectionReason: "WAYPOINT_SPUR",
    reverseOverlapDistanceMeters: 2300,
    reverseOverlapRatio: 0.023,
    waypointSpurDetected: true,
    affectedWaypointIndex: 0,
    waypointAssociationStatus: "UNAMBIGUOUS",
    routeShapeAnalysisStatus: "ANALYSED",
  };
  const rejected = { ...candidate("OVER_TIME_BUDGET"), ...shape };
  const before = structuredClone(rejected);
  const log = serializeRouteGenerationDiagnostic({
    correlationId: "shape-fixture",
    requestedExtraMinutes: 160,
    baselineDurationSeconds: 23310,
    plannedExplorationStages: [],
    attemptsPlanned: 1,
    attemptsCompleted: 1,
    intendedTargetMinutes: [],
    adaptiveTargetMinutes: [],
    actualAddedMinutesReturned: 0,
    outcomeClassification: "BASELINE_FALLBACK",
    candidateEligibility: [rejected],
    candidateScenicScores: [55],
    finalSelectionReason: "BASELINE_FALLBACK",
    totalServerProcessingDurationMs: 1,
  });
  const payload = JSON.parse(log.slice("scenik-route-summary-v3 ".length));
  for (const [key, value] of Object.entries(shape))
    assert.equal(payload.candidateDetails[0][key], value);
  assert.deepEqual(payload.rejectionHistogram, { OVER_TIME_BUDGET: 1 });
  assert.equal(payload.candidateDetails[0].selected, false);
  assert.deepEqual(rejected, before);
});

it("allows only known shape labels and bounded measurements, without location payloads", () => {
  const invalid = {
    ...candidate("INCOHERENT_ROUTE"),
    routeShapeRejectionReason: "private-address",
    waypointAssociationStatus: "private-address",
    routeShapeAnalysisStatus: "private-address",
    reverseOverlapDistanceMeters: Infinity,
    reverseOverlapRatio: 1.1,
    affectedWaypointIndex: 0.5,
    location: { lat: 50.123456, lng: -4.123456 },
    encodedPolyline: "private-geometry",
    placeId: "private-place",
  };
  const row = candidateLogSummary([invalid])[0];
  for (const key of [
    "routeShapeRejectionReason",
    "waypointAssociationStatus",
    "routeShapeAnalysisStatus",
    "reverseOverlapDistanceMeters",
    "reverseOverlapRatio",
    "affectedWaypointIndex",
  ])
    assert.equal(row[key as keyof typeof row], null);
  assert.doesNotMatch(JSON.stringify(row), /private-|lat|lng|encodedPolyline|placeId/);
  for (const bad of [-1, NaN, Infinity, Number.MAX_VALUE]) {
    const r = candidateLogSummary([
      {
        ...candidate("INCOHERENT_ROUTE"),
        reverseOverlapDistanceMeters: bad,
        reverseOverlapRatio: bad,
        affectedWaypointIndex: bad,
      },
    ])[0];
    assert.equal(r.reverseOverlapDistanceMeters, null);
    assert.equal(r.reverseOverlapRatio, null);
    assert.equal(r.affectedWaypointIndex, null);
  }
  const rows = candidateLogSummary(Array.from({ length: 21 }, () => candidate("ELIGIBLE")));
  assert.equal(rows.length, 20);
  assert.equal(rows[0].routeShapeRejectionReason, null);
  assert.equal(rows[0].affectedWaypointIndex, null);
});

it("retains retrace, anchor, geometry and work-limit subreasons without inventing a waypoint", () => {
  for (const reason of [
    "MATERIAL_REVERSE_RETRACE",
    "ANCHOR_ORDER_INVALID",
    "DESTINATION_TERMINATION_INVALID",
    "MISSING_GEOMETRY",
    "MALFORMED_GEOMETRY",
    "GEOMETRY_LIMIT_EXCEEDED",
    "ANALYSIS_WORK_LIMIT",
  ]) {
    const row = candidateLogSummary([
      {
        ...candidate("INCOHERENT_ROUTE"),
        routeShapeRejectionReason: reason,
        affectedWaypointIndex: null,
        reverseOverlapDistanceMeters: 0,
        reverseOverlapRatio: 0,
      },
    ])[0];
    assert.equal(row.routeShapeRejectionReason, reason);
    assert.equal(row.affectedWaypointIndex, null);
    assert.equal(row.reverseOverlapDistanceMeters, 0);
    assert.equal(row.reverseOverlapRatio, 0);
  }
});

it("serializes allowlisted through-road counters without identifiers or invalid numeric values", async () => {
  const { createThroughRoadRecoveryCounts } = await import("./through-road-recovery-diagnostics");
  const counts = {
    ...createThroughRoadRecoveryCounts(),
    invocations: 7,
    forwardSections: 3,
    supportedPlacePairs: 12,
    durationEnvelopeRejected: 4,
    duplicateConstructions: 2,
    forwardOrderRejected: 1,
    comparisonLimitExits: 1,
    inputRejected: -1,
    missingSeeds: Infinity,
    metadataRejected: 0.5,
    invalidAlternatives: Number.MAX_SAFE_INTEGER + 1,
    places: [{ id: "private-place", lat: 51.123, lng: -4.123 }],
    signature: "private-signature",
  };
  const before = structuredClone(counts);
  const payload = JSON.parse(
    serializeRouteGenerationDiagnostic({
      correlationId: "recovery-fixture",
      requestedExtraMinutes: 90,
      baselineDurationSeconds: 997,
      plannedExplorationStages: [],
      attemptsPlanned: 4,
      attemptsCompleted: 4,
      intendedTargetMinutes: [],
      adaptiveTargetMinutes: [],
      actualAddedMinutesReturned: 0,
      outcomeClassification: "BASELINE_FALLBACK",
      candidateEligibility: [],
      candidateScenicScores: [],
      finalSelectionReason: "BASELINE_FALLBACK",
      totalServerProcessingDurationMs: 1,
      constructionRecovery: {
        attempted: true,
        seedsConsidered: 4,
        safeConstructionsProduced: 0,
        providerRequestsStarted: 0,
        providerResponsesReturned: 0,
        providerRequestsFailed: 0,
        responsesEvaluated: 0,
        stopReason: "NO_DISTINCT_RECOVERY_CONSTRUCTION",
        throughRoad: counts,
      },
    }).slice("scenik-route-summary-v3 ".length),
  );
  assert.deepEqual(counts, before);
  const expected = {
    ...createThroughRoadRecoveryCounts(),
    invocations: 7,
    forwardSections: 3,
    supportedPlacePairs: 12,
    durationEnvelopeRejected: 4,
    duplicateConstructions: 2,
    forwardOrderRejected: 1,
    comparisonLimitExits: 1,
  };
  assert.deepEqual(payload.recovery.throughRoad, expected);
  assert.equal(JSON.stringify(payload).includes("private-"), false);
  assert.equal(payload.recovery.providerRequestsStarted, 0);
  assert.equal(payload.recovery.stopReason, "NO_DISTINCT_RECOVERY_CONSTRUCTION");
});
