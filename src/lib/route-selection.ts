import type { ComputedDirections } from "./google-maps.server";
import type { ScenicEvidenceCounts } from "./scenic-waypoint";

export type ScoredRouteCandidate<TScore> = {
  candidateId?: string;
  directions: ComputedDirections;
  score: number;
  scoreResult: TScore;
  originalIndex: number;
  source?: "fastest" | "google" | "scenik";
  selectedWaypointReason?: string | null;
  evidence?: ScenicEvidenceCounts;
  /** Tight travelled-geometry evidence for incremental value, separate from broad scenic context. */
  incrementalEvidence?: ScenicEvidenceCounts;
  routeShapeEligible?: boolean;
};

export type RouteSelection<TScore> = {
  selected: ScoredRouteCandidate<TScore>;
  candidates: ScoredRouteCandidate<TScore>[];
  eligible: ScoredRouteCandidate<TScore>[];
  fastestDurationSeconds: number;
  measuredExtraTimeSeconds: number;
  requestedExtraTimeBudgetSeconds: number;
  /** True only when the selected lower-quality time-commitment fallback uses 90–100%. */
  timeCommitmentTargetSatisfied: boolean;
  timeTargetOutcome:
    | "ZERO_TARGET"
    | "TARGET_MET"
    | "TIME_COMMITMENT_TARGET_FALLBACK"
    | "MEANINGFUL_FALLBACK"
    | "TIME_COMMITMENT_MEANINGFUL_FALLBACK"
    | "WEAK_ROUTE_SELECTED"
    | "BASELINE_FALLBACK"
    | "LONGER_WEAKENED_QUALITY"
    | "NO_TARGET_BAND_ROUTE";
};

export type CandidateSelectionDiagnostic = {
  candidateId: string | null;
  originalIndex: number;
  source: ScoredRouteCandidate<unknown>["source"];
  durationSeconds: number;
  addedMinutes: number;
  allowanceUtilisation: number;
  score: number | null;
  evidenceStrength: number | null;
  evidence: ScenicEvidenceCounts | null;
  duplicate: boolean;
  eligible: boolean;
  preferredQualityEligible: boolean;
  timeCommitmentEligible: boolean;
  baselineScoreImprovement: number | null;
  provisionalTimeCommitmentCandidate: boolean;
  selected: boolean;
  rejectionReason:
    | "INVALID_ROUTE_METRICS"
    | "DUPLICATE_ROUTE"
    | "OVER_TIME_BUDGET"
    | "INCOHERENT_ROUTE"
    | "EVIDENCE_FREE_ROUTE"
    | "NO_INCREMENTAL_VALUE"
    | "BELOW_ABSOLUTE_QUALITY_FLOOR"
    | "BELOW_QUALITY_GUARDRAIL"
    | "BASELINE_NOT_SELECTED"
    | "LOWER_TIME_FULFILMENT_BAND"
    | "LOWER_UTILISATION"
    | "LOWER_SCENIC_SCORE"
    | "DETERMINISTIC_TIEBREAK"
    | null;
  selectionReason:
    | "ZERO_MINUTE_BUDGET"
    | "ONLY_ELIGIBLE_ROUTE"
    | "TARGET_BAND_HIGHEST_TIME_FULFILMENT"
    | "MEANINGFUL_FALLBACK_HIGHEST_UTILISATION"
    | "TIME_COMMITMENT_MEANINGFUL_FALLBACK"
    | "WEAK_ROUTE_BEST_BALANCE"
    | "BASELINE_FALLBACK"
    | "BELOW_TARGET_BEST_BALANCE"
    | null;
};

/** Historical fallback threshold; this is not the primary search stopping target. */
export const MIN_TARGET_UTILISATION = 0.75;
/** Primary construction/stop target; 75% remains a fallback, not completion. */
export const PRIMARY_TARGET_UTILISATION = 0.9;
/** Explicit time intent is meaningfully fulfilled from half of the requested addition. */
export const MIN_MEANINGFUL_TIME_FULFILMENT = 0.5;
/** Evidence-rich fixtures begin around 60; lower target routes are not strong enough to prefer. */
export const MIN_ACCEPTABLE_TARGET_SCORE = 60;
/** A verified route at this floor must outrank lower-quality time consumption. */
export const MIN_BALANCED_FALLBACK_SCORE = 50;
/** A safe, evidence-backed longer route may honour an explicit time commitment at this floor. */
export const MIN_TIME_COMMITMENT_SCORE = 40;
/** A time-commitment fallback must materially improve on the fastest-route Scenic Score. */
export const MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT = 6;
export const MIN_MEANINGFUL_UTILISATION = 0.35;

