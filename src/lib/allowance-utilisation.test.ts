import { describe, expect, test } from "bun:test";
import {
  adaptiveDurationTargetMinutes,
  corridorPlanningSpeed,
  explorationShouldStop,
  positiveAllowanceTargetLadder,
  targetLateralDisplacementMeters,
} from "./corridor-exploration";
import {
  improvesSameFamilyRoute,
  selectRouteCandidate,
  type ScoredRouteCandidate,
} from "./route-selection";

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
function route(index: number, seconds: number, score = 70): ScoredRouteCandidate<null> {
  return {
    originalIndex: index,
    candidateId: `route-${index}`,
    source: "scenik",
    score,
    scoreResult: null,
    evidence: { ...evidence, natural: index === 0 ? 0 : 1 },
    routeShapeEligible: true,
    directions: {
      encodedPolyline: `geometry-${index}`,
      durationSeconds: seconds,
      distanceMeters: 1000 + index * 700,
      duration: "",
      distance: "",
      steps: [],
    },
  };
}

describe("allowance use on short and ordinary baselines", () => {
  for (const allowance of [5, 10, 20, 30, 60, 75])
    for (const baselineSeconds of [120, 1800]) {
      test(`+${allowance}, baseline ${baselineSeconds}s targets ninety percent without accepting padding`, () => {
        const targets = positiveAllowanceTargetLadder(allowance);
        expect(targets[0]).toBe(allowance * 0.9);
        expect(targets.length).toBeLessThanOrEqual(allowance <= 10 ? 2 : allowance < 60 ? 3 : 4);
        expect(Math.max(...targets)).toBeLessThanOrEqual(allowance);
        const baseline = route(0, baselineSeconds, 60);
        const fallback = route(1, baselineSeconds + allowance * 60 * 0.75);
        const target = route(2, baselineSeconds + allowance * 60 * 0.9);
        const unsafe = { ...route(3, baselineSeconds + allowance * 60), routeShapeEligible: false };
        const overBudget = route(4, baselineSeconds + allowance * 60 + 1);
        expect(
          selectRouteCandidate([baseline, fallback, target, unsafe, overBudget], allowance).selected
            .candidateId,
        ).toBe(target.candidateId);
        for (const utilisation of [0.5, 0.75, 0.89, 0.9]) {
          expect(
            explorationShouldStop({
              bestScore: 70,
              bestHighUtilisationScore: 70,
              bestQualityEquivalentUtilisation: utilisation,
              requestedExtraMinutes: allowance,
              stagesExplored: 2,
              stagesRemaining: 1,
            }),
          ).toBe(utilisation >= 0.9);
        }
        for (const source of ["google", "scenik"] as const) {
          const valuedBaseline = { ...baseline, evidence };
          const noValue = { ...target, source, score: baseline.score, evidence };
          expect(
            selectRouteCandidate([valuedBaseline, noValue], allowance).selected.originalIndex,
          ).toBe(0);
        }
        const measuredCorrection = adaptiveDurationTargetMinutes({
          nextTargetMinutes: allowance * 0.9,
          priorIntendedMinutes: allowance * 0.9,
          priorActualMinutes: allowance * 0.5,
          maximumExtraMinutes: allowance,
        });
        expect(measuredCorrection).toBeGreaterThan(allowance * 0.9);
        expect(measuredCorrection).toBeLessThanOrEqual(allowance);
        const overshootCorrection = adaptiveDurationTargetMinutes({
          nextTargetMinutes: allowance,
          priorIntendedMinutes: allowance * 0.9,
          priorActualMinutes: allowance * 1.5,
          maximumExtraMinutes: allowance,
        });
        expect(overshootCorrection).toBeLessThan(allowance);
      });
    }
  test("short slow baseline does not inherit a six-kilometre corridor or highway speed", () => {
    expect(corridorPlanningSpeed(300, 120)).toBe(3);
    const displacement = (targetExtraMinutes: number) =>
      targetLateralDisplacementMeters({
        baselineDistanceMeters: 300,
        baselineDurationSeconds: 120,
        targetExtraMinutes,
      });
    expect(displacement(5)).toBe(450);
    expect(displacement(10)).toBe(900);
  });
  test("same-family refinement can improve by less than two minutes, but true duplicates cannot", () => {
    const baseline = route(0, 120).directions;
    const prior = route(1, 345).directions;
    const next = { ...route(2, 390).directions, distanceMeters: prior.distanceMeters + 200 };
    expect(improvesSameFamilyRoute(baseline, prior, next, 5)).toBe(true);
    expect(
      improvesSameFamilyRoute(
        baseline,
        prior,
        { ...next, encodedPolyline: prior.encodedPolyline },
        5,
      ),
    ).toBe(false);
    expect(
      improvesSameFamilyRoute(
        baseline,
        prior,
        {
          ...next,
          durationSeconds: prior.durationSeconds + 20,
          distanceMeters: prior.distanceMeters + 50,
        },
        5,
      ),
    ).toBe(false);
    expect(improvesSameFamilyRoute(baseline, prior, { ...next, durationSeconds: 421 }, 5)).toBe(
      false,
    );
  });
});
