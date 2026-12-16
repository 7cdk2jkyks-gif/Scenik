import type { ScenicCorridorPlan } from "./corridor-exploration";
import { haversineDistanceMeters, isValidLatLng, type LatLng } from "./scenic-waypoint";

/** Bound a local alternative by actual baseline vertices. These anchors are
 * routing constraints, never new Places evidence or a claim of road connectivity.
 * The returned provider geometry must still pass all normal safety/quality gates.
 */
export function shortAlternativeSection(
  plan: ScenicCorridorPlan,
  baseline: LatLng[],
  extraMinutes: number,
  maximumDetourMeters: number,
): ScenicCorridorPlan | null {
  if (!(extraMinutes > 0 && extraMinutes <= 10) || plan.waypoints.length !== 1) return null;
  if (baseline.length < 2 || !baseline.every(isValidLatLng)) return null;
  const waypoint = plan.waypoints[0];
  if (!isValidLatLng(waypoint) || !Number.isFinite(maximumDetourMeters) || maximumDetourMeters <= 0)
    return null;
  let nearest = -1;
  let minimum = Infinity;
  // Find the nearest forward segment, not a distant baseline vertex. Avoid
  // projections outside a segment, which would construct a backwards excursion.
  for (let i = 0; i < baseline.length - 1; i++) {
    const a = baseline[i],
      b = baseline[i + 1];
    const longitudeScale = Math.cos((a.lat * Math.PI) / 180);
    const dx = (b.lng - a.lng) * longitudeScale,
      dy = b.lat - a.lat;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared || Math.abs(b.lng - a.lng) > 180) continue;
    const t =
      ((waypoint.lng - a.lng) * longitudeScale * dx + (waypoint.lat - a.lat) * dy) / lengthSquared;
    if (t < 0 || t > 1 || (i === 0 && t === 0) || (i === baseline.length - 2 && t === 1)) continue;
    const distance = haversineDistanceMeters(waypoint, {
      lat: a.lat + t * dy,
      lng: a.lng + t * (b.lng - a.lng),
    });
    if (distance < minimum) {
      minimum = distance;
      nearest = i;
    }
  }
  if (nearest < 0) return null;
  let first = nearest,
    last = nearest + 1;
  let before = 0,
    after = 0;
  // Keep road vertices, rather than interpolating a point that could snap onto
  // an unrelated road. Short routes naturally use their existing endpoints.
  while (first > 0 && before < 300) {
    before += haversineDistanceMeters(baseline[first], baseline[first - 1]);
    first--;
  }
  while (last < baseline.length - 1 && after < 300) {
    after += haversineDistanceMeters(baseline[last], baseline[last + 1]);
    last++;
  }
  const entry = baseline[first],
    exit = baseline[last];
  let baselineSectionMeters = 0;
  for (let i = first; i < last; i++)
    baselineSectionMeters += haversineDistanceMeters(baseline[i], baseline[i + 1]);
  const sectionMeters =
    haversineDistanceMeters(entry, waypoint) + haversineDistanceMeters(waypoint, exit);
  const detour = Math.max(0, sectionMeters - baselineSectionMeters);
  // A deliberately local construction envelope (2 km at +5, 4 km at +10),
  // not a travel-time estimate. Measured duration remains authoritative.
  const envelope = 400 * extraMinutes;
  if (
    !Number.isFinite(sectionMeters) ||
    sectionMeters > envelope ||
    baselineSectionMeters > envelope ||
    detour > maximumDetourMeters
  )
    return null;
  return { ...plan, section: { entry, exit }, estimatedDetourMeters: detour };
}