export type BudgetUtilisationBand = "none" | "weak" | "acceptable" | "strong" | "near-full";

export function candidateBudgetUtilisation(
  fastestDurationSeconds: number,
  candidateDurationSeconds: number,
  requestedExtraMinutes: number,
): number {
  const budgetSeconds =
    Number.isFinite(requestedExtraMinutes) && requestedExtraMinutes > 0
      ? requestedExtraMinutes * 60
      : 0;
  if (budgetSeconds === 0) return 0;
  return Math.max(
    0,
    Math.min(1, (candidateDurationSeconds - fastestDurationSeconds) / budgetSeconds),
  );
}

export function budgetUtilisationBand(utilisation: number): BudgetUtilisationBand {
  if (utilisation <= 0) return "none";
  if (utilisation < 0.35) return "weak";
  if (utilisation < 0.6) return "acceptable";
  if (utilisation < 0.85) return "strong";
  return "near-full";
}

export function maximumAllowedDurationSeconds(
  fastestDurationSeconds: number,
  requestedExtraMinutes: number,
): number {
  const baseline = Math.max(1, Math.round(fastestDurationSeconds));
  const budgetSeconds =
    Number.isFinite(requestedExtraMinutes) && requestedExtraMinutes > 0
      ? Math.min(14_400, Math.round(requestedExtraMinutes * 60))
      : 0;
  return baseline + budgetSeconds;
}

function validMetric(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function routesAreNearIdentical(
  first: ComputedDirections,
  second: ComputedDirections,
): boolean {
  return (
    first.encodedPolyline === second.encodedPolyline ||
    (Math.abs(first.durationSeconds - second.durationSeconds) <= 30 &&
      Math.abs(first.distanceMeters - second.distanceMeters) <= 100)
  );
}

export function routesAreMeaningfullyDifferent(
  first: ComputedDirections,
  second: ComputedDirections,
): boolean {
  const points = (directions: ComputedDirections) =>
    directions.steps.flatMap((step) =>
      Number.isFinite(step.endLat) && Number.isFinite(step.endLng)
        ? [{ lat: step.endLat!, lng: step.endLng! }]
        : [],
    );
  const radians = (value: number) => (value * Math.PI) / 180;
  const distance = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const dLat = radians(b.lat - a.lat);
    const dLng = radians(b.lng - a.lng);
    const value =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6_371_000 * 2 * Math.asin(Math.sqrt(value));
  };
  const firstPoints = points(first);
  const secondPoints = points(second);
  const hasSeparatedGeometry =
    firstPoints.length > 0 &&
    secondPoints.length > 0 &&
    [...firstPoints, ...secondPoints].some((point, index) => {
      const comparison = index < firstPoints.length ? secondPoints : firstPoints;
      return Math.min(...comparison.map((other) => distance(point, other))) >= 1_000;
    });
  return (
    first.encodedPolyline !== second.encodedPolyline &&
    (hasSeparatedGeometry ||
      Math.abs(first.durationSeconds - second.durationSeconds) >= 120 ||
      Math.abs(first.distanceMeters - second.distanceMeters) >= 1_500)
  );
}

/** All providers must add verified value, not merely a few seconds or a high
 * absolute score inherited from evidence shared with the baseline. */
export function hasIncrementalRouteValue<T>(
  baseline: ScoredRouteCandidate<T>,
  candidate: ScoredRouteCandidate<T>,
): boolean {
  return (
    !routesAreNearIdentical(baseline.directions, candidate.directions) &&
    (candidate.score >= baseline.score + MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT ||
      Object.entries(candidate.incrementalEvidence ?? candidate.evidence ?? {}).some(
        ([category, count]) =>
          Number.isFinite(count) &&
          count >
            ((baseline.incrementalEvidence ?? baseline.evidence)?.[
              category as keyof ScenicEvidenceCounts
            ] ?? 0),
      ))
  );
}

/** A measured family improvement may resemble its parent, but must still be
 * genuinely distinct from the baseline and cannot be a true duplicate. Keep
 * the parent available until final scoring decides which version is worthwhile. */
export function improvesSameFamilyRoute(
  baseline: ComputedDirections,
  prior: ComputedDirections,
  next: ComputedDirections,
  allowance: number,
): boolean {
  return (
    !routesAreNearIdentical(prior, next) &&
    routesAreMeaningfullyDifferent(baseline, next) &&
    next.durationSeconds <= maximumAllowedDurationSeconds(baseline.durationSeconds, allowance) &&
    (prior.durationSeconds > maximumAllowedDurationSeconds(baseline.durationSeconds, allowance) ||
      next.durationSeconds > prior.durationSeconds)
  );
}

