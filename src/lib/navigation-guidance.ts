import { haversineMeters, snapToPath } from "./navigation-geometry";
/** Provider maneuvers are attached to the START of their step, not its end. */
export type ManeuverStep = {
  distanceMeters: number;
  maneuver?: string;
  instruction?: string;
  startLat?: number;
  startLng?: number;
};
export function maneuverLabel(maneuver?: string): string {
  if (!maneuver) return "";
  if (maneuver.toUpperCase().replaceAll("-", "_").includes("ROUNDABOUT")) return "Roundabout";
  return maneuver.replaceAll("_", " ").toLowerCase();
}
export function maneuverText(step: ManeuverStep): string {
  const type = (step.maneuver ?? "").toUpperCase().replaceAll("-", "_");
  const text = (step.instruction ?? "").replace(/<[^>]*>/g, "").trim();
  if (type.includes("ROUNDABOUT")) {
    // Preserve provider exit/road information verbatim; never manufacture an exit.
    return text || "Follow the roundabout signs.";
  }
  if (type.includes("U_TURN") || type.includes("UTURN")) return "Make a U-turn when permitted.";
  const side = type.endsWith("LEFT") ? "left" : type.endsWith("RIGHT") ? "right" : null;
  if (side)
    return `${type.includes("KEEP") || type.includes("FORK") || type.includes("RAMP") ? "Keep" : "Turn"} ${side}.`;
  if (type === "MERGE") return "Merge when safe.";
  if (type === "DEPART") return "Join the highlighted route.";
  if (type === "STRAIGHT") return "Continue straight.";
  if (type === "NAME_CHANGE") return "Continue on this road.";
  if (type === "FERRY") return "Take the ferry.";
  // Unknown provider actions cannot safely be invented or reduced to a turn.
  return text && !/\b(north|south|east|west)\b/i.test(text) ? text : "Follow the route.";
}

export function upcomingManeuver(steps: ManeuverStep[], travelled: number, scale = 1) {
  if (!steps.length) return null;
  let start = 0;
  for (let i = 0; i < steps.length; i++) {
    if (start >= travelled - 8 && (i > 0 || travelled <= 8)) {
      return {
        stepIndex: i,
        distanceToManeuverMeters: Math.max(0, start - travelled),
        step: steps[i],
      };
    }
    start += Math.max(0, steps[i].distanceMeters) * scale;
  }
  return null;
}

/** Verify a complete ordered set of step starts against this route. Ambiguous
 * repeated road positions and missing data disable actionable guidance. */
export function verifiedManeuverPositions(
  steps: ManeuverStep[],
  path: { lat: number; lng: number }[],
  cum: number[],
): number[] | null {
  if (!steps.length || path.length < 2 || cum.length !== path.length) return null;
  const positions: number[] = [];
  for (const step of steps) {
    if (
      !Number.isFinite(step.startLat) ||
      !Number.isFinite(step.startLng) ||
      Math.abs(step.startLat!) > 90 ||
      Math.abs(step.startLng!) > 180
    )
      return null;
    const point = { lat: step.startLat!, lng: step.startLng! };
    const matches: number[] = [];
    for (let i = 0; i < path.length - 1; i++) {
      const projected = snapToPath(point, [path[i], path[i + 1]], [0, cum[i + 1] - cum[i]]);
      // Step starts should lie on the provider's route, not a nearby parallel road.
      if (haversineMeters(point, projected.snapped) <= 15)
        matches.push(cum[i] + projected.traveledMeters);
    }
    if (!matches.length || Math.max(...matches) - Math.min(...matches) > 30) return null;
    const snap = snapToPath(point, path, cum);
    if (positions.length && snap.traveledMeters < positions[positions.length - 1]) return null;
    positions.push(snap.traveledMeters);
  }
  return positions;
}

export function positionedManeuver(
  steps: ManeuverStep[],
  positions: number[] | null,
  travelled: number,
) {
  if (!positions || positions.length !== steps.length || !Number.isFinite(travelled)) return null;
  // DEPART is not an upcoming turn; expose the first real action from the outset.
  const index = positions.findIndex(
    (at, i) => at >= travelled - 8 && steps[i].maneuver?.toUpperCase() !== "DEPART",
  );
  if (index < 0 || !steps[index].maneuver || steps[index].maneuver === "MANEUVER_UNSPECIFIED")
    return null;
  return {
    stepIndex: index,
    distanceToManeuverMeters: Math.max(0, positions[index] - travelled),
    step: steps[index],
  };
}

export function navigationCue(distance: number, units: "mi" | "km") {
  if (!Number.isFinite(distance) || distance < 0 || distance > 500) return null;
  if (distance <= 20) return { threshold: 20, prefix: "" };
  const amount = Math.max(
    10,
    Math.round((units === "mi" ? distance / 0.9144 : distance) / 10) * 10,
  );
  return {
    threshold: distance <= 200 ? 200 : 500,
    prefix: `In about ${amount} ${units === "mi" ? "yards" : "metres"}, `,
  };
}

export type Deviation = { since: number | null; samples: number; lastAttempt: number };
export const initialDeviation = (): Deviation => ({
  since: null,
  samples: 0,
  lastAttempt: -Infinity,
});
export function observeDeviation(
  state: Deviation,
  distance: number,
  accuracy: number,
  now: number,
) {
  if (!Number.isFinite(accuracy) || accuracy > 40 || distance < Math.max(55, accuracy * 2))
    return { state: { ...state, since: null, samples: 0 }, reroute: false };
  const next = { ...state, since: state.since ?? now, samples: state.samples + 1 };
  const reroute = next.samples >= 3 && now - next.since >= 6000 && now - next.lastAttempt >= 60000;
  if (reroute) next.lastAttempt = now;
  return { state: next, reroute };
}

export function freshLocation(timestamp: number, last: number, now: number) {
  return (
    Number.isFinite(timestamp) &&
    timestamp > last &&
    timestamp <= now + 1000 &&
    now - timestamp <= 5000
  );
}

export function arrivalEligible(input: {
  accuracy: number;
  destinationDistance: number;
  remaining: number;
  onRoute: boolean;
  segment: number;
  segmentCount: number;
}) {
  return (
    input.onRoute &&
    input.accuracy <= 25 &&
    input.destinationDistance <= 25 &&
    input.remaining <= 30 &&
    input.segment >= input.segmentCount - 2
  );
}
