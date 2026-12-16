import type * as Maps from "./google-maps.server";
import {
  GENERIC_SCENIC_TYPES,
  THEME_PREFERENCES,
  canonicalThemes,
  discoverSearchTypes,
} from "./journey-preferences";
import {
  SurpriseBudget,
  SURPRISE_LIMITS,
  sensibleDestinationEndpoint,
  rankDestinations,
  resolveSurprisePreferences,
  surpriseSearchCentres,
  surpriseTimeFits,
  type SurpriseRequest,
  type RecentDestination,
} from "./surprise";
import type { ScenicEngineOverrides, ScenicEngineInput } from "./scenic-journey-engine.server";
import type { generateScenicJourney } from "./scenic-journey-engine.server";

export async function generateSurprise(
  input: SurpriseRequest,
  deps: {
    maps: Pick<typeof Maps, "geocodeAddress" | "computeDirections" | "searchNearbyScenicPlaces">;
    recent: RecentDestination[];
    scenic(
      data: ScenicEngineInput,
      overrides: ScenicEngineOverrides,
    ): ReturnType<typeof generateScenicJourney>;
  },
) {
  const budget = new SurpriseBudget();
  const coordinate = input.origin.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
  let origin: Maps.GeocodedLocation;
  if (coordinate && Math.abs(Number(coordinate[1])) <= 90 && Math.abs(Number(coordinate[2])) <= 180)
    origin = {
      lat: Number(coordinate[1]),
      lng: Number(coordinate[2]),
      formatted: "Current location",
    };
  else {
    budget.take("geocode");
    origin = await deps.maps.geocodeAddress(input.origin);
  }
  const places: Maps.NearbyScenicPlace[] = [];
  const centres = surpriseSearchCentres(origin, input.requested_drive_minutes);
  for (const [index, center] of centres.entries()) {
    budget.take("destinationPlaces");
    const weak = rankDestinations(places, input, deps.recent).length < 3;
    const includedTypes = input.discover
      ? discoverSearchTypes(input.discover, input.foodSubtype)
      : input.theme && (index < 2 || !weak)
        ? [
            ...new Set(
              canonicalThemes(input.theme.split(",")).flatMap(
                (t) => THEME_PREFERENCES[t].searchTypes,
              ),
            ),
          ]
        : [...GENERIC_SCENIC_TYPES];
    const results = await deps.maps.searchNearbyScenicPlaces({
      center,
      radiusMeters: 10000,
      includedTypes,
    });
    for (const place of results.slice(0, 10))
      if (!places.some((p) => p.id === place.id)) places.push(place);
  }
  const ranked = rankDestinations(places, input, deps.recent);
  if (!ranked.length) throw new Error(input.theme ? "SURPRISE_NO_THEME" : "SURPRISE_NO_RESULT");
  const feasible: Array<{ place: Maps.NearbyScenicPlace; baseline: Maps.ComputedDirections }> = [];
  for (const place of ranked.slice(0, 3)) {
    budget.take("feasibility");
    const baseline = await deps.maps.computeDirections({
      origin,
      destination: place,
      waypoints: [],
      alternatives: false,
    });
    if (
      surpriseTimeFits(baseline.durationSeconds, input.requested_drive_minutes) &&
      sensibleDestinationEndpoint(baseline, place)
    )
      feasible.push({ place, baseline });
  }
  let providerFailed = false;
  for (const { place, baseline } of feasible) {
    const resolved = resolveSurprisePreferences(place, input);
    const overrides: ScenicEngineOverrides = {
      locations: [origin, { lat: place.lat, lng: place.lng, formatted: place.displayName! }],
      baseline,
      providers: {
        geocodeAddress: async () => {
          throw new Error("SURPRISE_UNEXPECTED_GEOCODE");
        },
        searchNearbyScenicPlaces: async (args) => {
          if (providerFailed) throw new Error("SURPRISE_PROVIDER");
          budget.take("corridorPlaces");
          try {
            return await deps.maps.searchNearbyScenicPlaces(args);
          } catch {
            providerFailed = true;
            throw new Error("SURPRISE_PROVIDER");
          }
        },
        computeDirections: async (args) => {
          if (providerFailed) throw new Error("SURPRISE_PROVIDER");
          if (budget.exhausted) throw new Error("SURPRISE_BUDGET_EXHAUSTED");
          // Alternatives are optional. Later destinations reuse their own verified
          // feasibility baseline once the shared alternatives allowance is spent.
          // Do not call take() for work we deliberately do not request.
          if (args.alternatives && budget.counts.alternatives >= SURPRISE_LIMITS.alternatives)
            return { ...baseline, candidates: [baseline] };
          budget.take(args.alternatives ? "alternatives" : "scenic");
          try {
            const route = await deps.maps.computeDirections(args);
            if (route.durationSeconds > input.requested_drive_minutes * 60)
              throw new Error("SURPRISE_OVER_TIME");
            return {
              ...route,
              candidates: route.candidates?.filter(
                (r) => r.durationSeconds <= input.requested_drive_minutes * 60,
              ),
            };
          } catch (error) {
            if (!(error instanceof Error) || error.message !== "SURPRISE_OVER_TIME")
              providerFailed = true;
            throw error;
          }
        },
      },
    };
    const route = await deps.scenic(
      {
        start_address: origin.formatted,
        end_address: place.displayName!,
        ...resolved,
        extra_minutes: Math.max(
          0,
          Math.floor(input.requested_drive_minutes - baseline.durationSeconds / 60),
        ),
        stops: [],
      },
      overrides,
    );
    if (providerFailed) throw new Error("SURPRISE_PROVIDER");
    if (budget.exhausted) throw new Error("SURPRISE_BUDGET_EXHAUSTED");
    if (
      !surpriseTimeFits(route.directions.durationSeconds, input.requested_drive_minutes) ||
      route.scenic_score < 35 ||
      !sensibleDestinationEndpoint(route.directions, place)
    )
      continue;
    return {
      ...route,
      discover: resolved.discover,
      foodSubtype: resolved.foodSubtype,
      routeUpgradeCandidate: undefined,
      surprise: {
        destinationName: place.displayName!,
        destinationPlaceId: place.id,
        requestedDriveMinutes: input.requested_drive_minutes,
        reason: `A verified ${place.categoryName ?? place.primaryType.replaceAll("_", " ")} matched to ${resolved.theme.toLowerCase()}, within your one-way drive time.`,
      },
      providerCounts: { ...budget.counts },
    };
  }
  throw new Error("SURPRISE_NO_RESULT");
}
