import {
  haversineDistanceMeters,
  isValidLatLng,
  planScenicWaypointsWithDiagnostics,
  type LatLng,
  type ScenicPlace,
  type ScenicWaypointPlan,
} from "./scenic-waypoint";
import { shortAlternativeSection } from "./small-allowance-section";
import { classifyPlacePreferenceSupport } from "./journey-preferences";
import { MIN_ACCEPTABLE_TARGET_SCORE, PRIMARY_TARGET_UTILISATION } from "./route-selection";

export type ScenicCorridorKind =
  | "forest"
  | "coastline"
  | "viewpoints"
  | "historic"
  | "towns"
  | "national-parks"
  | "lakes"
  | "other";

export type ScenicCorridorPlan = {
  kind: ScenicCorridorKind;
  reason: string;
  waypoints: ScenicWaypointPlan[];
  estimatedDetourMeters: number;
  signature: string;
  section?: { entry: LatLng; exit: LatLng };
};

export type ExplorationStage = {
  radiusMeters: number;
  sampleCap: number;
  cumulativePlaceCap: number;
  cumulativeRouteCap: number;
  planningBudgetMinutes: number;
  targetExtraMinutes: number[];
  attemptRoles: PositiveAllowanceAttemptRole[];
};

export type PositiveAllowanceAttemptRole = {
  targetExtraMinutes: number;
  side: "left" | "right" | "alternating-arc";
  progress: "early" | "middle" | "late" | "distributed";
  waypointForm: "one-waypoint" | "two-waypoint-arc";
  evidencePreference: "preference-match" | "overall-scenic" | "alternate-cluster";
};

export type DurationTargetClassification =
  "SEVERE_UNDERSHOOT" | "MODERATE_UNDERSHOOT" | "TARGET_BAND" | "OVER_BUDGET";

export type DurationAwareCorridorSample = {
  center: LatLng;
  targetExtraMinutes: number;
  lateralDisplacementMeters: number;
  journeyProgress: number;
};

export type OrdinaryPlanningOutcome = "PLANNED" | "EFFECTIVE_COLLISION" | "NO_PLAN";

export type OrdinaryPlanningCounts = {
  scheduled: number;
  processed: number;
  distinct: number;
  collisions: number;
  noPlan: number;
};

export function createOrdinaryPlanningCounter(scheduledTargets: number) {
  const scheduled = Math.max(0, Math.floor(scheduledTargets));
  const counts: OrdinaryPlanningCounts = {
    scheduled,
    processed: 0,
    distinct: 0,
    collisions: 0,
    noPlan: 0,
  };
  return {
    record(outcome: OrdinaryPlanningOutcome): void {
      if (counts.processed >= counts.scheduled) return;
      counts.processed += 1;
      if (outcome === "PLANNED") counts.distinct += 1;
      else if (outcome === "EFFECTIVE_COLLISION") counts.collisions += 1;
      else counts.noPlan += 1;
    },
    snapshot(): OrdinaryPlanningCounts {
      return { ...counts };
    },
  };
}

export function effectivePlanningOutcome(input: {
  plans: ScenicCorridorPlan[];
  rejectedEffectiveCollision: number;
}): { outcome: OrdinaryPlanningOutcome; plan: ScenicCorridorPlan | null } {
  const plan = input.plans[0] ?? null;
  if (plan) return { outcome: "PLANNED", plan };
  return {
    outcome: input.rejectedEffectiveCollision > 0 ? "EFFECTIVE_COLLISION" : "NO_PLAN",
    plan: null,
  };
}

export const EXPLORATION_SCORE_IMPROVEMENT_THRESHOLD = 3;

const MAX_ORDINARY_SCENIC_ROUTE_ATTEMPTS = 5;

const CORRIDOR_ORDER: ScenicCorridorKind[] = [
  "forest",
  "coastline",
  "viewpoints",
  "historic",
  "towns",
  "national-parks",
  "lakes",
  "other",
];

const CORRIDOR_REASON: Record<ScenicCorridorKind, string> = {
  forest: "Forest corridor",
  coastline: "Coastal corridor",
  viewpoints: "Viewpoint corridor",
  historic: "Historic corridor",
  towns: "Town corridor",
  "national-parks": "National park corridor",
  lakes: "Lakeside corridor",
  other: "Scenic corridor",
};

function uniqueIncreasingTargets(targets: number[], maximum: number): number[] {
  return [...new Set(targets.map((target) => Math.max(1, Math.min(maximum, Math.round(target)))))]
    .sort((a, b) => a - b)
    .slice(0, MAX_ORDINARY_SCENIC_ROUTE_ATTEMPTS);
}

function roundToFive(minutes: number): number {
  return Math.max(1, Math.round(minutes / 5) * 5);
}

/**
 * Five ordinary attempts are the maximum: the sixth scenic Routes request is
 * deliberately left available for duration refinement. Small allowances retain fractional targets; larger allowances use five-minute
 * construction increments.
 */
export function positiveAllowanceTargetLadder(extraMinutes: number): number[] {
  const maximum = Math.max(0, Math.min(240, Math.floor(extraMinutes)));
  if (maximum <= 0) return [];
  // Spend the existing slots near the commitment first. Distinct sides/forms
  // remain useful even when their nominal targets are close.
  if (maximum <= 75) {
    const ratios = maximum <= 10 ? [0.9, 1] : maximum < 60 ? [0.9, 1, 0.95] : [0.9, 1, 0.8, 0.95];
    return [...new Set(ratios.map((ratio) => Math.round(maximum * ratio * 10) / 10))];
  }
  if (maximum < 90)
    return uniqueIncreasingTargets([30, 45, 60, 70, roundToFive(maximum * 0.9)], maximum);
  return uniqueIncreasingTargets(
    [30, 60, 70, roundToFive(maximum * 0.75), roundToFive(maximum * 0.9)],
    maximum,
  );
}

