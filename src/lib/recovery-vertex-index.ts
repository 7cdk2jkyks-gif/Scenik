import { haversineDistanceMeters, type LatLng } from "./scenic-waypoint";

/** One shared, fail-closed work budget per recovery invocation. Index insertions,
 * bucket probes and candidate inspections all consume the existing 250k ceiling. */
export function createRecoveryWorkBudget() {
  let remaining = 250_000;
  return {
    consume() {
      if (remaining === 0) return false;
      remaining--;
      return true;
    },
  };
}
type WorkBudget = ReturnType<typeof createRecoveryWorkBudget>;

// Cartesian sphere cells avoid longitude wrap and polar special cases. A point
// within 50m geodesic distance has a chord <=50m, hence lies in a neighboring
// cell. A tiny cell-size margin covers floating-point boundary rounding only;
// exact haversine distance remains authoritative for the 50m inclusion gate.
const CELL_METRES = 50.000001;
function cell(point: LatLng): [number, number, number] {
  const lat = (point.lat * Math.PI) / 180,
    lng = (point.lng * Math.PI) / 180;
  const radius = 6_371_000 / CELL_METRES;
  return [
    Math.floor(radius * Math.cos(lat) * Math.cos(lng)),
    Math.floor(radius * Math.cos(lat) * Math.sin(lng)),
    Math.floor(radius * Math.sin(lat)),
  ];
}

/** Indexes original vertices only; never samples, interpolates or snaps. */
export function createRecoveryVertexIndex(vertices: LatLng[], budget: WorkBudget) {
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < vertices.length; i++) {
    if (!budget.consume()) return null;
    const key = cell(vertices[i]).join(":");
    const bucket = buckets.get(key);
    if (bucket) bucket.push(i);
    else buckets.set(key, [i]);
  }
  return {
    nearest(point: LatLng, first = 0, end = vertices.length) {
      const [x, y, z] = cell(point);
      let index = -1,
        metres = Infinity;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            if (!budget.consume()) return null;
            for (const i of buckets.get(`${x + dx}:${y + dy}:${z + dz}`) ?? []) {
              if (!budget.consume()) return null;
              if (i < first || i >= end) continue;
              const d = haversineDistanceMeters(point, vertices[i]);
              if (d <= 50 && (d < metres || (d === metres && i < index))) {
                index = i;
                metres = d;
              }
            }
          }
      return { index, metres };
    },
  };
}