export function deduplicateCandidates<TScore>(
  candidates: ScoredRouteCandidate<TScore>[],
): ScoredRouteCandidate<TScore>[] {
  const stableCandidates = [...candidates].sort((a, b) => a.originalIndex - b.originalIndex);
  return stableCandidates.filter((candidate, index, all) => {
    if (
      !validMetric(candidate.directions.durationSeconds) ||
      candidate.directions.durationSeconds === 0 ||
      !validMetric(candidate.directions.distanceMeters) ||
      !candidate.directions.encodedPolyline
    ) {
      return false;
    }
    return !all.slice(0, index).some((prior) => {
      return routesAreNearIdentical(prior.directions, candidate.directions);
    });
  });
}

export function selectRouteCandidate<TScore>(
  inputCandidates: ScoredRouteCandidate<TScore>[],
  requestedExtraMinutes: number,
): RouteSelection<TScore> {
  const candidates = deduplicateCandidates(inputCandidates);
  const baseline = candidates.find((candidate) => candidate.originalIndex === 0);
  if (!baseline) throw new Error("BASELINE_ROUTE_UNAVAILABLE");

  const fastestDurationSeconds = Math.max(1, Math.round(baseline.directions.durationSeconds));
  const requestedExtraTimeBudgetSeconds =
    Number.isFinite(requestedExtraMinutes) && requestedExtraMinutes > 0
      ? Math.min(14_400, Math.round(requestedExtraMinutes * 60))
      : 0;
  const ceiling = maximumAllowedDurationSeconds(fastestDurationSeconds, requestedExtraMinutes);
  const eligible = candidates.filter(
    (candidate) =>
      candidate.directions.durationSeconds <= ceiling && candidate.routeShapeEligible !== false,
  );
  const hasRequiredEvidence = (candidate: ScoredRouteCandidate<TScore>) =>
    candidate.evidence != null &&
    Object.values(candidate.evidence).some((count) => Number.isFinite(count) && count > 0);
  const utilisation = (candidate: ScoredRouteCandidate<TScore>) =>
    candidateBudgetUtilisation(
      fastestDurationSeconds,
      candidate.directions.durationSeconds,
      requestedExtraMinutes,
    );
  const safeQualityCandidates = eligible.filter(
    (candidate) =>
      candidate.originalIndex !== baseline.originalIndex &&
      candidate.directions.durationSeconds > fastestDurationSeconds &&
      Number.isFinite(candidate.score) &&
      candidate.score >= MIN_ACCEPTABLE_TARGET_SCORE &&
      hasRequiredEvidence(candidate) &&
      hasIncrementalRouteValue(baseline, candidate),
  );
  const timeCommitmentCandidates = eligible.filter(
    (candidate) =>
      requestedExtraTimeBudgetSeconds > 0 &&
      candidate.originalIndex !== baseline.originalIndex &&
      candidate.directions.durationSeconds > fastestDurationSeconds &&
      Number.isFinite(baseline.score) &&
      Number.isFinite(candidate.score) &&
      Number.isFinite(candidate.score - baseline.score) &&
      candidate.score >= MIN_TIME_COMMITMENT_SCORE &&
      candidate.score >= baseline.score + MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT &&
      hasRequiredEvidence(candidate) &&
      hasIncrementalRouteValue(baseline, candidate) &&
      utilisation(candidate) >= MIN_MEANINGFUL_UTILISATION,
  );
  const targetBandCandidates = safeQualityCandidates.filter(
    (candidate) => utilisation(candidate) >= PRIMARY_TARGET_UTILISATION,
  );
  const worthwhileCandidates = [
    ...safeQualityCandidates,
    ...timeCommitmentCandidates.filter((candidate) => !safeQualityCandidates.includes(candidate)),
  ];
  const strongTimeIntentCandidates = worthwhileCandidates.filter(
    (candidate) => utilisation(candidate) >= PRIMARY_TARGET_UTILISATION,
  );
  const meaningfulTimeIntentCandidates = worthwhileCandidates.filter((candidate) => {
    const value = utilisation(candidate);
    return value >= MIN_MEANINGFUL_TIME_FULFILMENT && value < PRIMARY_TARGET_UTILISATION;
  });
  const weakTimeIntentCandidates = worthwhileCandidates.filter(
    (candidate) => utilisation(candidate) < MIN_MEANINGFUL_TIME_FULFILMENT,
  );

  const deterministicFallbackSort = (
    a: ScoredRouteCandidate<TScore>,
    b: ScoredRouteCandidate<TScore>,
  ) =>
    candidateBudgetUtilisation(
      fastestDurationSeconds,
      b.directions.durationSeconds,
      requestedExtraMinutes,
    ) -
      candidateBudgetUtilisation(
        fastestDurationSeconds,
        a.directions.durationSeconds,
        requestedExtraMinutes,
      ) ||
    b.score - a.score ||
    a.directions.durationSeconds - b.directions.durationSeconds ||
    a.directions.distanceMeters - b.directions.distanceMeters ||
    a.originalIndex - b.originalIndex;

  const selected =
    requestedExtraTimeBudgetSeconds === 0
      ? baseline
      : (() => {
          if (strongTimeIntentCandidates.length > 0)
            return [...strongTimeIntentCandidates].sort(deterministicFallbackSort)[0];
          if (meaningfulTimeIntentCandidates.length > 0)
            return [...meaningfulTimeIntentCandidates].sort(deterministicFallbackSort)[0];
          if (weakTimeIntentCandidates.length > 0)
            return [...weakTimeIntentCandidates].sort(deterministicFallbackSort)[0];
          return baseline;
        })();

  const timeTargetOutcome =
    requestedExtraTimeBudgetSeconds === 0
      ? "ZERO_TARGET"
      : strongTimeIntentCandidates.includes(selected) && safeQualityCandidates.includes(selected)
        ? "TARGET_MET"
        : strongTimeIntentCandidates.includes(selected)
          ? "TIME_COMMITMENT_TARGET_FALLBACK"
          : meaningfulTimeIntentCandidates.includes(selected) &&
              safeQualityCandidates.includes(selected)
            ? "MEANINGFUL_FALLBACK"
            : meaningfulTimeIntentCandidates.includes(selected)
              ? "TIME_COMMITMENT_MEANINGFUL_FALLBACK"
              : weakTimeIntentCandidates.includes(selected)
                ? "WEAK_ROUTE_SELECTED"
                : "BASELINE_FALLBACK";

  const timeCommitmentTargetSatisfied =
    strongTimeIntentCandidates.includes(selected) && !targetBandCandidates.includes(selected);

  return {
    selected,
    candidates,
    eligible: eligible.length ? eligible : [baseline],
    fastestDurationSeconds,
    measuredExtraTimeSeconds: Math.max(
      0,
      Math.round(selected.directions.durationSeconds - fastestDurationSeconds),
    ),
    requestedExtraTimeBudgetSeconds,
    timeCommitmentTargetSatisfied,
    timeTargetOutcome,
  };
}