export function positiveAllowanceAttemptRoles(targets: number[]): PositiveAllowanceAttemptRole[] {
  const templates: Omit<PositiveAllowanceAttemptRole, "targetExtraMinutes">[] = [
    {
      side: "left",
      progress: "middle",
      waypointForm: "one-waypoint",
      evidencePreference: "preference-match",
    },
    {
      side: "right",
      progress: "middle",
      waypointForm: "one-waypoint",
      evidencePreference: "alternate-cluster",
    },
    {
      side: "alternating-arc",
      progress: "distributed",
      waypointForm: "two-waypoint-arc",
      evidencePreference: "overall-scenic",
    },
    {
      side: "left",
      progress: "distributed",
      waypointForm: "two-waypoint-arc",
      evidencePreference: "preference-match",
    },
    {
      side: "right",
      progress: "distributed",
      waypointForm: "two-waypoint-arc",
      evidencePreference: "alternate-cluster",
    },
  ];
  return targets.map((targetExtraMinutes, index) => ({
    targetExtraMinutes,
    ...templates[Math.min(index, templates.length - 1)],
    ...(index === Math.min(2, targets.length - 1)
      ? { evidencePreference: "overall-scenic" as const }
      : {}),
  }));
}

export function explorationStages(extraMinutes: number): ExplorationStage[] {
  if (extraMinutes <= 0) return [];
  const targets = positiveAllowanceTargetLadder(extraMinutes);
  if (extraMinutes <= 10) {
    return [
      {
        radiusMeters: 900,
        sampleCap: 2,
        cumulativePlaceCap: 14,
        cumulativeRouteCap: 1,
        planningBudgetMinutes: extraMinutes,
        targetExtraMinutes: targets.slice(0, 1),
        attemptRoles: positiveAllowanceAttemptRoles(targets).slice(0, 1),
      },
      {
        radiusMeters: 1_500,
        sampleCap: 3,
        cumulativePlaceCap: 24,
        cumulativeRouteCap: targets.length,
        planningBudgetMinutes: extraMinutes,
        targetExtraMinutes: targets.slice(1, 2),
        attemptRoles: positiveAllowanceAttemptRoles(targets).slice(1, 2),
      },
    ].filter((stage) => stage.targetExtraMinutes.length > 0);
  }
  if (extraMinutes <= 30) {
    return [
      {
        radiusMeters: 1_200,
        sampleCap: 3,
        cumulativePlaceCap: 20,
        cumulativeRouteCap: 1,
        planningBudgetMinutes: extraMinutes,
        targetExtraMinutes: targets.slice(0, 1),
        attemptRoles: positiveAllowanceAttemptRoles(targets).slice(0, 1),
      },
      {
        radiusMeters: 2_300,
        sampleCap: 4,
        cumulativePlaceCap: 34,
        cumulativeRouteCap: 2,
        planningBudgetMinutes: extraMinutes,
        targetExtraMinutes: targets.slice(1, 2),
        attemptRoles: positiveAllowanceAttemptRoles(targets).slice(1, 2),
      },
      {
        radiusMeters: 3_500,
        sampleCap: 5,
        cumulativePlaceCap: 45,
        cumulativeRouteCap: targets.length,
        planningBudgetMinutes: extraMinutes,
        targetExtraMinutes: targets.slice(2, 3),
        attemptRoles: positiveAllowanceAttemptRoles(targets).slice(2, 3),
      },
    ].filter((stage) => stage.targetExtraMinutes.length > 0);
  }
  const stageDefinitions = [
    {
      radiusMeters: 1_200,
      sampleCap: 3,
      cumulativePlaceCap: 20,
    },
    {
      radiusMeters: 2_300,
      sampleCap: 4,
      cumulativePlaceCap: 34,
    },
    {
      radiusMeters: 3_500,
      sampleCap: 5,
      cumulativePlaceCap: 45,
    },
    {
      radiusMeters: 10_000,
      sampleCap: 3,
      cumulativePlaceCap: 70,
    },
  ];
  const stageCount = Math.min(stageDefinitions.length, targets.length);
  const definitions =
    stageCount === 3
      ? [stageDefinitions[0], stageDefinitions[1], stageDefinitions[3]]
      : stageDefinitions.slice(0, stageCount);
  return definitions.map((definition, index) => {
    const isFinal = index === definitions.length - 1;
    const targetExtraMinutes = isFinal ? targets.slice(index) : targets.slice(index, index + 1);
    return {
      ...definition,
      cumulativeRouteCap: isFinal ? targets.length : index + 1,
      planningBudgetMinutes: extraMinutes,
      targetExtraMinutes,
      attemptRoles: positiveAllowanceAttemptRoles(targets).filter((role) =>
        targetExtraMinutes.includes(role.targetExtraMinutes),
      ),
    };
  });
}

export function classifyDurationTargetResult(
  intendedExtraMinutes: number,
  actualExtraMinutes: number,
  maximumExtraMinutes: number,
): DurationTargetClassification {
  if (actualExtraMinutes > maximumExtraMinutes) return "OVER_BUDGET";
  const utilisation = actualExtraMinutes / Math.max(1, intendedExtraMinutes);
  if (utilisation < 0.5) return "SEVERE_UNDERSHOOT";
  if (utilisation < PRIMARY_TARGET_UTILISATION) return "MODERATE_UNDERSHOOT";
  return "TARGET_BAND";
}

export function adaptiveDurationTargetMinutes(input: {
  nextTargetMinutes: number;
  priorIntendedMinutes: number;
  priorActualMinutes: number;
  maximumExtraMinutes: number;
}): number {
  const boundedNextTarget = Math.max(
    0,
    Math.min(input.maximumExtraMinutes, input.nextTargetMinutes),
  );
  const classification = classifyDurationTargetResult(
    input.priorIntendedMinutes,
    input.priorActualMinutes,
    input.maximumExtraMinutes,
  );
  if (classification === "TARGET_BAND") return boundedNextTarget;
  const correction = Math.min(
    1.5,
    Math.max(0.5, input.priorIntendedMinutes / Math.max(1, input.priorActualMinutes)),
  );
  return Math.min(input.maximumExtraMinutes, Math.round(boundedNextTarget * correction));
}

export function corridorPlanningSpeed(distanceMeters: number, durationSeconds: number): number {
  const measured = distanceMeters / Math.max(1, durationSeconds);
  return Number.isFinite(measured) && measured > 0 ? Math.max(3, Math.min(45, measured)) : 16;
}

