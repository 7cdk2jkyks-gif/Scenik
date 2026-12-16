import { discoverSearchTypes, canonicalDiscover, FOOD_SUBTYPES } from "./journey-preferences";
import type { NearbyScenicPlace } from "./google-maps.server";

export function worthwhileFood(place: NearbyScenicPlace, subtype?: unknown) {
  return Boolean(
    place.id?.trim() &&
    place.displayName?.trim() &&
    Number.isFinite(place.lat) &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lat) <= 90 &&
    Math.abs(place.lng) <= 180 &&
    (place.rating ?? 0) >= 4.3 &&
    (place.userRatingCount ?? 0) >= 25 &&
    discoverSearchTypes("Food & drink", subtype).some(
      (t) => place.primaryType === t || place.types.includes(t),
    ) &&
    !/^(unnamed|unknown|parking|car park)$/i.test(place.displayName),
  );
}
/** At most one food venue enters a candidate's corridor pool. Existing route
 * geometry, detour and quality checks still decide whether it is worth using. */
export function discoveryCandidateFilter(discover: unknown, subtype?: unknown) {
  return (places: NearbyScenicPlace[]) => {
    if (canonicalDiscover(discover) !== "Food & drink") return places;
    const foodTypes = new Set(
      FOOD_SUBTYPES.flatMap((kind) => discoverSearchTypes("Food & drink", kind)),
    );
    const foodId = [...places]
      .filter((p) => worthwhileFood(p, subtype))
      .sort(
        (a, b) =>
          (b.rating ?? 0) - (a.rating ?? 0) ||
          (b.userRatingCount ?? 0) - (a.userRatingCount ?? 0) ||
          a.id.localeCompare(b.id),
      )[0]?.id;
    // Preserve the caller's corridor ranking; only remove surplus/poor food venues.
    return places.filter(
      (p) =>
        ![p.primaryType, ...p.types].some((t) => foodTypes.has(t)) ||
        (p.id === foodId && worthwhileFood(p, subtype)),
    );
  };
}
