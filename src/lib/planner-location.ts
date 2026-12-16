/** Device coordinates retained locally by the planner, without provider lookup. */
export function plannerCoordinates(
  address: string,
): { lat: number; lng: number; formatted: string } | null {
  const coordinates = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(address);
  if (!coordinates) return null;
  const lat = Number(coordinates[1]);
  const lng = Number(coordinates[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error("Invalid location coordinates");
  return { lat, lng, formatted: `${lat},${lng}` };
}

/** Routing strings remain exact; presentation never falls back to coordinates. */
export function plannerOriginLabel(origin: string, resolved?: string | null): string {
  try {
    if (!plannerCoordinates(origin)) return origin;
  } catch {
    return origin;
  }
  const label = resolved?.trim();
  if (!label || /^[-\d.]+\s*,\s*[-\d.]+$/.test(label)) return "Current location";
  return label;
}

/** Owner/session-local lookup cache. No storage, render effect, or new provider endpoint. */
export function createLocationLabelResolver(
  lookup: (point: { lat: number; lng: number }) => Promise<{ address: string }>,
  now = Date.now,
) {
  const cache = new Map<
    string,
    { at: number; point: { lat: number; lng: number }; result: Promise<string> }
  >();
  return (point: { lat: number; lng: number }): Promise<string> => {
    const key = `${point.lat},${point.lng}`;
    // Reuse within 50 metres to absorb ordinary GPS jitter, never rounding routing data.
    const old = [...cache.values()].find((entry) => {
      const radians = Math.PI / 180;
      const a =
        Math.sin(((entry.point.lat - point.lat) * radians) / 2) ** 2 +
        Math.cos(entry.point.lat * radians) *
          Math.cos(point.lat * radians) *
          Math.sin(((entry.point.lng - point.lng) * radians) / 2) ** 2;
      const metres = 12742000 * Math.asin(Math.sqrt(Math.min(1, a)));
      return now() - entry.at < 300_000 && metres <= 50;
    });
    if (old) return old.result;
    if (cache.size >= 16) cache.delete(cache.keys().next().value!);
    const result = Promise.resolve()
      .then(() => lookup(point))
      .then(({ address }) => {
        // Locality/street is enough for presentation: omit house numbers and trailing detail.
        const label = address
          .trim()
          .replace(/^\d+[A-Za-z]?\s+/, "")
          .split(",")
          .slice(0, 2)
          .join(",")
          .trim();
        return plannerOriginLabel(key, label);
      })
      .catch(() => "Current location");
    cache.set(key, { at: now(), point: { ...point }, result });
    return result;
  };
}

/** Separate editable query from the device-location presentation and routing authority. */
export function originInputPresentation(origin: string, resolved?: string | null) {
  try {
    if (plannerCoordinates(origin))
      return { value: "", displayLabel: plannerOriginLabel(origin, resolved) };
  } catch {
    /* Invalid manual coordinates remain editable for normal validation. */
  }
  return { value: origin, displayLabel: undefined };
}
