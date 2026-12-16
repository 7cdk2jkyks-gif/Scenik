import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ComputedDirections } from "./google-maps.server";
import { evaluateRouteCoherence, ROUTE_COHERENCE_MAX_ENCODED_CHARACTERS } from "./route-coherence";
import {
  budgetUtilisationBand,
  candidateSelectionDiagnostics,
  candidateBudgetUtilisation,
  MIN_ACCEPTABLE_TARGET_SCORE,
  MIN_BALANCED_FALLBACK_SCORE,
  MIN_TIME_COMMITMENT_SCORE,
  MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT,
  maximumAllowedDurationSeconds,
  routesAreMeaningfullyDifferent,
  selectRouteCandidate,
  MIN_TARGET_UTILISATION,
  type ScoredRouteCandidate,
} from "./route-selection";

function candidate(
  originalIndex: number,
  durationSeconds: number,
  score: number,
  distanceMeters = 10_000 + originalIndex * 1_000,
): ScoredRouteCandidate<{ total: number }> {
  const directions: ComputedDirections = {
    encodedPolyline: `polyline-${originalIndex}`,
    distance: `${distanceMeters} m`,
    duration: `${durationSeconds} s`,
    distanceMeters,
    durationSeconds,
    steps: [],
  };
  return {
    originalIndex,
    directions,
    score,
    scoreResult: { total: score },
    evidence: {
      natural: originalIndex === 0 ? 0 : 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    },
  };
}