export function candidateSelectionDiagnostics<TScore>(
  inputCandidates: ScoredRouteCandidate<TScore>[],
  selection: RouteSelection<TScore>,
  requestedExtraMinutes: number,
): CandidateSelectionDiagnostic[] {
  const ceiling = maximumAllowedDurationSeconds(
    selection.fastestDurationSeconds,
    requestedExtraMinutes,
  );
  const baseline = selection.candidates.find((item) => item.originalIndex === 0);
  const selectedUtilisation = candidateBudgetUtilisation(
    selection.fastestDurationSeconds,
    selection.selected.directions.durationSeconds,
    requestedExtraMinutes,
  );
  const fulfilmentBand = (utilisation: number) =>
    utilisation >= PRIMARY_TARGET_UTILISATION
      ? 2
      : utilisation >= MIN_MEANINGFUL_TIME_FULFILMENT
        ? 1
        : 0;
  return inputCandidates.map((candidate, index) => {
    const directions = candidate.directions;
    const invalid =
      !validMetric(directions.durationSeconds) ||
      directions.durationSeconds === 0 ||
      !validMetric(directions.distanceMeters) ||
      !directions.encodedPolyline;
    const duplicate =
      !invalid &&
      inputCandidates
        .slice(0, index)
        .some((prior) => routesAreNearIdentical(prior.directions, directions));
    const routeShapeEligible = candidate.routeShapeEligible !== false;
    const eligible =
      !invalid && !duplicate && routeShapeEligible && directions.durationSeconds <= ceiling;
    const selected = candidate.originalIndex === selection.selected.originalIndex;
    const finiteCandidateScore = Number.isFinite(candidate.score);
    const utilisation = candidateBudgetUtilisation(
      selection.fastestDurationSeconds,
      directions.durationSeconds,
      requestedExtraMinutes,
    );
    const evidenceStrength = candidate.evidence
      ? Object.values(candidate.evidence).reduce((sum, count) => sum + count, 0)
      : null;
    const evidenceFree = (evidenceStrength ?? 0) <= 0;
    const incremental = baseline != null && hasIncrementalRouteValue(baseline, candidate);
    const preferredQualityEligible =
      eligible &&
      utilisation > 0 &&
      finiteCandidateScore &&
      candidate.score >= MIN_ACCEPTABLE_TARGET_SCORE &&
      !evidenceFree &&
      incremental;
    const baselineScoreImprovement =
      finiteCandidateScore && baseline && Number.isFinite(baseline.score)
        ? candidate.score - baseline.score
        : null;
    const timeCommitmentEligible =
      Number.isFinite(requestedExtraMinutes) &&
      requestedExtraMinutes > 0 &&
      eligible &&
      utilisation >= MIN_MEANINGFUL_UTILISATION &&
      candidate.originalIndex !== 0 &&
      candidate.score >= MIN_TIME_COMMITMENT_SCORE &&
      baselineScoreImprovement != null &&
      Number.isFinite(baselineScoreImprovement) &&
      baselineScoreImprovement >= MIN_TIME_COMMITMENT_SCORE_IMPROVEMENT &&
      !evidenceFree &&
      incremental;
    const belowAbsoluteQualityFloor =
      utilisation > 0 && candidate.score < MIN_ACCEPTABLE_TARGET_SCORE && !timeCommitmentEligible;
    const lowerRankReason =
      candidate.originalIndex === baseline?.originalIndex
        ? "BASELINE_NOT_SELECTED"
        : fulfilmentBand(utilisation) < fulfilmentBand(selectedUtilisation)
          ? "LOWER_TIME_FULFILMENT_BAND"
          : utilisation < selectedUtilisation
            ? "LOWER_UTILISATION"
            : finiteCandidateScore && candidate.score < selection.selected.score
              ? "LOWER_SCENIC_SCORE"
              : "DETERMINISTIC_TIEBREAK";
    const rejectionReason = selected
      ? null
      : invalid
        ? "INVALID_ROUTE_METRICS"
        : duplicate
          ? "DUPLICATE_ROUTE"
          : !routeShapeEligible
            ? "INCOHERENT_ROUTE"
            : !eligible
              ? "OVER_TIME_BUDGET"
              : candidate.originalIndex === 0
                ? "BASELINE_NOT_SELECTED"
                : evidenceFree
                  ? "EVIDENCE_FREE_ROUTE"
                  : !incremental
                    ? "NO_INCREMENTAL_VALUE"
                    : belowAbsoluteQualityFloor
                      ? "BELOW_ABSOLUTE_QUALITY_FLOOR"
                      : lowerRankReason;
    const selectionReason = !selected
      ? null
      : requestedExtraMinutes <= 0
        ? "ZERO_MINUTE_BUDGET"
        : selectedUtilisation >= PRIMARY_TARGET_UTILISATION
          ? "TARGET_BAND_HIGHEST_TIME_FULFILMENT"
          : selection.timeTargetOutcome === "MEANINGFUL_FALLBACK"
            ? "MEANINGFUL_FALLBACK_HIGHEST_UTILISATION"
            : selection.timeTargetOutcome === "TIME_COMMITMENT_MEANINGFUL_FALLBACK"
              ? "TIME_COMMITMENT_MEANINGFUL_FALLBACK"
              : selection.timeTargetOutcome === "WEAK_ROUTE_SELECTED"
                ? "WEAK_ROUTE_BEST_BALANCE"
                : "BASELINE_FALLBACK";
    return {
      candidateId: candidate.candidateId ?? null,
      originalIndex: candidate.originalIndex,
      source: candidate.source,
      durationSeconds: directions.durationSeconds,
      addedMinutes:
        Math.round(
          (Math.max(0, directions.durationSeconds - selection.fastestDurationSeconds) / 60) * 10,
        ) / 10,
      allowanceUtilisation: utilisation,
      score: finiteCandidateScore ? candidate.score : null,
      evidenceStrength,
      evidence: candidate.evidence ?? null,
      duplicate,
      eligible,
      preferredQualityEligible,
      timeCommitmentEligible,
      baselineScoreImprovement,
      provisionalTimeCommitmentCandidate: timeCommitmentEligible && !preferredQualityEligible,
      selected,
      rejectionReason,
      selectionReason,
    };
  });
}
