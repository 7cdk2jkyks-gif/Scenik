import { describe, test, expect } from "bun:test";
import {
  SurpriseInput,
  SurpriseBudget,
  SURPRISE_LIMITS,
  eligibleDestination,
  rankDestinations,
  resolveSurprisePreferences,
  surpriseTimeFits,
  surpriseSearchCentres,
} from "./surprise";
import { generateSurprise } from "./surprise.server";
import { SCENIK_MOODS } from "./journey-preferences";
import type { ComputedDirections, NearbyScenicPlace } from "./google-maps.server";
import type { generateScenicJourney } from "./scenic-journey-engine.server";
import {
  saveSurpriseContinuation,
  consumeSurpriseContinuation,
  armSurpriseContinuation,
  readSurpriseContinuation,
  clearPlannerContinuation,
  savePlannerContinuation,
} from "./planner-continuation";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const request = {
  request_id: A,
  origin: "Oxford",
  requested_drive_minutes: 60 as const,
  mood: null,
  theme: null,
  foodSubtype: null,
};
const place: NearbyScenicPlace = {
  id: "verified-beach",
  lat: 51,
  lng: -1,
  primaryType: "beach",
  types: ["beach"],
  displayName: "Shell Bay",
  rating: 4.6,
  userRatingCount: 40,
};
const directions: ComputedDirections = {
  encodedPolyline: "abc",
  distance: "40 km",
  duration: "50 min",
  distanceMeters: 40000,
  durationSeconds: 3000,
  steps: [
    {
      instruction: "Arrive",
      distance: "40 km",
      duration: "50 min",
      distanceMeters: 40000,
      durationSeconds: 3000,
      endLat: 51,
      endLng: -1,
    },
  ],
};
describe("Surprise contract and policy", () => {
  test("destination-free and separate time contract; unsupported values rejected", () => {
    expect(SurpriseInput.parse(request)).toEqual(request);
    for (const fields of [
      { theme: "Foodie" },
      { theme: "made up" },
      { mood: "made up" },
      { requested_drive_minutes: 47 },
      { end_address: "Bath" },
      { extra_minutes: 30 },
    ])
      expect(SurpriseInput.safeParse({ ...request, ...fields }).success).toBe(false);
  });
  test("all time bands prefer 75–100%, never above cap", () => {
    for (const minutes of [30, 60, 120]) {
      expect(surpriseTimeFits(minutes * 45, minutes)).toBe(true);
      expect(surpriseTimeFits(minutes * 60, minutes)).toBe(true);
      expect(surpriseTimeFits(minutes * 60 + 1, minutes)).toBe(false);
      expect(surpriseTimeFits(minutes * 45 - 1, minutes)).toBe(false);
      expect(surpriseSearchCentres({ lat: 51, lng: 0 }, minutes)).toHaveLength(4);
    }
  });
  test("eligibility and deterministic novelty relaxation never admit poor places", () => {
    expect(eligibleDestination(place, "Coastal")).toBe(true);
    for (const bad of [
      { id: "" },
      { displayName: "Car park" },
      { primaryType: "parking" },
      { rating: 2 },
      { primaryType: "store", types: ["store"] },
    ])
      expect(eligibleDestination({ ...place, ...bad }, null)).toBe(false);
    expect(eligibleDestination(place, "Historic")).toBe(false);
    const second = { ...place, id: "second" };
    const third = { ...place, id: "third" };
    const recent = [
      { destination_place_id: place.id, generated_at: "2026-09-20" },
      { destination_place_id: second.id, generated_at: "2026-09-10" },
    ];
    expect(
      rankDestinations([place, second, third, place], request, recent).map((p) => p.id),
    ).toEqual(["third", "second", place.id]);
    expect(rankDestinations([place, second], request, recent).map((p) => p.id)).toEqual([
      "second",
      place.id,
    ]);
  });
  test("explicit preferences preserved and independent You choose resolves supported values", () => {
    expect(
      resolveSurprisePreferences(place, { ...request, mood: "Peaceful", theme: "Coastal" }),
    ).toEqual({ mood: "Peaceful", theme: "Coastal", discover: null, foodSubtype: null });
    expect(resolveSurprisePreferences(place, { ...request, mood: "Peaceful" }).mood).toBe(
      "Peaceful",
    );
    const resolved = resolveSurprisePreferences(place, request);
    expect(resolved.theme).toBe("Coastal");
    expect(SCENIK_MOODS.some((m) => m === resolved.mood)).toBe(true);
  });
  test("every budget has executable hard ceilings", () => {
    for (const kind of Object.keys(SURPRISE_LIMITS) as Array<keyof typeof SURPRISE_LIMITS>) {
      const budget = new SurpriseBudget();
      for (let i = 0; i < SURPRISE_LIMITS[kind]; i++) budget.take(kind);
      expect(() => budget.take(kind)).toThrow("SURPRISE_BUDGET_EXHAUSTED");
      expect(budget.counts[kind]).toBe(SURPRISE_LIMITS[kind]);
    }
  });
});
describe("Surprise orchestration with fake providers", () => {
  function fixture() {
    const calls = { geocode: 0, places: 0, routes: 0, scenic: 0 };
    const maps = {
      geocodeAddress: async () => {
        calls.geocode++;
        return { lat: 51, lng: -1, formatted: "Oxford" };
      },
      searchNearbyScenicPlaces: async () => {
        calls.places++;
        return [place, place];
      },
      computeDirections: async () => {
        calls.routes++;
        return directions;
      },
    };
    const scenic: typeof generateScenicJourney = async (_data, _owner, _premium, overrides) => {
      calls.scenic++;
      expect(overrides?.baseline).toBe(directions);
      return {
        mood: "Peaceful",
        theme: "Coastal",
        directions,
        scenic_score: 65,
        journeyTimeline: [],
        measuredExtraTimeSeconds: 0,
      } as unknown as Awaited<ReturnType<typeof generateScenicJourney>>;
    };
    return { calls, maps, scenic };
  }
  test("one geocode, four searches, immediate dedupe and selected baseline reuse", async () => {
    const f = fixture();
    const result = await generateSurprise(request, {
      maps: f.maps,
      recent: [],
      scenic: (data, overrides) => f.scenic(data, A, true, overrides),
    });
    expect(f.calls).toEqual({ geocode: 1, places: 4, routes: 1, scenic: 1 });
    expect(result.surprise.destinationPlaceId).toBe(place.id);
  });
  test("Food discovery selects only a qualified venue, retains novelty/time/route gates and hard search bounds", async () => {
    const f = fixture();
    const cafe = {
      ...place,
      id: "cafe",
      displayName: "River Cafe",
      primaryType: "cafe",
      types: ["cafe"],
    };
    const pub = { ...cafe, id: "pub", primaryType: "pub", types: ["pub"] };
    const poor = { ...cafe, id: "poor", rating: 2 };
    const fresh = { ...cafe, id: "fresh" };
    const input = SurpriseInput.parse({
      ...request,
      discover: "Food & drink",
      foodSubtype: "Coffee & cake",
    });
    expect(
      rankDestinations([cafe, pub, poor, fresh], input, [
        { destination_place_id: cafe.id, generated_at: new Date().toISOString() },
      ]).map((p) => p.id),
    ).toEqual(["fresh", "cafe"]);
    f.maps.searchNearbyScenicPlaces = async () => {
      f.calls.places++;
      return [poor, cafe, pub];
    };
    const deps = {
      maps: f.maps,
      recent: [],
      scenic: async (
        data: Parameters<typeof generateScenicJourney>[0],
        overrides: NonNullable<Parameters<typeof generateScenicJourney>[3]>,
      ) => {
        expect(data.end_address).toBe("River Cafe");
        expect(data.foodSubtype).toBe("Coffee & cake");
        return f.scenic(data, A, true, overrides);
      },
    };
    expect((await generateSurprise(input, deps)).surprise.destinationPlaceId).toBe("cafe");
    expect(f.calls.places).toBe(4);
    await expect(
      generateSurprise(input, {
        ...deps,
        scenic: async (data, overrides) => ({
          ...(await deps.scenic(data, overrides)),
          scenic_score: 20,
        }),
      }),
    ).rejects.toThrow("SURPRISE_NO_RESULT");
    await expect(
      generateSurprise(input, {
        ...deps,
        maps: {
          ...f.maps,
          computeDirections: async () => ({ ...directions, durationSeconds: 3601 }),
        },
      }),
    ).rejects.toThrow("SURPRISE_NO_RESULT");
  });
  test("scenic provider wrappers share hard limits even when engine catches exhaustion", async () => {
    const f = fixture();
    await expect(
      generateSurprise(request, {
        maps: f.maps,
        recent: [],
        scenic: async (data, overrides) => {
          const providers = overrides.providers!;
          for (let i = 0; i < 7; i++) {
            try {
              await providers.computeDirections({
                origin: place,
                destination: place,
                waypoints: [],
                alternatives: false,
              });
            } catch {
              /* Engine fallback must not reset the budget. */
            }
          }
          try {
            await providers.searchNearbyScenicPlaces({
              center: place,
              radiusMeters: 1000,
              includedTypes: ["beach"],
            });
          } catch {
            /* Exhaustion blocks other providers too. */
          }
          return f.scenic(data, A, true, overrides);
        },
      }),
    ).rejects.toThrow("SURPRISE_BUDGET_EXHAUSTED");
    expect(f.calls.routes).toBe(7); // One feasibility + six scenic calls.
    expect(f.calls.places).toBe(4); // No corridor request after exhaustion.
  });
  test("quality failure falls back using its own baseline without another paid alternatives request", async () => {
    const f = fixture();
    const second = { ...place, id: "zz-second", displayName: "Second Bay" };
    const secondBaseline = { ...directions, durationSeconds: 3060 };
    f.maps.searchNearbyScenicPlaces = async () => {
      f.calls.places++;
      return [place, second];
    };
    let alternativeCalls = 0;
    const maps = {
      ...f.maps,
      computeDirections: async (
        args: Parameters<typeof import("./google-maps.server").computeDirections>[0],
      ) => {
        f.calls.routes++;
        if (args.alternatives) alternativeCalls++;
        return f.calls.routes === 2 ? secondBaseline : directions;
      },
    };
    let attempt = 0;
    const result = await generateSurprise(request, {
      maps,
      recent: [],
      scenic: async (data, overrides) => {
        attempt++;
        const alternatives = await overrides.providers.computeDirections({
          origin: place,
          destination: place,
          waypoints: [],
          alternatives: true,
        });
        if (attempt === 2) {
          expect(overrides.baseline).toBe(secondBaseline);
          expect(alternatives.candidates).toEqual([secondBaseline]);
          // Other paid work remains available after skipping optional alternatives.
          await overrides.providers.computeDirections({
            origin: place,
            destination: place,
            waypoints: [place],
            alternatives: false,
          });
          await overrides.providers.searchNearbyScenicPlaces({
            center: place,
            radiusMeters: 1000,
            includedTypes: ["beach"],
          });
        }
        const route = await f.scenic(data, A, true, { ...overrides, baseline: directions });
        return { ...route, directions: overrides.baseline, scenic_score: attempt === 1 ? 0 : 65 };
      },
    });
    expect(attempt).toBe(2);
    expect(result.surprise.destinationPlaceId).toBe(second.id);
    expect(alternativeCalls).toBe(1);
    expect(result.providerCounts).toEqual({
      geocode: 1,
      destinationPlaces: 4,
      feasibility: 2,
      alternatives: 1,
      scenic: 1,
      corridorPlaces: 1,
    });
    expect(f.calls).toEqual({ geocode: 1, places: 5, routes: 4, scenic: 2 });
    for (const kind of Object.keys(SURPRISE_LIMITS) as Array<keyof typeof SURPRISE_LIMITS>)
      expect(result.providerCounts[kind]).toBeLessThanOrEqual(SURPRISE_LIMITS[kind]);
  });
  test("optional alternatives reuse cannot hide an exhausted scenic budget", async () => {
    const f = fixture();
    await expect(
      generateSurprise(request, {
        maps: f.maps,
        recent: [],
        scenic: async (data, overrides) => {
          const args = { origin: place, destination: place, waypoints: [], alternatives: true };
          await overrides.providers.computeDirections(args);
          for (let i = 0; i < 7; i++) {
            try {
              await overrides.providers.computeDirections({ ...args, alternatives: false });
            } catch {
              /* Match engine fallback handling. */
            }
          }
          await expect(overrides.providers.computeDirections(args)).rejects.toThrow(
            "SURPRISE_BUDGET_EXHAUSTED",
          );
          return f.scenic(data, A, true, overrides);
        },
      }),
    ).rejects.toThrow("SURPRISE_BUDGET_EXHAUSTED");
    expect(f.calls.routes).toBe(8); // Feasibility + one alternatives + six scenic.
  });
  test("device coordinates require no geocode", async () => {
    const f = fixture();
    await generateSurprise(
      { ...request, origin: "51,-1" },
      { maps: f.maps, recent: [], scenic: (data, overrides) => f.scenic(data, A, true, overrides) },
    );
    expect(f.calls.geocode).toBe(0);
  });
  test("failed provider has no automatic retry or scenic generation", async () => {
    const f = fixture();
    f.maps.searchNearbyScenicPlaces = async () => {
      f.calls.places++;
      throw new Error("offline");
    };
    await expect(
      generateSurprise(request, {
        maps: f.maps,
        recent: [],
        scenic: (data, overrides) => f.scenic(data, A, true, overrides),
      }),
    ).rejects.toThrow("offline");
    expect(f.calls.places).toBe(1);
    expect(f.calls.scenic).toBe(0);
  });
  test("no low quality or above-time fallback", async () => {
    const f = fixture();
    f.maps.computeDirections = async () => ({ ...directions, durationSeconds: 3601 });
    await expect(
      generateSurprise(request, {
        maps: f.maps,
        recent: [],
        scenic: (data, overrides) => f.scenic(data, A, true, overrides),
      }),
    ).rejects.toThrow("SURPRISE_NO_RESULT");
    expect(f.calls.scenic).toBe(0);
  });
});
describe("Surprise checkout intent", () => {
  test("configuration alone does not arm; activation consumes exactly once", () => {
    clearPlannerContinuation();
    saveSurpriseContinuation(A, request);
    expect(consumeSurpriseContinuation(A)).toBeNull();
    expect(readSurpriseContinuation(A)?.draft).toEqual(request);
    armSurpriseContinuation(A);
    expect(consumeSurpriseContinuation(A)).toEqual(request);
    expect(consumeSurpriseContinuation(A)).toBeNull();
  });
  test("A to B clears A, and logout removes the draft", () => {
    saveSurpriseContinuation(A, request);
    expect(readSurpriseContinuation(B)).toBeNull();
    expect(armSurpriseContinuation(A)).toBe(false);
    saveSurpriseContinuation(A, request);
    clearPlannerContinuation();
    expect(readSurpriseContinuation(A)).toBeNull();
  });
  test("planner and Surprise intents cannot be simultaneously armed", () => {
    saveSurpriseContinuation(A, request);
    savePlannerContinuation(A, {
      start: "Oxford",
      end: "Bath",
      stops: [],
      moods: [],
      themes: [],
      requestedExtraMinutes: 5,
    });
    expect(armSurpriseContinuation(A)).toBe(false);
    clearPlannerContinuation();
  });
});

