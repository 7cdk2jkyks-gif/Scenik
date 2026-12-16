import { createRecoveryVertexIndex, createRecoveryWorkBudget } from "./recovery-vertex-index";
import type { ThroughRoadRecoveryCounts } from "./through-road-recovery-diagnostics";
import { effectiveRoutePlanSignature, type ScenicCorridorPlan } from "./corridor-exploration";
import {
  effectiveConstructionMetadata,
  type RecoverableRouteShapeReason,
} from "./route-duration-refinement";
import {
  haversineDistanceMeters as distance,
  isValidLatLng,
  type LatLng,
  type ScenicPlace,
} from "./scenic-waypoint";

/** Request-local road support only: two real evidence places on an already
 * returned alternative, between its departure and forward baseline reconnection.
 * This is a request construction, never proof that a new response is safe. */
export function throughRoadRecovery(input: {
  diagnostics?: ThroughRoadRecoveryCounts;
  plan: ScenicCorridorPlan;
  anchors: LatLng[];
  baseline: LatLng[];
  alternatives: LatLng[][];
  places: ScenicPlace[];
  extraMinutes: number;
  requiredStopCount: number;
  desiredAddedSeconds: number;
  observedAddedSeconds: number;
  rejectionReason: RecoverableRouteShapeReason;
  affectedWaypointIndex: number | null;
  attemptedSignatures: Set<string>;
}): ScenicCorridorPlan | null {
  const count = (key: keyof ThroughRoadRecoveryCounts) => {
    if (input.diagnostics) input.diagnostics[key] += 1;
  };
  count("invocations");
  if (
    input.extraMinutes <= 10 ||
    input.requiredStopCount !== 0 ||
    !Number.isFinite(input.desiredAddedSeconds) ||
    input.desiredAddedSeconds <= 0 ||
    !Number.isFinite(input.observedAddedSeconds) ||
    input.observedAddedSeconds <= 0 ||
    input.baseline.length < 2 ||
    !input.baseline.every(isValidLatLng)
  ) {
    count("inputRejected");
    return null;
  }
  const seeds =
    input.rejectionReason === "WAYPOINT_SPUR"
      ? input.plan.waypoints.filter((_, i) => i === input.affectedWaypointIndex)
      : input.plan.waypoints;
  if (!seeds.length) {
    count("missingSeeds");
    return null;
  }
  const maximumDetour =
    input.plan.estimatedDetourMeters *
    Math.min(1, input.desiredAddedSeconds / input.observedAddedSeconds);
  const budget = createRecoveryWorkBudget();
  let baselineIndex: ReturnType<typeof createRecoveryVertexIndex> = null;
  const limitExit = () => {
    count("comparisonLimitExits");
    return null;
  };
  for (const road of input.alternatives) {
    count("alternativesConsidered");
    if (road.length < 4 || !road.every(isValidLatLng)) {
      count("invalidAlternatives");
      continue;
    }
    baselineIndex ??= createRecoveryVertexIndex(input.baseline, budget);
    if (!baselineIndex) return limitExit();
    const nearest: Array<{ index: number; metres: number }> = [];
    for (const point of road) {
      const match = baselineIndex.nearest(point);
      if (!match) return limitExit();
      nearest.push(match);
    }
    let roadIndex: ReturnType<typeof createRecoveryVertexIndex> = null;
    for (let entry = 0; entry < road.length - 3; entry++) {
      if (nearest[entry].metres > 50 || nearest[entry + 1].metres <= 50) continue;
      let exit = entry + 1;
      while (exit < road.length && nearest[exit].metres > 50) exit++;
      if (exit >= road.length) {
        count("missingReconnections");
        continue;
      }
      if (nearest[exit].index <= nearest[entry].index) {
        count("nonForwardReconnections");
        continue;
      }
      count("forwardSections");
      roadIndex ??= createRecoveryVertexIndex(road, budget);
      if (!roadIndex) return limitExit();
      const supported: Array<{ place: ScenicPlace; vertex: number }> = [];
      for (const place of input.places) {
        if (!isValidLatLng(place) || seeds.some((seed) => seed.id === place.id)) continue;
        const match = roadIndex.nearest(place, entry + 1, exit);
        if (!match) return limitExit();
        if (match.index >= 0 && match.metres < 50) supported.push({ place, vertex: match.index });
      }
      supported.sort((a, b) => a.vertex - b.vertex || a.place.id.localeCompare(b.place.id));
      for (let a = 0; a < supported.length; a++)
        for (let b = a + 1; b < supported.length; b++) {
          count("supportedPlacePairs");
          const first = supported[a],
            last = supported[b];
          if (
            first.vertex === last.vertex ||
            first.place.id === last.place.id ||
            distance(first.place, last.place) < 1000 ||
            !seeds.some(
              (seed) => distance(seed, first.place) <= 2500 || distance(seed, last.place) <= 2500,
            )
          ) {
            count("pairSupportRejected");
            continue;
          }
          let roadMetres = 0,
            baselineMetres = 0;
          for (let i = entry; i < exit; i++) roadMetres += distance(road[i], road[i + 1]);
          for (let i = nearest[entry].index; i < nearest[exit].index; i++)
            baselineMetres += distance(input.baseline[i], input.baseline[i + 1]);
          const detour = roadMetres - baselineMetres;
          if (!(detour > 0 && detour <= maximumDetour)) {
            count("durationEnvelopeRejected");
            continue;
          }
          const insertion = (point: LatLng) => {
            let best = -1,
              minimum = Infinity;
            for (let i = 0; i < input.anchors.length - 1; i++) {
              const d =
                distance(input.anchors[i], point) +
                distance(point, input.anchors[i + 1]) -
                distance(input.anchors[i], input.anchors[i + 1]);
              if (d < minimum) {
                best = i;
                minimum = d;
              }
            }
            return best;
          };
          const waypoints = [first.place, last.place].map((place) => ({
            ...place,
            insertionIndex: insertion(place),
            reason: input.plan.reason,
            estimatedDetourMeters: detour / 2,
          }));
          // The request builder sorts by insertion segment and distance. Reject
          // support whose road order would be reversed by that existing contract.
          if (
            waypoints[0].insertionIndex < 0 ||
            waypoints[1].insertionIndex < waypoints[0].insertionIndex ||
            (waypoints[0].insertionIndex === waypoints[1].insertionIndex &&
              distance(input.anchors[waypoints[0].insertionIndex], waypoints[0]) >=
                distance(input.anchors[waypoints[1].insertionIndex], waypoints[1]))
          ) {
            count("forwardOrderRejected");
            continue;
          }
          const plan: ScenicCorridorPlan = {
            ...input.plan,
            waypoints,
            estimatedDetourMeters: detour,
            section: { entry: road[entry], exit: road[exit] },
            signature: "",
          };
          if (!effectiveConstructionMetadata(plan, input.anchors)) {
            count("metadataRejected");
            continue;
          }
          plan.signature = effectiveRoutePlanSignature(plan, input.anchors);
          if (!input.attemptedSignatures.has(plan.signature)) {
            count("constructionsProduced");
            return plan;
          }
          count("duplicateConstructions");
        }
      entry = exit - 1;
    }
  }
  return null;
}
