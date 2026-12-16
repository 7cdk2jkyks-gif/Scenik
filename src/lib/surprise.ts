import { z } from "zod";
import {
  SCENIK_MOODS,
  SCENIK_DISCOVER,
  FOOD_SUBTYPES,
  canonicalMoods,
  canonicalThemes,
  discoverSearchTypes,
  canonicalFoodSubtype,
  SCENIK_THEMES,
  THEME_PREFERENCES,
  MOOD_PREFERENCES,
} from "./journey-preferences";
import { haversineDistanceMeters } from "./scenic-waypoint";
import type { ComputedDirections } from "./google-maps.server";
import { worthwhileFood } from "./discovery-preferences";
import type { NearbyScenicPlace } from "./google-maps.server";

export const SURPRISE_THEMES = SCENIK_THEMES;
export const SurpriseInput = z
  .object({
    request_id: z.string().uuid(),
    origin: z.string().trim().min(2).max(300),
    requested_drive_minutes: z.number().int().min(15).max(180).multipleOf(5),
    mood: z
      .string()
      .refine(
        (v) =>
          v.split(",").length <= 2 &&
          v.split(",").every((x) => SCENIK_MOODS.includes(x.trim() as never)),
        "Unsupported mood",
      )
      .nullable(),
    theme: z
      .string()
      .refine(
        (v) =>
          v.split(",").length <= 2 &&
          v.split(",").every((x) => SURPRISE_THEMES.includes(x.trim() as never)),
        "Unsupported theme",
      )
      .nullable(),
    discover: z.enum(SCENIK_DISCOVER).nullable().optional(),
    foodSubtype: z.enum(FOOD_SUBTYPES).nullable().optional(),
  })
  .strict()
  .transform((v) => ({
    ...v,
    mood: v.mood === null ? null : canonicalMoods(v.mood.split(",")).join(", "),
    theme: v.theme === null ? null : canonicalThemes(v.theme.split(",")).join(", "),
    foodSubtype: canonicalFoodSubtype(v.discover, v.foodSubtype),
  }));