test("125–180 minute requests scale bounded search and complete within unchanged budgets", async () => {
  expect(SURPRISE_LIMITS).toEqual({
    geocode: 1,
    destinationPlaces: 4,
    feasibility: 3,
    alternatives: 1,
    scenic: 6,
    corridorPlaces: 28,
  });
  for (let minutes = 125; minutes <= 180; minutes += 5) {
    const input = SurpriseInput.parse({ ...request, requested_drive_minutes: minutes });
    const centres = surpriseSearchCentres({ lat: 51, lng: -1 }, minutes);
    expect(centres).toHaveLength(4);
    expect(centres[0].lat).toBeCloseTo(51 + (minutes * 0.45) / 111);
    for (const seconds of [minutes * 45, minutes * 60])
      expect(surpriseTimeFits(seconds, minutes)).toBe(true);
    expect(surpriseTimeFits(minutes * 60 + 1, minutes)).toBe(false);
    const baseline = { ...directions, durationSeconds: minutes * 48 };
    let searches = 0,
      routes = 0;
    const result = await generateSurprise(input, {
      recent: [],
      maps: {
        geocodeAddress: async () => ({ lat: 51, lng: -1, formatted: "Oxford" }),
        searchNearbyScenicPlaces: async (args) => {
          expect(args.center).toEqual(centres[searches++]);
          expect(args.radiusMeters).toBe(10000);
          return [place];
        },
        computeDirections: async () => {
          routes++;
          return baseline;
        },
      },
      scenic: async (data, overrides) => {
        expect(overrides.baseline).toBe(baseline);
        expect(data.extra_minutes).toBe(minutes / 5);
        return { directions: baseline, scenic_score: 65 } as Awaited<
          ReturnType<typeof generateScenicJourney>
        >;
      },
    });
    expect(result.surprise.requestedDriveMinutes).toBe(minutes);
    expect([searches, routes]).toEqual([4, 1]);
    expect(Object.values(result.providerCounts).reduce((a, b) => a + b, 0)).toBe(6);
  }
  expect(SurpriseInput.safeParse({ ...request, requested_drive_minutes: 205 }).success).toBe(false);
});