describe("selectRouteCandidate", () => {
  it("enforces every balanced-quality score and utilisation boundary", () => {
    const baselineSeconds = 10_000;
    const allowanceMinutes = 100;
    const evidence = {
      natural: 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const baseline = { ...candidate(0, baselineSeconds, 30), candidateId: "boundary-baseline" };
    const scenic = (index: number, addedSeconds: number, score: number) => ({
      ...candidate(index, baselineSeconds + addedSeconds, score),
      candidateId: `boundary-${index}`,
      source: "scenik" as const,
      evidence,
      routeShapeEligible: true,
    });
    const evaluate = (route: ReturnType<typeof scenic>) => {
      const input = [baseline, route];
      const selection = selectRouteCandidate(input, allowanceMinutes);
      const diagnostics = candidateSelectionDiagnostics(input, selection, allowanceMinutes);
      return {
        selection,
        routeDiagnostic: diagnostics[1],
        selectedDiagnostic: diagnostics.find(({ selected }) => selected),
      };
    };

    const utilisationCases = [
      {
        addedSeconds: 2_099,
        selected: "boundary-baseline",
        eligible: true,
        timeCommitmentEligible: false,
        reason: "BASELINE_FALLBACK",
      },
      {
        addedSeconds: 2_100,
        selected: "boundary-2",
        eligible: true,
        timeCommitmentEligible: true,
        reason: "WEAK_ROUTE_BEST_BALANCE",
      },
      {
        addedSeconds: 5_399,
        selected: "boundary-3",
        eligible: true,
        timeCommitmentEligible: true,
        reason: "TIME_COMMITMENT_MEANINGFUL_FALLBACK",
      },
      {
        addedSeconds: 5_400,
        selected: "boundary-4",
        eligible: true,
        timeCommitmentEligible: true,
        reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT",
      },
      {
        addedSeconds: 6_000,
        selected: "boundary-5",
        eligible: true,
        timeCommitmentEligible: true,
        reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT",
      },
      {
        addedSeconds: 6_001,
        selected: "boundary-baseline",
        eligible: false,
        timeCommitmentEligible: false,
        reason: "BASELINE_FALLBACK",
      },
    ] as const;
    utilisationCases.forEach((expected, offset) => {
      const result = evaluate(scenic(offset + 1, expected.addedSeconds, 50));
      assert.equal(result.selection.selected.candidateId, expected.selected);
      assert.equal(result.routeDiagnostic.eligible, expected.eligible);
      assert.equal(result.routeDiagnostic.timeCommitmentEligible, expected.timeCommitmentEligible);
      assert.equal(result.selectedDiagnostic?.selectionReason, expected.reason);
    });

    const scoreCases = [
      { score: 49.999, preferred: false, reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT" },
      { score: 50, preferred: false, reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT" },
      { score: 59.999, preferred: false, reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT" },
      { score: 60, preferred: true, reason: "TARGET_BAND_HIGHEST_TIME_FULFILMENT" },
    ] as const;
    scoreCases.forEach((expected, offset) => {
      const result = evaluate(scenic(20 + offset, 5_400, expected.score));
      assert.equal(result.selection.selected.candidateId, `boundary-${20 + offset}`);
      assert.equal(result.routeDiagnostic.eligible, true);
      assert.equal(result.routeDiagnostic.preferredQualityEligible, expected.preferred);
      assert.equal(result.routeDiagnostic.timeCommitmentEligible, true);
      assert.equal(result.selectedDiagnostic?.selectionReason, expected.reason);
    });

    for (const score of [Number.NaN, Infinity, -Infinity]) {
      const result = evaluate(scenic(30, 5_400, score));
      assert.equal(result.selection.selected.candidateId, "boundary-baseline");
      assert.equal(result.routeDiagnostic.score, null);
      assert.equal(result.routeDiagnostic.preferredQualityEligible, false);
      assert.equal(result.routeDiagnostic.timeCommitmentEligible, false);
      assert.equal(result.selectedDiagnostic?.selectionReason, "BASELINE_FALLBACK");
    }

    for (const baselineScore of [Number.NaN, Infinity, -Infinity]) {
      const malformedBaseline = { ...baseline, score: baselineScore };
      const route = scenic(31, 5_400, 50);
      const selection = selectRouteCandidate([malformedBaseline, route], allowanceMinutes);
      const diagnostic = candidateSelectionDiagnostics(
        [malformedBaseline, route],
        selection,
        allowanceMinutes,
      )[1];
      assert.equal(selection.selected.candidateId, "boundary-baseline");
      assert.equal(diagnostic.timeCommitmentEligible, false);
      assert.equal(diagnostic.baselineScoreImprovement, null);
    }

    const exactImprovementBaseline = { ...baseline, score: 44 };
    const exactImprovement = scenic(32, 5_400, 50);
    assert.equal(
      selectRouteCandidate([exactImprovementBaseline, exactImprovement], allowanceMinutes).selected
        .candidateId,
      "boundary-32",
    );
    assert.equal(
      selectRouteCandidate(
        [{ ...exactImprovementBaseline, score: 44.001 }, exactImprovement],
        allowanceMinutes,
      ).selected.candidateId,
      "boundary-baseline",
    );

    const scoreSixtyTarget = scenic(40, 5_400, 60);
    const scoreFiftyTarget = scenic(41, 5_400, 50);
    const scoreFiftyMeaningful = scenic(42, 5_399, 50);
    const scoreFortyNineTarget = scenic(43, 5_400, 49);
    for (const input of [
      [baseline, scoreFiftyTarget, scoreSixtyTarget],
      [scoreSixtyTarget, baseline, scoreFiftyTarget],
      [scoreFiftyTarget, scoreSixtyTarget, baseline],
    ])
      assert.equal(
        selectRouteCandidate(input, allowanceMinutes).selected.candidateId,
        "boundary-40",
      );
    assert.equal(
      selectRouteCandidate([baseline, scoreFortyNineTarget, scoreFiftyMeaningful], allowanceMinutes)
        .selected.candidateId,
      "boundary-43",
    );
    assert.equal(
      selectRouteCandidate([baseline, scoreFortyNineTarget], allowanceMinutes).selected.candidateId,
      "boundary-43",
    );
  });
  it("applies explicit time-intent bands before scenic-quality differences", () => {
    const evidence = {
      natural: 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const liveCandidate = (index: number, baseline: number, added: number, score: number) => ({
      ...candidate(index, baseline + added * 60, score),
      candidateId: `live-${index}`,
      source: "scenik" as const,
      routeShapeEligible: true,
      evidence,
    });

    assert.equal(MIN_BALANCED_FALLBACK_SCORE, 50);

    const firstBaseline = 20_000;
    const onlyLowerTier = selectRouteCandidate(
      [candidate(0, firstBaseline, 35), liveCandidate(1, firstBaseline, 46, 44)],
      65,
    );
    assert.equal(onlyLowerTier.selected.candidateId, "live-1");

    const secondBaseline = 20_000;
    const qualityWins = selectRouteCandidate(
      [
        candidate(0, secondBaseline, 35),
        liveCandidate(1, secondBaseline, 61.7, 41),
        liveCandidate(2, secondBaseline, 41.8, 58),
      ],
      65,
    );
    assert.equal(qualityWins.selected.candidateId, "live-1");
    assert.equal(qualityWins.timeTargetOutcome, "TIME_COMMITMENT_TARGET_FALLBACK");

    const thirdBaseline = 20_000;
    const floorWins = selectRouteCandidate(
      [
        candidate(0, thirdBaseline, 35),
        liveCandidate(1, thirdBaseline, 82, 49),
        liveCandidate(2, thirdBaseline, 42, 50),
      ],
      120,
    );
    assert.equal(floorWins.selected.candidateId, "live-1");
    assert.equal(floorWins.timeTargetOutcome, "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
  });

  it("honours explicit extra-time intent across strong, meaningful, weak and zero bands", () => {
    const baselineSeconds = 6 * 60 * 60 + 35 * 60;
    const baseline = candidate(0, baselineSeconds, 30);
    const added = (index: number, minutes: number, score: number) =>
      candidate(index, baselineSeconds + minutes * 60, score);

    const motivatingCandidates = [baseline, added(1, 117.5, 49), added(2, 53.9, 69)];
    const motivating = selectRouteCandidate(motivatingCandidates, 120);
    assert.equal(motivating.selected.originalIndex, 1);
    assert.equal(motivating.measuredExtraTimeSeconds, 117.5 * 60);
    assert.equal(motivating.timeTargetOutcome, "TIME_COMMITMENT_TARGET_FALLBACK");
    const motivatingDiagnostics = candidateSelectionDiagnostics(
      motivatingCandidates,
      motivating,
      120,
    );
    assert.equal(
      motivatingDiagnostics.find(({ originalIndex }) => originalIndex === 1)?.selectionReason,
      "TARGET_BAND_HIGHEST_TIME_FULFILMENT",
    );
    assert.equal(
      motivatingDiagnostics.find(({ originalIndex }) => originalIndex === 2)?.rejectionReason,
      "LOWER_TIME_FULFILMENT_BAND",
    );

    assert.equal(
      selectRouteCandidate([baseline, added(3, 110, 50), added(4, 35, 80)], 120).selected
        .originalIndex,
      3,
    );
    const sameBandCandidates = [baseline, added(5, 110, 75), added(6, 115, 55)];
    const sameBand = selectRouteCandidate(sameBandCandidates, 120);
    assert.equal(sameBand.selected.originalIndex, 6);
    assert.equal(
      candidateSelectionDiagnostics(sameBandCandidates, sameBand, 120).find(
        ({ originalIndex }) => originalIndex === 5,
      )?.rejectionReason,
      "LOWER_UTILISATION",
    );
    const equalUtilisationCandidates = [baseline, added(13, 100, 60), added(14, 100, 70)];
    const equalUtilisation = selectRouteCandidate(equalUtilisationCandidates, 120);
    assert.equal(equalUtilisation.selected.originalIndex, 14);
    assert.equal(
      candidateSelectionDiagnostics(equalUtilisationCandidates, equalUtilisation, 120).find(
        ({ originalIndex }) => originalIndex === 13,
      )?.rejectionReason,
      "LOWER_SCENIC_SCORE",
    );
    const deterministicCandidates = [baseline, added(15, 100, 70), added(16, 100, 70)];
    const deterministic = selectRouteCandidate(deterministicCandidates, 120);
    assert.equal(deterministic.selected.originalIndex, 15);
    assert.equal(
      candidateSelectionDiagnostics(deterministicCandidates, deterministic, 120).find(
        ({ originalIndex }) => originalIndex === 16,
      )?.rejectionReason,
      "DETERMINISTIC_TIEBREAK",
    );
    assert.equal(
      selectRouteCandidate([baseline, added(7, 70, 60), added(8, 45, 80)], 120).selected
        .originalIndex,
      7,
    );
    const floorCandidates = [baseline, added(9, 118, 39), added(10, 65, 60)];
    const floor = selectRouteCandidate(floorCandidates, 120);
    assert.equal(floor.selected.originalIndex, 10);
    assert.equal(
      candidateSelectionDiagnostics(floorCandidates, floor, 120).find(
        ({ originalIndex }) => originalIndex === 9,
      )?.rejectionReason,
      "BELOW_ABSOLUTE_QUALITY_FLOOR",
    );

    const genericEvidence = {
      natural: 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const genericLong = {
      ...added(11, 110, 50),
      source: "scenik" as const,
      evidence: genericEvidence,
      routeShapeEligible: true,
    };
    const genericShort = {
      ...added(12, 40, 75),
      source: "scenik" as const,
      evidence: genericEvidence,
      routeShapeEligible: true,
    };
    assert.equal(
      selectRouteCandidate([baseline, genericLong, genericShort], 120).selected.originalIndex,
      11,
    );
    assert.equal(selectRouteCandidate([baseline, genericLong], 0).selected.originalIndex, 0);
  });
  it("selects the captured safe +135 score-50 time commitment over a score-31 baseline", () => {
    const baselineSeconds = 24_307;
    const evidence = {
      natural: 6,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const baseline = { ...candidate(0, baselineSeconds, 31), candidateId: "baseline" };
    const safeTarget = {
      ...candidate(3, baselineSeconds + 135 * 60, 50),
      candidateId: "safe-target",
      source: "scenik" as const,
      evidence,
      routeShapeEligible: true,
    };
    const selection = selectRouteCandidate([baseline, safeTarget], 165);
    const diagnostic = candidateSelectionDiagnostics([baseline, safeTarget], selection, 165)[1];

    assert.equal(MIN_TIME_COMMITMENT_SCORE, 40);
    assert.equal(MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT, 6);
    assert.equal(selection.selected.candidateId, "safe-target");
    assert.equal(selection.timeTargetOutcome, "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
    assert.equal(selection.measuredExtraTimeSeconds, 135 * 60);
    assert.equal(diagnostic.preferredQualityEligible, false);
    assert.equal(diagnostic.timeCommitmentEligible, true);
    assert.equal(diagnostic.baselineScoreImprovement, 19);
    assert.equal(diagnostic.provisionalTimeCommitmentCandidate, true);
    assert.equal(diagnostic.selectionReason, "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
  });

  it("keeps time commitment fallback bounded by score, improvement, evidence, shape and budget", () => {
    const baselineSeconds = 24_307;
    const evidence = {
      natural: 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const baseline = candidate(0, baselineSeconds, 31);
    const scenic = (index: number, addedMinutes: number, score: number) => ({
      ...candidate(index, baselineSeconds + addedMinutes * 60, score),
      source: "scenik" as const,
      evidence,
      routeShapeEligible: true,
    });

    for (const rejected of [
      scenic(1, 135, 39),
      { ...scenic(2, 135, 36) },
      { ...scenic(3, 135, 70), evidence: { ...evidence, natural: 0 } },
      { ...scenic(4, 135, 90), routeShapeEligible: false },
      scenic(5, 166, 90),
    ]) {
      assert.equal(selectRouteCandidate([baseline, rejected], 165).selected.originalIndex, 0);
    }
  });

  it("enforces every exact time-commitment boundary using authoritative seconds", () => {
    const baselineSeconds = 10_000;
    const evidence = {
      natural: 1,
      historic: 0,
      cultural: 0,
      coastal: 0,
      viewpoint: 0,
      wildlife: 0,
      food: 0,
      otherPoi: 0,
    };
    const baseline = candidate(0, baselineSeconds, 34);
    const scenic = (index: number, addedSeconds: number, score: number) => ({
      ...candidate(index, baselineSeconds + addedSeconds, score),
      source: "scenik" as const,
      evidence,
      routeShapeEligible: true,
    });
    const outcome = (route: ReturnType<typeof scenic>, allowance = 100) =>
      selectRouteCandidate([baseline, route], allowance).timeTargetOutcome;

    assert.equal(outcome(scenic(1, 2_099, 40)), "BASELINE_FALLBACK");
    assert.equal(outcome(scenic(2, 2_100, 40)), "WEAK_ROUTE_SELECTED");
    assert.equal(outcome(scenic(20, 2_999, 40)), "WEAK_ROUTE_SELECTED");
    assert.equal(outcome(scenic(21, 3_000, 40)), "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
    assert.equal(outcome(scenic(3, 5_399, 40)), "TIME_COMMITMENT_MEANINGFUL_FALLBACK");
    assert.equal(outcome(scenic(4, 5_400, 40)), "TIME_COMMITMENT_TARGET_FALLBACK");
    assert.equal(outcome(scenic(5, 6_000, 40)), "TIME_COMMITMENT_TARGET_FALLBACK");
    assert.equal(outcome(scenic(6, 6_001, 90)), "BASELINE_FALLBACK");
    assert.equal(outcome(scenic(7, 5_400, 39.999)), "BASELINE_FALLBACK");
    assert.equal(outcome(scenic(8, 5_400, 40)), "TIME_COMMITMENT_TARGET_FALLBACK");

    const improvementBaseline = candidate(0, baselineSeconds, 34.001);
    assert.equal(
      selectRouteCandidate([improvementBaseline, scenic(9, 5_400, 40)], 100).timeTargetOutcome,
      "BASELINE_FALLBACK",
    );
    assert.equal(
      selectRouteCandidate([baseline, scenic(10, 5_400, 40)], 100).timeTargetOutcome,
      "TIME_COMMITMENT_TARGET_FALLBACK",
    );

    for (const score of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const selection = selectRouteCandidate([baseline, scenic(11, 5_400, score)], 100);
      assert.equal(selection.selected.originalIndex, 0);
      assert.equal(
        candidateSelectionDiagnostics([baseline, scenic(11, 5_400, score)], selection, 100)[1]
          .score,
        null,
      );
    }
    const missingScore = { ...scenic(12, 5_400, 40), score: undefined } as unknown as ReturnType<
      typeof scenic
    >;
    assert.equal(selectRouteCandidate([baseline, missingScore], 100).selected.originalIndex, 0);
    assert.equal(outcome(scenic(13, 5_400, 0)), "BASELINE_FALLBACK");

    for (const baselineScore of [Number.NaN, Infinity, -Infinity, undefined]) {
      const malformedBaseline = {
        ...baseline,
        score: baselineScore,
      } as unknown as typeof baseline;
      const selection = selectRouteCandidate([malformedBaseline, scenic(14, 5_400, 40)], 100);
      assert.equal(selection.selected.originalIndex, 0);
      assert.equal(
        candidateSelectionDiagnostics([malformedBaseline, scenic(14, 5_400, 40)], selection, 100)[1]
          .baselineScoreImprovement,
        null,
      );
    }

    for (const allowance of [0, -1, Number.NaN, Infinity]) {
      assert.equal(
        selectRouteCandidate([baseline, scenic(15, 5_400, 90)], allowance).selected,
        baseline,
      );
    }
    assert.equal(outcome(scenic(16, 5_400, 40), 100), "TIME_COMMITMENT_TARGET_FALLBACK");
  });

  it("reports explicit target satisfaction without suppressing meaningful refinement", () => {
    const baseline = candidate(0, 10_000, 34);
    const target = candidate(1, 10_000 + 150 * 60, 50);
    const meaningful = candidate(2, 10_000 + 60 * 60, 50);

    assert.equal(selectRouteCandidate([baseline, target], 165).timeCommitmentTargetSatisfied, true);
    assert.equal(
      selectRouteCandidate([baseline, meaningful], 165).timeCommitmentTargetSatisfied,
      false,
    );
  });

  it("prefers utilisation within a strong band and keeps complete ties deterministic", () => {
    const baselineSeconds = 24_307;
    const baseline = candidate(0, baselineSeconds, 31);
    const provisional = candidate(3, baselineSeconds + 135 * 60, 50);
    const preferred = candidate(5, baselineSeconds + 130 * 60, 65);
    assert.equal(
      selectRouteCandidate([baseline, provisional, preferred], 165).selected.originalIndex,
      3,
    );

    const first = candidate(7, baselineSeconds + 135 * 60, 50, 40_000);
    const second = candidate(4, baselineSeconds + 135 * 60, 50, 40_000);
    assert.equal(selectRouteCandidate([baseline, first, second], 165).selected.originalIndex, 4);
    assert.equal(selectRouteCandidate([second, first, baseline], 165).selected.originalIndex, 4);
  });
  it("keeps the Production +18.1 fallback until a qualifying refined target exists", () => {
    const baselineSeconds = 22_064;
    const ordinary = [
      { id: "baseline-0", added: 0, score: 72, coherent: true },
      { id: "scenic-stage-4", added: 41.4, score: 0, coherent: false },
      { id: "scenic-stage-5", added: 18.1, score: 79, coherent: true },
      { id: "scenic-stage-6", added: 12.6, score: 78, coherent: true },
      { id: "scenic-stage-7", added: 13.3, score: 77, coherent: true },
    ].map(({ id, added, score, coherent }, index) => ({
      ...candidate(index, baselineSeconds + added * 60, score),
      candidateId: id,
      routeShapeEligible: coherent,
    }));
    const before = selectRouteCandidate(ordinary, 30);
    assert.equal(before.selected.candidateId, "scenic-stage-5");
    assert.equal(before.timeTargetOutcome, "MEANINGFUL_FALLBACK");

    const qualifyingRefinement = {
      ...candidate(ordinary.length, baselineSeconds + 26.2 * 60, 78),
      candidateId: "duration-refinement-8",
      routeShapeEligible: true,
    };
    const after = selectRouteCandidate([...ordinary, qualifyingRefinement], 30);
    assert.equal(after.selected.candidateId, "duration-refinement-8");
    assert.equal(after.timeTargetOutcome, "MEANINGFUL_FALLBACK");

    const weakRefinement = {
      ...candidate(ordinary.length, baselineSeconds + 26.2 * 60, 59),
      candidateId: "duration-refinement-weak",
      routeShapeEligible: true,
    };
    assert.equal(
      selectRouteCandidate([...ordinary, weakRefinement], 30).selected.candidateId,
      "scenic-stage-5",
    );
  });

  it("models the captured 30-minute weak fallback with stable candidate lineage", () => {
    const baselineSeconds = 21_600;
    const captured = [
      { id: "google-alternative-1", added: 11.8, score: 73 },
      { id: "scenic-stage-2", added: 17, score: 57 },
      { id: "scenic-stage-3", added: 18.8, score: 43 },
      { id: "scenic-stage-4", added: 25.4, score: 42 },
    ].map(({ id, added, score }, index) => ({
      ...candidate(index + 1, baselineSeconds + added * 60, score),
      candidateId: id,
      routeShapeEligible: true,
    }));
    const candidates = [
      { ...candidate(0, baselineSeconds, 77), candidateId: "baseline-0" },
      ...captured,
    ];
    const selection = selectRouteCandidate(candidates, 30);
    const diagnostics = candidateSelectionDiagnostics(candidates, selection, 30);

    assert.equal(selection.selected.candidateId, "google-alternative-1");
    assert.equal(selection.timeTargetOutcome, "WEAK_ROUTE_SELECTED");
    assert.equal(
      diagnostics.find((item) => item.candidateId === "scenic-stage-4")?.rejectionReason,
      "BELOW_ABSOLUTE_QUALITY_FLOOR",
    );
    assert.ok(
      Math.abs(
        candidateBudgetUtilisation(baselineSeconds, baselineSeconds + 25.4 * 60, 30) - 25.4 / 30,
      ) < 1e-12,
    );
  });

  it("cannot rescue incoherent geometry with a higher Scenic Score", () => {
    const coherent = candidate(1, 5_000, 77);
    const incoherent = {
      ...candidate(2, 6_000, 87),
      routeShapeEligible: false,
    };
    const selected = selectRouteCandidate([candidate(0, 4_000, 70), coherent, incoherent], 60);
    assert.equal(selected.selected.originalIndex, 1);
    assert.equal(
      selected.eligible.some((item) => item.originalIndex === 2),
      false,
    );
    const diagnostics = candidateSelectionDiagnostics(
      [candidate(0, 4_000, 70), coherent, incoherent],
      selected,
      60,
    );
    assert.equal(diagnostics.find((item) => item.originalIndex === 1)?.eligible, true);
    assert.equal(
      diagnostics.find((item) => item.originalIndex === 2)?.rejectionReason,
      "INCOHERENT_ROUTE",
    );
  });

  it("keeps the baseline fallback when every generated candidate is incoherent", () => {
    const baseline = candidate(0, 4_000, 70);
    const invalid = { ...candidate(1, 6_000, 99), routeShapeEligible: false };
    const selected = selectRouteCandidate([baseline, invalid], 60);
    assert.equal(selected.selected.originalIndex, 0);
    assert.deepEqual(
      selected.eligible.map((item) => item.originalIndex),
      [0],
    );
  });
  it("keeps the trusted baseline beside an oversized scenic candidate", () => {
    const baseline = { ...candidate(0, 4_000, 70), routeShapeEligible: true };
    const oversizedShape = evaluateRouteCoherence(
      "~".repeat(ROUTE_COHERENCE_MAX_ENCODED_CHARACTERS + 1),
    );
    const oversized = {
      ...candidate(1, 5_000, 99),
      routeShapeEligible: oversizedShape.routeShapeEligible,
    };
    const selected = selectRouteCandidate([baseline, oversized], 60);
    assert.equal(oversizedShape.routeShapeAnalysisStatus, "GEOMETRY_LIMIT_EXCEEDED");
    assert.equal(selected.selected.originalIndex, 0);
  });
  it("recognises a separated corridor even when duration and distance are similar", () => {
    const first = candidate(0, 900, 50).directions;
    const second = candidate(1, 910, 50, first.distanceMeters + 100).directions;
    first.steps = [
      {
        instruction: "Continue",
        distance: "",
        duration: "",
        distanceMeters: 1_000,
        durationSeconds: 60,
        endLat: 51,
        endLng: 0,
      },
    ];
    second.steps = [
      {
        instruction: "Continue",
        distance: "",
        duration: "",
        distanceMeters: 1_000,
        durationSeconds: 60,
        endLat: 51.02,
        endLng: 0,
      },
    ];
    assert.equal(routesAreMeaningfullyDifferent(first, second), true);
  });
  it("expands the duration ceiling for 0, 10, 30 and 60 minutes", () => {
    assert.deepEqual(
      [0, 10, 30, 60].map((minutes) => maximumAllowedDurationSeconds(3_600, minutes)),
      [3_600, 4_200, 5_400, 7_200],
    );
  });
  it("selects the fastest baseline for a zero-minute budget", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50), candidate(1, 620, 90)], 0);
    assert.equal(result.selected.originalIndex, 0);
  });

  it("excludes a candidate adding eleven minutes from a ten-minute budget", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50), candidate(1, 1_260, 90)], 10);
    assert.deepEqual(
      result.eligible.map((item) => item.originalIndex),
      [0],
    );
  });

  it("selects a higher-scoring eligible candidate", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50), candidate(1, 1_080, 70)], 10);
    assert.equal(result.selected.originalIndex, 1);
  });

  it("keeps an over-budget higher-scoring candidate from winning", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50), candidate(1, 1_201, 99)], 10);
    assert.equal(result.selected.originalIndex, 0);
  });

  it("uses duration, distance, then original order as deterministic tie-breaks", () => {
    const result = selectRouteCandidate(
      [candidate(0, 600, 40), candidate(1, 900, 70, 12_000), candidate(2, 900, 70, 11_000)],
      10,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("ignores malformed candidate durations", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50), candidate(1, Number.NaN, 99)], 10);
    assert.equal(result.candidates.length, 1);
    assert.equal(result.selected.originalIndex, 0);
  });

  it("falls back to a valid baseline when an alternative request yields no candidates", () => {
    const result = selectRouteCandidate([candidate(0, 600, 50)], 10);
    assert.equal(result.selected.originalIndex, 0);
    assert.equal(result.candidates.length, 1);
  });

  it("prefers +48 at score 84 over +18 at score 82 for a 60-minute budget", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 50), candidate(1, 4_680, 82), candidate(2, 6_480, 84)],
      60,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("selects a worthwhile candidate using 80% of an 85-minute allowance", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 7_680, 76), candidate(2, 8_820, 90)],
      85,
    );
    assert.equal(result.selected.originalIndex, 1);
    assert.equal(result.measuredExtraTimeSeconds, 68 * 60);
    assert.equal(candidateBudgetUtilisation(3_600, 7_680, 85), 0.8);
  });

  it("preserves a +28-minute candidate when the allowance increases from 30 to 85", () => {
    const candidates = [candidate(0, 3_600, 70), candidate(1, 5_280, 82)];
    const thirty = selectRouteCandidate(candidates, 30);
    const eightyFive = selectRouteCandidate(candidates, 85);
    assert.ok(thirty.eligible.some((item) => item.originalIndex === 1));
    assert.ok(eightyFive.eligible.some((item) => item.originalIndex === 1));
    assert.equal(eightyFive.selected.originalIndex, 1);
  });

  it("uses utilisation before score within the weak time-intent band", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 5_280, 82)],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(
      candidateSelectionDiagnostics(
        [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 5_280, 82)],
        result,
        85,
      ).find((item) => item.selected)?.selectionReason,
      "WEAK_ROUTE_BEST_BALANCE",
    );
  });

  it("prefers a strong target-band route for an 85-minute request", () => {
    const result = selectRouteCandidate(
      [
        candidate(0, 3_600, 70),
        candidate(1, 4_500, 90),
        candidate(2, 5_280, 87),
        candidate(3, 7_800, 84),
      ],
      85,
    );
    assert.equal(result.selected.originalIndex, 3);
    assert.equal(result.timeTargetOutcome, "MEANINGFUL_FALLBACK");
  });

  it("rejects a target-band route with a severe scenic-quality collapse", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 7_800, 40)],
      85,
    );
    assert.equal(result.selected.originalIndex, 1);
    assert.equal(result.timeTargetOutcome, "WEAK_ROUTE_SELECTED");
  });

  it("does not reselect a target-band route that failed the absolute score floor", () => {
    const input = [candidate(0, 3_600, 50), candidate(1, 7_800, 55)];
    const result = selectRouteCandidate(input, 85);
    assert.equal(result.selected.originalIndex, 0);
    assert.equal(result.timeTargetOutcome, "BASELINE_FALLBACK");
    assert.equal(
      candidateSelectionDiagnostics(input, result, 85)[1].rejectionReason,
      "BELOW_ABSOLUTE_QUALITY_FLOOR",
    );
  });

  it("uses utilisation before scenic quality within the target band", () => {
    const result = selectRouteCandidate(
      [
        candidate(0, 3_600, 70),
        candidate(1, 7_500, 84),
        candidate(2, 7_920, 88),
        candidate(3, 8_520, 86),
      ],
      85,
    );
    assert.equal(result.selected.originalIndex, 3);
    assert.equal(
      candidateSelectionDiagnostics(
        [
          candidate(0, 3_600, 70),
          candidate(1, 7_500, 84),
          candidate(2, 7_920, 88),
          candidate(3, 8_520, 86),
        ],
        result,
        85,
      ).find((item) => item.selected)?.selectionReason,
      "TARGET_BAND_HIGHEST_TIME_FULFILMENT",
    );
  });

  it("uses quality and target proximity when no target-band route exists", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 5_280, 88)],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "WEAK_ROUTE_SELECTED");
  });

  it("prefers an acceptable +28-minute route over +10 for a 30-minute request", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_200, 89), candidate(2, 5_280, 84)],
      30,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "TARGET_MET");
  });

  it("enforces the hard maximum for an 85-minute request", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 7_800, 84), candidate(2, 8_760, 99)],
      85,
    );
    assert.equal(result.selected.originalIndex, 1);
    assert.ok(!result.eligible.some((item) => item.originalIndex === 2));
  });

  it("retains a strong +28-minute route when later candidates are weaker or over budget", () => {
    const result = selectRouteCandidate(
      [
        candidate(0, 3_600, 70),
        candidate(1, 5_280, 88),
        candidate(2, 7_680, 80),
        candidate(3, 8_820, 95),
      ],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.ok(result.eligible.some((item) => item.originalIndex === 1));
    assert.ok(!result.eligible.some((item) => item.originalIndex === 3));
  });

  it("diagnoses every candidate without changing selection", () => {
    const baseline = candidate(0, 3_600, 70);
    const duplicate = candidate(1, 3_610, 72, baseline.directions.distanceMeters + 50);
    const valid = candidate(2, 7_680, 76);
    const overBudget = candidate(3, 8_820, 90);
    const input = [baseline, duplicate, valid, overBudget];
    const selection = selectRouteCandidate(input, 85);
    const diagnostics = candidateSelectionDiagnostics(input, selection, 85);
    assert.deepEqual(
      diagnostics.map(
        ({ originalIndex, duplicate: isDuplicate, eligible, selected, rejectionReason }) => ({
          originalIndex,
          duplicate: isDuplicate,
          eligible,
          selected,
          rejectionReason,
        }),
      ),
      [
        {
          originalIndex: 0,
          duplicate: false,
          eligible: true,
          selected: false,
          rejectionReason: "BASELINE_NOT_SELECTED",
        },
        {
          originalIndex: 1,
          duplicate: true,
          eligible: false,
          selected: false,
          rejectionReason: "DUPLICATE_ROUTE",
        },
        {
          originalIndex: 2,
          duplicate: false,
          eligible: true,
          selected: true,
          rejectionReason: null,
        },
        {
          originalIndex: 3,
          duplicate: false,
          eligible: false,
          selected: false,
          rejectionReason: "OVER_TIME_BUDGET",
        },
      ],
    );
    assert.equal(diagnostics[2].addedMinutes, 68);
    assert.equal(diagnostics[2].allowanceUtilisation, 0.8);
  });

  it("prefers substantially better utilisation within the three-point tolerance", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 50), candidate(1, 4_680, 82), candidate(2, 6_480, 81)],
      60,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("lets an absolute-floor target route fulfil the explicit allowance", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 50), candidate(1, 4_680, 82), candidate(2, 6_480, 74)],
      60,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("prefers +23 over +1 when quality is equivalent for a 30-minute budget", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 50), candidate(1, 3_660, 80), candidate(2, 4_980, 79)],
      30,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("classifies measured extra-time utilisation without changing scores", () => {
    assert.equal(candidateBudgetUtilisation(3_600, 4_680, 60), 0.3);
    assert.equal(budgetUtilisationBand(0.3), "weak");
    assert.equal(budgetUtilisationBand(0.5), "acceptable");
    assert.equal(budgetUtilisationBand(0.7), "strong");
    assert.equal(budgetUtilisationBand(0.9), "near-full");
  });

  it("retains 75% as the fallback band boundary", () => {
    assert.equal(MIN_TARGET_UTILISATION, 0.75);
    assert.equal(MIN_ACCEPTABLE_TARGET_SCORE, 60);
  });

  it("selects +70 over +15 and +28 for an 85-minute target when quality is acceptable", () => {
    const result = selectRouteCandidate(
      [
        candidate(0, 3_600, 70),
        candidate(1, 4_500, 90),
        candidate(2, 5_280, 87),
        candidate(3, 7_800, 85),
      ],
      85,
    );
    assert.equal(result.selected.originalIndex, 3);
    assert.equal(result.measuredExtraTimeSeconds, 70 * 60);
    assert.equal(result.timeTargetOutcome, "MEANINGFUL_FALLBACK");
  });

  it("allows a slightly lower-scoring +70 route to beat a score-90 +15 route", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 7_800, 85)],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
  });

  it("uses the absolute floor rather than a relative target-band guardrail", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 7_800, 80)],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "MEANINGFUL_FALLBACK");
  });

  it("uses the best legitimate lower candidate when no target-band route exists", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_500, 88), candidate(2, 5_280, 85)],
      85,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "WEAK_ROUTE_SELECTED");
  });

  it("prefers +28 over a similarly scenic +10 route for a 30-minute target", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 4_200, 88), candidate(2, 5_280, 86)],
      30,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "TARGET_MET");
  });

  it("never selects a candidate one second beyond the hard maximum", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 70), candidate(1, 8_700, 82), candidate(2, 8_701, 99)],
      85,
    );
    assert.equal(result.selected.originalIndex, 1);
    assert.ok(result.eligible.every((item) => item.directions.durationSeconds <= 8_700));
  });

  it("preserves candidate Scenic Scores while duration affects only winner selection", () => {
    const input = [candidate(0, 3_600, 70), candidate(1, 4_500, 90), candidate(2, 7_800, 85)];
    const scoresBefore = input.map((item) => item.scoreResult.total);
    const result = selectRouteCandidate(input, 85);
    assert.deepEqual(
      result.candidates.map((item) => item.scoreResult.total),
      scoresBefore,
    );
    assert.equal(result.selected.score, 85);
  });

  it("retains valid candidates discovered at earlier duration stages", () => {
    const input = [
      candidate(0, 3_600, 70),
      candidate(1, 4_500, 84),
      candidate(2, 5_280, 85),
      candidate(3, 7_800, 86),
    ];
    const result = selectRouteCandidate(input, 85);
    assert.deepEqual(
      result.candidates.map((item) => item.originalIndex),
      [0, 1, 2, 3],
    );
  });

  it("selects a safe +150 score-71 target over a +6 score-78 weak route", () => {
    const result = selectRouteCandidate(
      [
        candidate(0, 3_600, 78),
        candidate(1, 3_960, 78),
        candidate(2, 7_380, 71),
        candidate(3, 10_800, 71),
        candidate(4, 12_600, 71),
      ],
      150,
    );
    assert.equal(result.selected.originalIndex, 4);
    assert.equal(result.timeTargetOutcome, "TARGET_MET");
  });

  it("keeps +63 as a meaningful fallback when larger attempts fail", () => {
    const result = selectRouteCandidate(
      [candidate(0, 3_600, 78), candidate(1, 3_960, 78), candidate(2, 7_380, 71)],
      180,
    );
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(result.timeTargetOutcome, "WEAK_ROUTE_SELECTED");
  });

  it("rejects a sub-60 meaningful route and applies weak fallback policy", () => {
    const input = [candidate(0, 3_600, 78), candidate(1, 3_960, 78), candidate(2, 7_380, 59)];
    const result = selectRouteCandidate(input, 180);
    assert.equal(result.selected.originalIndex, 1);
    assert.equal(
      candidateSelectionDiagnostics(input, result, 180)[2].rejectionReason,
      "BELOW_ABSOLUTE_QUALITY_FLOOR",
    );
  });

  it("selects +63 for 80 and +24 for 30 despite a stronger +6 score", () => {
    assert.equal(
      selectRouteCandidate(
        [candidate(0, 3_600, 78), candidate(1, 3_960, 78), candidate(2, 7_380, 71)],
        80,
      ).selected.originalIndex,
      2,
    );
    assert.equal(
      selectRouteCandidate(
        [candidate(0, 3_600, 78), candidate(1, 3_960, 78), candidate(2, 5_040, 70)],
        30,
      ).selected.originalIndex,
      2,
    );
  });

  it("uses utilisation within both target and meaningful bands", () => {
    const target = selectRouteCandidate(
      [candidate(0, 3_600, 78), candidate(1, 10_800, 75), candidate(2, 12_600, 72)],
      150,
    );
    assert.equal(target.selected.originalIndex, 2);
    const meaningful = selectRouteCandidate(
      [candidate(0, 3_600, 78), candidate(1, 7_380, 70), candidate(2, 9_000, 68)],
      180,
    );
    assert.equal(meaningful.selected.originalIndex, 2);
    assert.equal(meaningful.timeTargetOutcome, "MEANINGFUL_FALLBACK");
  });

  it("selects a worthwhile weak-utilisation route when no stronger band exists", () => {
    const input = [candidate(0, 3_600, 78), candidate(1, 3_960, 78), candidate(2, 6_600, 71)];
    const result = selectRouteCandidate(input, 180);
    assert.equal(result.selected.originalIndex, 2);
    assert.equal(candidateSelectionDiagnostics(input, result, 180)[2].rejectionReason, null);
  });

  it("never selects an evidence-free explicit scenic candidate", () => {
    const evidenceFree = {
      ...candidate(1, 8_460, 90),
      source: "scenik" as const,
      evidence: {
        natural: 0,
        historic: 0,
        cultural: 0,
        coastal: 0,
        viewpoint: 0,
        wildlife: 0,
        food: 0,
        otherPoi: 0,
      },
    };
    const input = [candidate(0, 3_600, 70), evidenceFree];
    const result = selectRouteCandidate(input, 85);
    assert.equal(result.selected.originalIndex, 0);
    assert.equal(
      candidateSelectionDiagnostics(input, result, 85)[1].rejectionReason,
      "EVIDENCE_FREE_ROUTE",
    );
  });

  it("keeps unique and fully tied winners stable across complete input permutations", () => {
    const unique = [
      candidate(0, 3_600, 100, 9_000),
      candidate(1, 3_960, 99, 8_000),
      candidate(2, 7_380, 71, 12_000),
      candidate(3, 10_800, 75, 14_000),
      candidate(4, 12_600, 72, 13_000),
    ];
    const permutations = [
      unique,
      [...unique].reverse(),
      [unique[3], unique[1], unique[4], unique[0], unique[2]],
    ];
    assert.deepEqual(
      permutations.map((items) => selectRouteCandidate(items, 180).selected.originalIndex),
      [4, 4, 4],
    );

    const tied = [
      candidate(0, 3_600, 70, 9_000),
      candidate(7, 10_800, 75, 12_000),
      candidate(4, 10_800, 75, 12_000),
    ];
    assert.equal(selectRouteCandidate(tied, 150).selected.originalIndex, 4);
    assert.equal(selectRouteCandidate([...tied].reverse(), 150).selected.originalIndex, 4);
  });
});