export type SurpriseRequest = z.infer<typeof SurpriseInput>;
export type SurpriseDraft = Omit<SurpriseRequest, "request_id">;
export type RecentDestination = { destination_place_id: string | null; generated_at: string };
const allowed = new Set(
  Object.entries(THEME_PREFERENCES).flatMap(([, value]) => value.searchTypes),
);
const forbidden = new Set(["parking", "store", "supermarket", "gas_station", "shopping_mall"]);
export function eligibleDestination(
  place: NearbyScenicPlace,
  theme: string | null,
  discover?: string | null,
) {
  const types = [place.primaryType, ...place.types];
  return Boolean(
    place.id?.trim() &&
    place.displayName?.trim() &&
    !/^(unnamed|unknown|parking|car park)$/i.test(place.displayName.trim()) &&
    Number.isFinite(place.lat) &&
    Math.abs(place.lat) <= 90 &&
    Number.isFinite(place.lng) &&
    Math.abs(place.lng) <= 180 &&
    !forbidden.has(place.primaryType) &&
    types.some(
      (type) =>
        allowed.has(type) ||
        (discover !== "Food & drink" && discoverSearchTypes(discover).includes(type)),
    ) &&
    (!theme ||
      canonicalThemes(theme.split(",")).some((t) =>
        THEME_PREFERENCES[t].searchTypes.some((type) => types.includes(type)),
      )) &&
    (place.rating == null || place.rating >= 4) &&
    (!/museum|gallery|winery|market|locality/.test(place.primaryType) ||
      (place.userRatingCount ?? 0) >= 10),
  );
}
export function rankDestinations(
  places: NearbyScenicPlace[],
  request: SurpriseDraft,
  recent: RecentDestination[],
  now = Date.now(),
) {
  const recentIds = new Map<string, number>();
  [...recent]
    .sort((a, b) => b.generated_at.localeCompare(a.generated_at))
    .forEach((row, index) => {
      const at = Date.parse(row.generated_at);
      if (row.destination_place_id && (index < 5 || at >= now - 90 * 86400000))
        recentIds.set(
          row.destination_place_id,
          Math.max(recentIds.get(row.destination_place_id) ?? 0, at),
        );
    });
  const score = (p: NearbyScenicPlace) =>
    (p.rating ?? 4) * 10 +
    Math.min(10, Math.log2(1 + (p.userRatingCount ?? 0))) +
    (request.mood &&
    canonicalMoods(request.mood.split(",")).some((m) =>
      MOOD_PREFERENCES[m].searchTypes.some((t) => p.types.includes(t) || p.primaryType === t),
    )
      ? 10
      : 0);
  const unique = new Map<string, NearbyScenicPlace>();
  for (const p of places)
    if (
      (eligibleDestination(p, request.theme, request.discover) ||
        (request.discover === "Food & drink" && worthwhileFood(p, request.foodSubtype))) &&
      (!request.discover ||
        discoverSearchTypes(request.discover, request.foodSubtype).some(
          (t) => p.primaryType === t || p.types.includes(t),
        )) &&
      (!unique.has(p.id) || score(p) > score(unique.get(p.id)!))
    )
      unique.set(p.id, p);
  return [...unique.values()].sort((a, b) => {
    const ar = recentIds.get(a.id),
      br = recentIds.get(b.id);
    if (ar === undefined && br !== undefined) return -1;
    if (br === undefined && ar !== undefined) return 1;
    return (
      (ar !== undefined && br !== undefined ? ar - br : 0) ||
      score(b) - score(a) ||
      a.id.localeCompare(b.id)
    );
  });
}
export function resolveSurprisePreferences(place: NearbyScenicPlace, request: SurpriseDraft) {
  const types = [place.primaryType, ...place.types];
  const theme =
    request.theme ??
    SURPRISE_THEMES.find((t) => THEME_PREFERENCES[t].searchTypes.includes(place.primaryType)) ??
    SURPRISE_THEMES.find((t) => THEME_PREFERENCES[t].searchTypes.some((v) => types.includes(v))) ??
    "Countryside";
  const mood =
    request.mood ??
    SCENIK_MOODS.find((m) => MOOD_PREFERENCES[m].searchTypes.some((t) => types.includes(t))) ??
    "Curious";
  const discover =
    request.discover ??
    SCENIK_DISCOVER.find((d) => discoverSearchTypes(d).some((t) => types.includes(t))) ??
    null;
  return {
    mood,
    theme,
    discover,
    foodSubtype: canonicalFoodSubtype(discover, request.foodSubtype),
  };
}
export function surpriseTimeFits(seconds: number, minutes: number) {
  return Number.isFinite(seconds) && seconds >= minutes * 45 && seconds <= minutes * 60;
}
export function surpriseSearchCentres(origin: { lat: number; lng: number }, minutes: number) {
  const radiusKm = minutes * 0.45;
  return [0, 90, 180, 270].map((bearing) => {
    const a = (bearing * Math.PI) / 180,
      lat = origin.lat + (Math.cos(a) * radiusKm) / 111;
    return {
      lat: Math.max(-85, Math.min(85, lat)),
      lng:
        ((origin.lng +
          (Math.sin(a) * radiusKm) / (111 * Math.max(0.1, Math.cos((origin.lat * Math.PI) / 180))) +
          540) %
          360) -
        180,
    };
  });
}
export const SURPRISE_LIMITS = {
  geocode: 1,
  destinationPlaces: 4,
  feasibility: 3,
  alternatives: 1,
  scenic: 6,
  corridorPlaces: 28,
} as const;
export class SurpriseBudget {
  exhausted = false;
  counts = {
    geocode: 0,
    destinationPlaces: 0,
    feasibility: 0,
    alternatives: 0,
    scenic: 0,
    corridorPlaces: 0,
  };
  take(kind: keyof typeof SURPRISE_LIMITS) {
    if (this.exhausted || this.counts[kind] >= SURPRISE_LIMITS[kind]) {
      this.exhausted = true;
      throw new Error("SURPRISE_BUDGET_EXHAUSTED");
    }
    this.counts[kind]++;
  }
}
export function surpriseFailure(message: string) {
  if (message.includes("SURPRISE_ALREADY_REQUESTED"))
    return "That request has already been processed. Tap Surprise me to create a new journey.";
  if (message.includes("SURPRISE_NO_THEME"))
    return "We couldn’t find a strong match. Try without this theme.";
  if (/SURPRISE_NO_RESULT|SURPRISE_BUDGET/.test(message))
    return "We couldn’t find a worthwhile journey in that time. Try a longer drive.";
  return "We couldn’t create your surprise right now. Please try again.";
}

export function sensibleDestinationEndpoint(route: ComputedDirections, place: NearbyScenicPlace) {
  const end = route.steps.at(-1);
  return Boolean(
    route.encodedPolyline &&
    route.distanceMeters > 0 &&
    end &&
    Number.isFinite(end.endLat) &&
    Number.isFinite(end.endLng) &&
    haversineDistanceMeters({ lat: end.endLat!, lng: end.endLng! }, place) <= 500,
  );
}