export function targetLateralDisplacementMeters(input: {
  baselineDistanceMeters: number;
  baselineDurationSeconds: number;
  targetExtraMinutes: number;
}): number {
  const averageMetersPerSecond = corridorPlanningSpeed(
    input.baselineDistanceMeters,
    input.baselineDurationSeconds,
  );
  const targetAdditionalDistance = averageMetersPerSecond * input.targetExtraMinutes * 60;
  return Math.round(Math.max(150, Math.min(70_000, targetAdditionalDistance * 0.5)));
}

const EARTH_RADIUS_METERS = 6_371_008.8;

function normaliseGeneratedLongitude(longitude: number): number {
  const normalised = ((((longitude + 180) % 360) + 360) % 360) - 180;
  return Object.is(normalised, -0) ? 0 : normalised;
}

/** A bounded spherical reach estimate. It is not an estimate of road distance. */
export function geographicDestinationPoint(
  point: LatLng,
  distanceMeters: number,
  bearingDegrees: number,
): LatLng | null {
  if (
    !isValidLatLng(point) ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0 ||
    distanceMeters > 70_000 ||
    !Number.isFinite(bearingDegrees)
  )
    return null;
  const normalisedPoint = { lat: point.lat, lng: normaliseGeneratedLongitude(point.lng) };
  if (distanceMeters === 0) return normalisedPoint;
  const angularDistance = distanceMeters / EARTH_RADIUS_METERS;
  const bearing = ((((bearingDegrees % 360) + 360) % 360) * Math.PI) / 180;
  const latitude = (point.lat * Math.PI) / 180;
  const longitude = (point.lng * Math.PI) / 180;
  const destinationLatitude = Math.asin(
    Math.sin(latitude) * Math.cos(angularDistance) +
      Math.cos(latitude) * Math.sin(angularDistance) * Math.cos(bearing),
  );
  const destinationLongitude =
    longitude +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitude),
      Math.cos(angularDistance) - Math.sin(latitude) * Math.sin(destinationLatitude),
    );
  const result = {
    lat: (destinationLatitude * 180) / Math.PI,
    lng: normaliseGeneratedLongitude((destinationLongitude * 180) / Math.PI),
  };
  return isValidLatLng(result) ? result : null;
}

