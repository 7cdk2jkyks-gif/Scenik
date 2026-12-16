import { canonicalDiscover, discoverSearchTypes } from "./journey-preferences";
import { worthwhileFood } from "./discovery-preferences";
import type { NearbyScenicPlace } from "./google-maps.server";
import type { JourneyTimelineEvent } from "./journey-timeline";

const LIMIT = 1000;
export type FoodFunnelCounts = {
  searched: number;
  qualityAccepted: number;
  routeAssociated: number;
  surfaced: number;
};
export function safeFoodFunnel(value?: FoodFunnelCounts | null) {
  if (!value) return null;
  const count = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.min(LIMIT, Math.floor(n)) : 0;
  return {
    searched: count(value.searched),
    qualityAccepted: count(value.qualityAccepted),
    routeAssociated: count(value.routeAssociated),
    surfaced: count(value.surfaced),
  };
}
/** Counts matching place occurrences, not identities. Observes existing work only. */
export function createFoodFunnel(discover: unknown, subtype: unknown) {
  const enabled = canonicalDiscover(discover) === "Food & drink";
  const types = new Set(discoverSearchTypes("Food & drink", subtype));
  const counts: FoodFunnelCounts = {
    searched: 0,
    qualityAccepted: 0,
    routeAssociated: 0,
    surfaced: 0,
  };
  const matches = (place: NearbyScenicPlace) =>
    types.has(place.primaryType) || place.types.some((t) => types.has(t));
  const add = (key: keyof FoodFunnelCounts, n: number) => {
    counts[key] = Math.min(LIMIT, counts[key] + n);
  };
  return {
    search(raw: NearbyScenicPlace[], accepted: NearbyScenicPlace[]) {
      if (!enabled) return;
      add("searched", raw.filter(matches).length);
      add(
        "qualityAccepted",
        accepted.filter((p) => matches(p) && worthwhileFood(p, subtype)).length,
      );
    },
    route(places: NearbyScenicPlace[]) {
      if (enabled)
        counts.routeAssociated = Math.min(
          LIMIT,
          places.filter((p) => matches(p) && worthwhileFood(p, subtype)).length,
        );
    },
    surface(events: JourneyTimelineEvent[]) {
      if (enabled)
        counts.surfaced = Math.min(
          LIMIT,
          events.filter((e) =>
            (e.evidenceTypes ?? [e.evidenceCategory ?? ""]).some((t) => types.has(t)),
          ).length,
        );
    },
    snapshot: () => (enabled ? safeFoodFunnel(counts) : null),
  };
}
