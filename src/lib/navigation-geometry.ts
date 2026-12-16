const R_EARTH = 6371000;
type LatLngLiteral = { lat: number; lng: number };
function toRad(d: number) {
  return (d * Math.PI) / 180;
}
export function haversineMeters(a: LatLngLiteral, b: LatLngLiteral): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Project point onto segment AB in a local equirectangular plane, return snapped point + t in [0,1]
function projectOnSegment(
  p: LatLngLiteral,
  a: LatLngLiteral,
  b: LatLngLiteral,
): { snapped: LatLngLiteral; t: number } {
  const latRef = toRad((a.lat + b.lat) / 2);
  const ax = a.lng * Math.cos(latRef),
    ay = a.lat;
  const bx = b.lng * Math.cos(latRef),
    by = b.lat;
  const px = p.lng * Math.cos(latRef),
    py = p.lat;
  const dx = bx - ax,
    dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return { snapped: a, t: 0 };
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return { snapped: { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) }, t };
}

export function snapToPath(
  p: LatLngLiteral,
  path: LatLngLiteral[],
  cum: number[],
  range?: { min: number; max: number },
): {
  snapped: LatLngLiteral;
  segmentIndex: number;
  traveledMeters: number;
  distanceMeters: number;
} {
  let best = { snapped: path[0], segmentIndex: 0, traveledMeters: 0, distanceMeters: Infinity };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i],
      b = path[i + 1];
    const { snapped, t } = projectOnSegment(p, a, b);
    const along = cum[i] + t * (cum[i + 1] - cum[i]);
    if (range && (along < range.min || along > range.max)) continue;
    const d = haversineMeters(p, snapped);
    if (d < best.distanceMeters) {
      const segLen = cum[i + 1] - cum[i];
      best = { snapped, segmentIndex: i, traveledMeters: cum[i] + t * segLen, distanceMeters: d };
    }
  }
  return best;
}

export function routeBearing(a: LatLngLiteral, b: LatLngLiteral): number {
  const delta = toRad(b.lng - a.lng);
  return (
    ((Math.atan2(
      Math.sin(delta) * Math.cos(toRad(b.lat)),
      Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
        Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(delta),
    ) *
      180) /
      Math.PI +
      360) %
    360
  );
}