function initialBearingDegrees(from: LatLng, to: LatLng): number | null {
  if (!isValidLatLng(from) || !isValidLatLng(to)) return null;
  const fromLatitude = (from.lat * Math.PI) / 180;
  const toLatitude = (to.lat * Math.PI) / 180;
  const longitudeDelta = (normaliseGeneratedLongitude(to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(longitudeDelta) * Math.cos(toLatitude);
  const x =
    Math.cos(fromLatitude) * Math.sin(toLatitude) -
    Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(longitudeDelta);
  if (Math.abs(x) < Number.EPSILON && Math.abs(y) < Number.EPSILON) return null;
  return (Math.atan2(y, x) * 180) / Math.PI;
}

function offsetPerpendicular(
  point: LatLng,
  previous: LatLng,
  next: LatLng,
  meters: number,
): LatLng | null {
  const direction = initialBearingDegrees(previous, next);
  if (direction == null) return null;
  return geographicDestinationPoint(point, Math.abs(meters), direction + (meters < 0 ? 90 : -90));
}

function validRating(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 5
    ? value
    : null;
}

function validReviewCount(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

export function deterministicallyRankCorridorEvidence(
  places: ScenicPlace[],
  preferredTypes: ReadonlySet<string> = new Set(),
  evidencePreference: PositiveAllowanceAttemptRole["evidencePreference"] = "preference-match",
  preference?: { moodTypes: ReadonlySet<string>; themeTypes: ReadonlySet<string> },
): ScenicPlace[] {
  return [...places].sort((a, b) => {
    const relevance = (place: ScenicPlace) =>
      Number(
        preferredTypes.has(place.primaryType) ||
          place.types.some((type) => preferredTypes.has(type)),
      );
    const ratingDifference = (validRating(b.rating) ?? -1) - (validRating(a.rating) ?? -1);
    const reviewDifference =
      (validReviewCount(b.userRatingCount) ?? -1) - (validReviewCount(a.userRatingCount) ?? -1);
    const supportTier = (place: ScenicPlace) => {
      if (!preference) return relevance(place) ? 0 : 3;
      const types = [place.primaryType, ...place.types];
      const mood = types.some((type) => preference.moodTypes.has(type));
      const theme = types.some((type) => preference.themeTypes.has(type));
      return mood && theme ? 0 : theme ? 1 : mood ? 2 : 3;
    };
    const preferenceDifference =
      evidencePreference === "overall-scenic" ? 0 : supportTier(a) - supportTier(b);
    const roleDifference =
      evidencePreference === "alternate-cluster" ? a.primaryType.localeCompare(b.primaryType) : 0;
    return (
      preferenceDifference ||
      ratingDifference ||
      reviewDifference ||
      roleDifference ||
      a.primaryType.localeCompare(b.primaryType) ||
      a.id.localeCompare(b.id)
    );
  });
}

export function durationAwareCorridorSamples(input: {
  samples: LatLng[];
  baselineDistanceMeters: number;
  baselineDurationSeconds: number;
  targetExtraMinutes: number[];
  attemptRoles?: PositiveAllowanceAttemptRole[];
}): DurationAwareCorridorSample[] {
  if (input.samples.length === 0 || input.targetExtraMinutes.length === 0) return [];
  return input.samples.flatMap((sample, index) => {
    const targetIndex = Math.min(
      input.targetExtraMinutes.length - 1,
      Math.floor(((index + 1) * input.targetExtraMinutes.length) / input.samples.length),
    );
    const targetExtraMinutes = input.targetExtraMinutes[targetIndex];
    const role = input.attemptRoles?.find(
      (candidate) => candidate.targetExtraMinutes === targetExtraMinutes,
    );
    const lateralDisplacementMeters = targetLateralDisplacementMeters({
      baselineDistanceMeters: input.baselineDistanceMeters,
      baselineDurationSeconds: input.baselineDurationSeconds,
      targetExtraMinutes,
    });
    const center = offsetPerpendicular(
      sample,
      input.samples[Math.max(0, index - 1)],
      input.samples[Math.min(input.samples.length - 1, index + 1)],
      lateralDisplacementMeters *
        (role?.side === "right" || (role?.side === "alternating-arc" && index % 2 === 1) ? -1 : 1),
    );
    if (!center) return [];
    return [
      {
        center,
        targetExtraMinutes,
        lateralDisplacementMeters,
        journeyProgress: (index + 1) / (input.samples.length + 1),
      },
    ];
  });
}

function coordinateKey(point: LatLng): string {
  return `${normaliseGeneratedLongitude(point.lng).toFixed(6)},${point.lat.toFixed(6)}`;
}

export function effectiveRoutePlanSignature(
  plan: ScenicCorridorPlan,
  anchors: LatLng[] = [],
): string {
  const ordered = [...plan.waypoints].sort(
    (a, b) =>
      a.insertionIndex - b.insertionIndex ||
      (anchors[a.insertionIndex]
        ? haversineDistanceMeters(anchors[a.insertionIndex], a) -
            haversineDistanceMeters(anchors[b.insertionIndex], b) ||
          coordinateKey(a).localeCompare(coordinateKey(b))
        : coordinateKey(a).localeCompare(coordinateKey(b))),
  );
  const sectionKey = plan.section
    ? `|section:${coordinateKey(plan.section.entry)}:${coordinateKey(plan.section.exit)}`
    : "";
  return `${ordered.length}|${ordered
    .map((waypoint) => `${waypoint.insertionIndex}:${coordinateKey(waypoint)}`)
    .join("|")}${sectionKey}`;
}

/** Ephemeral, coordinate-free equivalence check for a single stage. Equal
 * displacement vectors imply equal offset centres for the same validated
 * baseline samples, even when the requested minute labels differ. */
export function distinctDurationTargetsBySearchGeometry(input: {
  samples: LatLng[];
  baselineDistanceMeters: number;
  baselineDurationSeconds: number;
  targetExtraMinutes: number[];
  attemptRoles?: PositiveAllowanceAttemptRole[];
}): { targets: number[]; distinctGeometryCount: number; collisionCount: number } {
  const signatures = new Set<string>();
  const targets: number[] = [];
  for (const targetExtraMinutes of input.targetExtraMinutes) {
    const planned = durationAwareCorridorSamples({
      samples: input.samples,
      baselineDistanceMeters: input.baselineDistanceMeters,
      baselineDurationSeconds: input.baselineDurationSeconds,
      targetExtraMinutes: [targetExtraMinutes],
      attemptRoles: input.attemptRoles?.filter(
        (role) => role.targetExtraMinutes === targetExtraMinutes,
      ),
    });
    const role = input.attemptRoles?.find(
      (candidate) => candidate.targetExtraMinutes === targetExtraMinutes,
    );
    const signature = `${role?.side ?? "left"}:${role?.progress ?? "distributed"}:${role?.waypointForm ?? "one-waypoint"}:${planned.length}:${planned
      .map((sample) => Math.round(sample.lateralDisplacementMeters / 100) * 100)
      .join(":")}`;
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    targets.push(targetExtraMinutes);
  }
  return {
    targets,
    distinctGeometryCount: signatures.size,
    collisionCount: input.targetExtraMinutes.length - targets.length,
  };
}

export function createPositiveAllowanceProductionCoordinator<TCandidate>(input: {
  candidates: TCandidate[];
  maximumPlacesRequests?: number;
  maximumRouteRequests?: number;
  onPlacesRequested?: (count: number) => void;
  onRouteRequested?: () => void;
}) {
  const maximumPlacesRequests = input.maximumPlacesRequests ?? 15;
  const maximumRouteRequests = input.maximumRouteRequests ?? 6;
  let placesRequestsStarted = 0;
  let routeRequestsStarted = 0;

  return {
    prepareStage(stage: {
      samples: LatLng[];
      baselineDistanceMeters: number;
      baselineDurationSeconds: number;
      targetExtraMinutes: number[];
      attemptRoles?: PositiveAllowanceAttemptRole[];
    }) {
      const collision = distinctDurationTargetsBySearchGeometry(stage);
      return {
        ...collision,
        samples: durationAwareCorridorSamples({
          ...stage,
          targetExtraMinutes: collision.targets,
          attemptRoles: stage.attemptRoles?.filter((role) =>
            collision.targets.includes(role.targetExtraMinutes),
          ),
        }),
      };
    },
    prepareRoutePlan(
      planning: Parameters<typeof prepareRoleSpecificCorridorPlan>[0],
    ): ReturnType<typeof prepareRoleSpecificCorridorPlan> {
      return prepareRoleSpecificCorridorPlan(planning);
    },
    async collectPlaces<TPlace>(
      centres: LatLng[],
      search: (centre: LatLng, index: number) => Promise<TPlace[]>,
    ): Promise<PromiseSettledResult<TPlace[]>[]> {
      if (placesRequestsStarted + centres.length > maximumPlacesRequests)
        throw new Error("PLACES_REQUEST_CAPACITY_EXHAUSTED");
      placesRequestsStarted += centres.length;
      input.onPlacesRequested?.(centres.length);
      return Promise.allSettled(centres.map((centre, index) => search(centre, index)));
    },
    requestRoute<TResult>(request: () => Promise<TResult>): Promise<TResult> {
      if (routeRequestsStarted >= maximumRouteRequests)
        return Promise.reject(new Error("ROUTE_REQUEST_CAPACITY_EXHAUSTED"));
      routeRequestsStarted += 1;
      input.onRouteRequested?.();
      return Promise.resolve().then(request);
    },
    recordCandidate(candidate: TCandidate): void {
      input.candidates.push(candidate);
    },
    finalise<TResult>(select: (candidates: TCandidate[]) => TResult): TResult {
      return select(input.candidates);
    },
    counts() {
      return {
        placesRequestsStarted,
        routeRequestsStarted,
        remainingRouteRequests: Math.max(0, maximumRouteRequests - routeRequestsStarted),
      };
    },
  };
}

export function selectPlansForDetourTargets(
  plans: ScenicCorridorPlan[],
  targetDetourMeters: number[],
  maximumPlans: number,
): ScenicCorridorPlan[] {
  const remaining = [...plans];
  const selected: ScenicCorridorPlan[] = [];
  for (const target of targetDetourMeters) {
    if (selected.length >= maximumPlans || remaining.length === 0) break;
    remaining.sort(
      (a, b) =>
        Math.abs(a.estimatedDetourMeters - target) - Math.abs(b.estimatedDetourMeters - target) ||
        a.estimatedDetourMeters - b.estimatedDetourMeters ||
        a.signature.localeCompare(b.signature),
    );
    selected.push(remaining.shift()!);
  }
  return selected.concat(remaining).slice(0, Math.max(0, maximumPlans));
}

export function corridorKindForPlace(place: ScenicPlace): ScenicCorridorKind {
  const types = new Set([place.primaryType, ...place.types]);
  if (["woods", "nature_preserve"].some((type) => types.has(type))) return "forest";
  if (["beach", "marina"].some((type) => types.has(type))) return "coastline";
  if (["scenic_spot", "observation_deck"].some((type) => types.has(type))) return "viewpoints";
  if (
    ["historical_place", "historical_landmark", "castle", "history_museum", "museum"].some((type) =>
      types.has(type),
    )
  )
    return "historic";
  if (types.has("locality")) return "towns";
  if (["national_park", "state_park"].some((type) => types.has(type))) return "national-parks";
  if (["lake", "river"].some((type) => types.has(type))) return "lakes";
  return "other";
}

function waypointCorridorSide(
  waypoint: ScenicWaypointPlan,
  anchors: LatLng[],
): "left" | "right" | null {
  const start = anchors[waypoint.insertionIndex];
  const end = anchors[waypoint.insertionIndex + 1];
  if (!start || !end) return null;
  const corridorBearing = initialBearingDegrees(start, end);
  const waypointBearing = initialBearingDegrees(start, waypoint);
  if (corridorBearing == null || waypointBearing == null) return null;
  const difference = ((((waypointBearing - corridorBearing + 540) % 360) + 360) % 360) - 180;
  if (Math.abs(Math.sin((difference * Math.PI) / 180)) < 1e-6) return null;
  return difference < 0 ? "left" : "right";
}

type ForwardCorridorPairTopology = {
  orderedWaypoints: [ScenicWaypointPlan, ScenicWaypointPlan];
  topologyTier: 0 | 1 | 2;
  longitudinalSeparationMeters: number;
  connectorForwardRatio: number;
};

const MIN_PAIR_FORWARD_SEPARATION_METERS = 1_000;
const MIN_STRONG_CONNECTOR_FORWARD_RATIO = 0.35;
const MIN_ACCEPTABLE_CONNECTOR_FORWARD_RATIO = 0.2;
const MAX_PAIR_REVIEW_COUNT = 100_000_000;

function wrappedLongitudeDelta(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

/** Request-local projection only: provider geometry remains authoritative for road connectivity. */
export function waypointForwardProjection(
  waypoint: ScenicWaypointPlan,
  anchors: LatLng[],
): { progressMeters: number; lateralOffsetMeters: number } | null {
  const start = anchors[waypoint.insertionIndex];
  const end = anchors[waypoint.insertionIndex + 1];
  if (!start || !end || !isValidLatLng(waypoint)) return null;
  const referenceLatitudeRadians = (((start.lat + end.lat) / 2) * Math.PI) / 180;
  const longitudeScale = 111_320 * Math.cos(referenceLatitudeRadians);
  if (!Number.isFinite(longitudeScale) || Math.abs(longitudeScale) < 1) return null;
  const segmentEast = wrappedLongitudeDelta(start.lng, end.lng) * longitudeScale;
  const segmentNorth = (end.lat - start.lat) * 111_320;
  const pointEast = wrappedLongitudeDelta(start.lng, waypoint.lng) * longitudeScale;
  const pointNorth = (waypoint.lat - start.lat) * 111_320;
  const squaredLength = segmentEast ** 2 + segmentNorth ** 2;
  if (!Number.isFinite(squaredLength) || squaredLength < 10_000) return null;
  const segmentProgressLength = haversineDistanceMeters(start, end);
  if (
    !Number.isFinite(segmentProgressLength) ||
    segmentProgressLength < 100 ||
    segmentProgressLength >= Math.PI * 6_371_000 - 1
  )
    return null;
  const fraction = (pointEast * segmentEast + pointNorth * segmentNorth) / squaredLength;
  if (!Number.isFinite(fraction)) return null;
  const boundedFraction = Math.max(0, Math.min(1, fraction));
  const projectionPlaneSegmentLength = Math.sqrt(squaredLength);
  const cumulativeBefore = anchors
    .slice(0, waypoint.insertionIndex)
    .reduce((sum, anchor, index) => sum + haversineDistanceMeters(anchor, anchors[index + 1]), 0);
  const cross = segmentEast * pointNorth - segmentNorth * pointEast;
  const lateralOffsetMeters = cross / projectionPlaneSegmentLength;
  // Progress uses the same haversine metric for completed and active segments. This makes the
  // shared end(i)/start(i + 1) boundary identical apart from floating-point round-off.
  const progressMeters = cumulativeBefore + boundedFraction * segmentProgressLength;
  return Number.isFinite(progressMeters) && Number.isFinite(lateralOffsetMeters)
    ? { progressMeters, lateralOffsetMeters }
    : null;
}

function forwardCorridorPairTopology(
  pair: [ScenicWaypointPlan, ScenicWaypointPlan],
  anchors: LatLng[],
): ForwardCorridorPairTopology | null {
  const projected = pair.map((waypoint) => ({
    waypoint,
    projection: waypointForwardProjection(waypoint, anchors),
  }));
  if (projected.some(({ projection }) => projection == null)) {
    const orderedWaypoints = [...pair].sort(
      (a, b) => a.insertionIndex - b.insertionIndex || a.id.localeCompare(b.id),
    ) as [ScenicWaypointPlan, ScenicWaypointPlan];
    if (orderedWaypoints[0].insertionIndex === orderedWaypoints[1].insertionIndex) return null;
    return {
      orderedWaypoints,
      topologyTier: 2,
      longitudinalSeparationMeters: 0,
      connectorForwardRatio: 0,
    };
  }
  projected.sort(
    (a, b) =>
      a.projection!.progressMeters - b.projection!.progressMeters ||
      a.waypoint.id.localeCompare(b.waypoint.id),
  );
  const [first, second] = projected as [
    {
      waypoint: ScenicWaypointPlan;
      projection: NonNullable<(typeof projected)[number]["projection"]>;
    },
    {
      waypoint: ScenicWaypointPlan;
      projection: NonNullable<(typeof projected)[number]["projection"]>;
    },
  ];
  const longitudinalSeparationMeters =
    second.projection.progressMeters - first.projection.progressMeters;
  // Distinct insertion segments establish ordering. Near-equal boundary projections are ranked
  // down rather than rejected because straight-line geometry cannot prove road disconnection.
  const connectorDistanceMeters = haversineDistanceMeters(first.waypoint, second.waypoint);
  if (!Number.isFinite(connectorDistanceMeters) || connectorDistanceMeters < 1_000) return null;
  const connectorForwardRatio = Math.max(
    0,
    Math.min(1, longitudinalSeparationMeters / connectorDistanceMeters),
  );
  const minimumLateralOffset = Math.min(
    Math.abs(first.projection.lateralOffsetMeters),
    Math.abs(second.projection.lateralOffsetMeters),
  );
  const meaningfulLongitudinalProgress =
    longitudinalSeparationMeters >= MIN_PAIR_FORWARD_SEPARATION_METERS &&
    longitudinalSeparationMeters >= minimumLateralOffset * 0.15;
  const topologyTier: 0 | 1 | 2 =
    meaningfulLongitudinalProgress && connectorForwardRatio >= MIN_STRONG_CONNECTOR_FORWARD_RATIO
      ? 0
      : connectorForwardRatio >= MIN_ACCEPTABLE_CONNECTOR_FORWARD_RATIO
        ? 1
        : 2;
  return {
    orderedWaypoints: [first.waypoint, second.waypoint],
    topologyTier,
    longitudinalSeparationMeters,
    connectorForwardRatio,
  };
}

function pairPreferenceTier(
  pair: readonly ScenicWaypointPlan[],
  preference?: { moodTypes: ReadonlySet<string>; themeTypes: ReadonlySet<string> },
): number {
  return preference
    ? pair.reduce(
        (sum, waypoint) => sum + classifyPlacePreferenceSupport(waypoint, preference).tier,
        0,
      )
    : 0;
}

function pairRatingQuality(pair: readonly ScenicWaypointPlan[]): number {
  return pair.reduce(
    (sum, waypoint) =>
      sum +
      (typeof waypoint.rating === "number" &&
      Number.isFinite(waypoint.rating) &&
      waypoint.rating >= 0 &&
      waypoint.rating <= 5
        ? waypoint.rating
        : -1),
    0,
  );
}

function pairReviewQuality(pair: readonly ScenicWaypointPlan[]): number {
  return pair.reduce((sum, waypoint) => {
    const count = waypoint.userRatingCount;
    return (
      sum +
      (typeof count === "number" &&
      Number.isFinite(count) &&
      count >= 0 &&
      count <= MAX_PAIR_REVIEW_COUNT
        ? Math.floor(count)
        : -1)
    );
  }, 0);
}

export function buildCorridorPlans(input: {
  places: ScenicPlace[];
  anchors: LatLng[];
  maximumEstimatedDetourMeters: number;
  maximumPlans: number;
  attemptedSignatures?: ReadonlySet<string>;
  attemptedKinds?: ReadonlySet<ScenicCorridorKind>;
  targetDetourMeters?: number[];
  attemptRole?: PositiveAllowanceAttemptRole;
  preference?: { moodTypes: ReadonlySet<string>; themeTypes: ReadonlySet<string> };
}): {
  plans: ScenicCorridorPlan[];
  considered: number;
  rejectedDuplicate: number;
  rejectedBacktracking: number;
  rejectedEffectiveCollision: number;
} {
  const planning = planScenicWaypointsWithDiagnostics(
    input.places,
    input.anchors,
    input.maximumEstimatedDetourMeters,
    input.places.length,
    input.preference,
  );
  const groups = new Map<ScenicCorridorKind, ScenicWaypointPlan[]>();
  for (const waypoint of planning.plans) {
    const kind = corridorKindForPlace(waypoint);
    const group = groups.get(kind) ?? [];
    group.push(waypoint);
    groups.set(kind, group);
  }

  const proposals: ScenicCorridorPlan[] = [];
  const pairTopologyBySignature = new Map<string, ForwardCorridorPairTopology>();
  const addPairProposal = (
    kind: ScenicCorridorKind,
    pair: [ScenicWaypointPlan, ScenicWaypointPlan],
  ) => {
    const topology = forwardCorridorPairTopology(pair, input.anchors);
    if (!topology) return;
    const estimatedDetourMeters = topology.orderedWaypoints.reduce(
      (sum, waypoint) => sum + waypoint.estimatedDetourMeters,
      0,
    );
    if (estimatedDetourMeters > input.maximumEstimatedDetourMeters) return;
    const proposal = {
      kind,
      reason: CORRIDOR_REASON[kind],
      waypoints: topology.orderedWaypoints,
      estimatedDetourMeters,
      signature: "",
    };
    proposal.signature = effectiveRoutePlanSignature(proposal, input.anchors);
    if (proposals.some((plan) => plan.signature === proposal.signature)) return;
    pairTopologyBySignature.set(proposal.signature, topology);
    proposals.push(proposal);
  };
  for (const kind of CORRIDOR_ORDER) {
    const waypoints = groups.get(kind) ?? [];
    if (waypoints.length === 0) continue;
    const pair = waypoints.slice(0, 2) as ScenicWaypointPlan[];
    const proposalCountBeforePair = proposals.length;
    if (pair.length === 2) addPairProposal(kind, pair as [ScenicWaypointPlan, ScenicWaypointPlan]);
    if (pair.length !== 2 || proposals.length === proposalCountBeforePair) {
      const waypoint = waypoints[0];
      const proposal = {
        kind,
        reason: CORRIDOR_REASON[kind],
        waypoints: [waypoint],
        estimatedDetourMeters: waypoint.estimatedDetourMeters,
        signature: "",
      };
      proposal.signature = effectiveRoutePlanSignature(proposal, input.anchors);
      proposals.push(proposal);
    }
  }
  for (const kind of CORRIDOR_ORDER) {
    const waypoints = groups.get(kind) ?? [];
    for (const waypoint of waypoints.slice(
      0,
      input.targetDetourMeters?.length ? waypoints.length : 2,
    )) {
      const proposal = {
        kind,
        reason: CORRIDOR_REASON[kind],
        waypoints: [waypoint],
        estimatedDetourMeters: waypoint.estimatedDetourMeters,
        signature: "",
      };
      proposal.signature = effectiveRoutePlanSignature(proposal, input.anchors);
      if (proposals.some((plan) => plan.signature === proposal.signature)) continue;
      proposals.push(proposal);
    }
    if (input.targetDetourMeters?.length) {
      for (let first = 0; first < waypoints.length; first += 1) {
        for (let second = first + 1; second < waypoints.length; second += 1) {
          const pair = [waypoints[first], waypoints[second]] as [
            ScenicWaypointPlan,
            ScenicWaypointPlan,
          ];
          if (
            pair[0].insertionIndex === pair[1].insertionIndex ||
            haversineDistanceMeters(pair[0], pair[1]) < 1_000
          )
            continue;
          addPairProposal(kind, pair);
        }
      }
    }
  }

  const attempted = input.attemptedSignatures ?? new Set<string>();
  const attemptedKinds = input.attemptedKinds ?? new Set<ScenicCorridorKind>();
  const requestedFormPlans = input.attemptRole
    ? proposals.filter((plan) =>
        input.attemptRole?.waypointForm === "two-waypoint-arc"
          ? plan.waypoints.length === 2 &&
            plan.waypoints[0].insertionIndex !== plan.waypoints[1].insertionIndex
          : plan.waypoints.length === 1,
      )
    : proposals;
  const formPlans =
    requestedFormPlans.length > 0 || input.attemptRole?.waypointForm !== "two-waypoint-arc"
      ? requestedFormPlans
      : proposals.filter((plan) => plan.waypoints.length === 1);
  const progressPlans = input.attemptRole
    ? formPlans.filter((plan) => {
        const progress = plan.waypoints.map(
          (waypoint) => (waypoint.insertionIndex + 0.5) / Math.max(1, input.anchors.length - 1),
        );
        if (input.attemptRole?.progress === "early") return progress.every((value) => value <= 0.5);
        if (input.attemptRole?.progress === "late") return progress.every((value) => value >= 0.5);
        if (input.attemptRole?.progress === "middle")
          return progress.every((value) => value >= 0.25 && value <= 0.75);
        return Math.min(...progress) < 0.5 && Math.max(...progress) > 0.5;
      })
    : formPlans;
  const progressCompatiblePlans = progressPlans.length > 0 ? progressPlans : formPlans;
  const orientationPlans = input.attemptRole
    ? progressCompatiblePlans.filter((plan) => {
        if (plan.waypoints.length === 1) return true;
        const sides = plan.waypoints.map((waypoint) =>
          waypointCorridorSide(waypoint, input.anchors),
        );
        if (sides.some((side) => side == null)) return false;
        if (input.attemptRole?.side === "left") return sides.every((side) => side === "left");
        if (input.attemptRole?.side === "right") return sides.every((side) => side === "right");
        return sides.length === 2 && new Set(sides).size === 2;
      })
    : progressCompatiblePlans;
  const roleFallbackPlans =
    input.attemptRole?.waypointForm === "two-waypoint-arc" && orientationPlans.length === 0
      ? proposals.filter((plan) => {
          if (plan.waypoints.length !== 1) return false;
          if (input.attemptRole?.side === "alternating-arc") return true;
          return waypointCorridorSide(plan.waypoints[0], input.anchors) === input.attemptRole?.side;
        })
      : [];
  // Fail closed rather than spending a Routes request on a construction whose
  // verified Places do not match the requested forward side/orientation. A
  // one-waypoint fallback remains valid when no coherent requested arc exists.
  const rolePlans = orientationPlans.length > 0 ? orientationPlans : roleFallbackPlans;
  const availablePlans = rolePlans
    .filter((plan) => !attempted.has(plan.signature))
    .sort((a, b) => {
      if (input.attemptRole?.waypointForm !== "two-waypoint-arc")
        return Number(attemptedKinds.has(a.kind)) - Number(attemptedKinds.has(b.kind));
      const topologyA = pairTopologyBySignature.get(a.signature);
      const topologyB = pairTopologyBySignature.get(b.signature);
      if (!topologyA && !topologyB) return a.signature.localeCompare(b.signature);
      const target = input.targetDetourMeters?.[0] ?? 0;
      // Exact deterministic pair order after feasibility/role filtering:
      // topology, longitudinal progress, pair preference, rating, bounded reviews,
      // requested-detour suitability, prior-kind novelty, stable request-local signature.
      return (
        (topologyA?.topologyTier ?? 3) - (topologyB?.topologyTier ?? 3) ||
        (topologyB?.longitudinalSeparationMeters ?? 0) -
          (topologyA?.longitudinalSeparationMeters ?? 0) ||
        pairPreferenceTier(a.waypoints, input.preference) -
          pairPreferenceTier(b.waypoints, input.preference) ||
        pairRatingQuality(b.waypoints) - pairRatingQuality(a.waypoints) ||
        pairReviewQuality(b.waypoints) - pairReviewQuality(a.waypoints) ||
        Math.abs(a.estimatedDetourMeters - target) - Math.abs(b.estimatedDetourMeters - target) ||
        a.signature.localeCompare(b.signature)
      );
    });
  const rejectedEffectiveCollision =
    rolePlans.length > 0 &&
    availablePlans.length === 0 &&
    rolePlans.some((plan) => attempted.has(plan.signature))
      ? 1
      : 0;
  return {
    ...planning,
    rejectedEffectiveCollision,
    plans:
      input.targetDetourMeters?.length && input.maximumPlans > 0
        ? input.attemptRole?.waypointForm === "two-waypoint-arc" &&
          availablePlans.some((plan) => pairTopologyBySignature.has(plan.signature))
          ? availablePlans.slice(0, input.maximumPlans)
          : selectPlansForDetourTargets(
              availablePlans,
              input.targetDetourMeters,
              input.maximumPlans,
            )
        : availablePlans.slice(0, input.maximumPlans),
  };
}

/** Production preparation boundary between returned Places evidence and a Routes request. */
export function prepareRoleSpecificCorridorPlan(input: {
  places: ScenicPlace[];
  preferredTypes: ReadonlySet<string>;
  anchors: LatLng[];
  maximumEstimatedDetourMeters: number;
  attemptedSignatures: ReadonlySet<string>;
  attemptedKinds: ReadonlySet<ScenicCorridorKind>;
  targetDetourMeters: number[];
  attemptRole: PositiveAllowanceAttemptRole;
  shortSection?: { baseline: LatLng[]; extraMinutes: number };
  preference?: { moodTypes: ReadonlySet<string>; themeTypes: ReadonlySet<string> };
}): ReturnType<typeof buildCorridorPlans> {
  const planning = buildCorridorPlans({
    places: deterministicallyRankCorridorEvidence(
      input.places,
      input.preferredTypes,
      input.attemptRole.evidencePreference,
      input.preference,
    ),
    anchors: input.anchors,
    maximumEstimatedDetourMeters: input.maximumEstimatedDetourMeters,
    maximumPlans: input.shortSection ? input.places.length : 1,
    attemptedSignatures: input.shortSection ? new Set() : input.attemptedSignatures,
    attemptedKinds: input.attemptedKinds,
    targetDetourMeters: input.targetDetourMeters,
    attemptRole: input.attemptRole,
    preference:
      input.attemptRole.evidencePreference === "overall-scenic" ? undefined : input.preference,
  });
  if (!input.shortSection) return planning;
  const localPlans = planning.plans.flatMap((plan) => {
    const local = shortAlternativeSection(
      plan,
      input.shortSection!.baseline,
      input.shortSection!.extraMinutes,
      Math.min(input.maximumEstimatedDetourMeters, ...input.targetDetourMeters),
    );
    if (!local) return [];
    local.signature = effectiveRoutePlanSignature(local, input.anchors);
    return [local];
  });
  // Prefer a short excursion; subsequent attempts keep the same duration-feedback
  // budget and request cap, and cannot repeat a submitted section.
  localPlans.sort(
    (a, b) =>
      a.estimatedDetourMeters - b.estimatedDetourMeters || a.signature.localeCompare(b.signature),
  );
  const available = localPlans.filter((plan) => !input.attemptedSignatures.has(plan.signature));
  return {
    ...planning,
    rejectedEffectiveCollision: localPlans.length > 0 && available.length === 0 ? 1 : 0,
    plans: available.slice(0, 1),
  };
}

export function corridorWaypointsWithRequiredStops(
  requiredStops: LatLng[],
  anchors: LatLng[],
  plan: ScenicCorridorPlan,
): LatLng[] {
  if (plan.section && requiredStops.length === 0) {
    return [
      ...(haversineDistanceMeters(plan.section.entry, anchors[0]) > 1 ? [plan.section.entry] : []),
      ...plan.waypoints.map(({ lat, lng }) => ({ lat, lng })),
      ...(haversineDistanceMeters(plan.section.exit, anchors[anchors.length - 1]) > 1
        ? [plan.section.exit]
        : []),
    ];
  }
  const inserted = [...plan.waypoints].sort(
    (a, b) =>
      a.insertionIndex - b.insertionIndex ||
      haversineDistanceMeters(anchors[a.insertionIndex], a) -
        haversineDistanceMeters(anchors[b.insertionIndex], b) ||
      coordinateKey(a).localeCompare(coordinateKey(b)),
  );
  const result = [...requiredStops];
  inserted.forEach((waypoint, offset) => {
    result.splice(waypoint.insertionIndex + offset, 0, { lat: waypoint.lat, lng: waypoint.lng });
  });
  return result;
}

export function budgetUtilisation(
  baselineDurationSeconds: number,
  candidateDurationSeconds: number,
  extraMinutes: number,
): number {
  if (extraMinutes <= 0) return 0;
  return Math.max(
    0,
    (candidateDurationSeconds - baselineDurationSeconds) / Math.max(1, extraMinutes * 60),
  );
}

export function isTargetBudgetCandidate(utilisation: number): boolean {
  return utilisation >= PRIMARY_TARGET_UTILISATION && utilisation <= 1;
}

export function didCompleteFullAllowanceSearch(input: {
  explorationExhausted: boolean;
  candidateRequestFailed: boolean;
  scenicRouteRequestsAttempted: number;
  intendedScenicRouteRequests: number;
  longerEligibleCandidateEvaluated: boolean;
}): boolean {
  return (
    input.explorationExhausted &&
    !input.candidateRequestFailed &&
    input.scenicRouteRequestsAttempted >= input.intendedScenicRouteRequests &&
    input.longerEligibleCandidateEvaluated
  );
}

export function explorationShouldStop(input: {
  bestScore: number;
  bestHighUtilisationScore: number;
  bestQualityEquivalentUtilisation: number;
  requestedExtraMinutes: number;
  stagesExplored: number;
  stagesRemaining: number;
  scoreImprovementThreshold?: number;
}): boolean {
  if (input.stagesRemaining <= 0) return true;
  if (input.bestQualityEquivalentUtilisation < PRIMARY_TARGET_UTILISATION) return false;
  const hasStrongQualityEquivalentCandidate =
    input.bestHighUtilisationScore >= MIN_ACCEPTABLE_TARGET_SCORE &&
    input.bestHighUtilisationScore >= input.bestScore - EXPLORATION_SCORE_IMPROVEMENT_THRESHOLD;
  if (hasStrongQualityEquivalentCandidate && input.stagesExplored >= 2) return true;
  const threshold = input.scoreImprovementThreshold ?? EXPLORATION_SCORE_IMPROVEMENT_THRESHOLD;
  return (
    100 - input.bestScore <= Math.max(0, threshold) &&
    input.bestQualityEquivalentUtilisation >= PRIMARY_TARGET_UTILISATION
  );
}
