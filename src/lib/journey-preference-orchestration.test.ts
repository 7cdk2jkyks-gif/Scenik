import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GENERIC_SCENIC_TYPES } from "./journey-preferences";

describe("preference-led Production route orchestration", () => {
  it("connects preference allocation, feasibility, association, scoring and selection", async () => {
    const { mock } = await import("bun:test");
    const actualTanstack = await import("@tanstack/react-start");
    const actualAuth = await import("@/integrations/supabase/auth-middleware");
    const actualInternal = await import("./internal-testers.server");
    const actualOrchestration = await import("./route-generation-orchestration.server");
    const actualGoogle = await import("./google-maps.server");

    const encode = (points: Array<{ lat: number; lng: number }>) => {
      let previousLat = 0;
      let previousLng = 0;
      const delta = (value: number) => {
        let encoded = "";
        let shifted = value < 0 ? ~(value << 1) : value << 1;
        while (shifted >= 0x20) {
          encoded += String.fromCharCode((0x20 | (shifted & 0x1f)) + 63);
          shifted >>= 5;
        }
        return encoded + String.fromCharCode(shifted + 63);
      };
      return points
        .map((point) => {
          const latitude = Math.round(point.lat * 1e5);
          const longitude = Math.round(point.lng * 1e5);
          const value = delta(latitude - previousLat) + delta(longitude - previousLng);
          previousLat = latitude;
          previousLng = longitude;
          return value;
        })
        .join("");
    };
    const origin = { lat: 51, lng: -1, formatted: "Fixture origin" };
    const destination = { lat: 51, lng: 1, formatted: "Fixture destination" };
    const baselineSeconds = 3_600;
    const directions = (points: Array<{ lat: number; lng: number }>, durationSeconds: number) => ({
      encodedPolyline: encode(points),
      durationSeconds,
      distanceMeters: 150_000,
      duration: `${Math.round(durationSeconds / 60)} min`,
      distance: "150 km",
      steps: points.slice(1).map((point, index) => ({
        instruction: "Continue",
        distance: "",
        duration: "",
        distanceMeters: 75_000,
        durationSeconds: Math.round(durationSeconds / Math.max(1, points.length - 1)),
        startLat: points[index].lat,
        startLng: points[index].lng,
        endLat: point.lat,
        endLng: point.lng,
      })),
    });
    type Scenario =
      | "food"
      | "preference"
      | "fallback"
      | "duplicates"
      | "neutral"
      | "unknown"
      | "loss"
      | "no-preference-time";
    type CandidateDiagnostic = {
      actualAddedMinutes?: number;
      allowanceUtilisation?: number;
      baselineScoreImprovement?: number;
      budgetEligible?: boolean;
      candidateSource?: string;
      duplicateEligible?: boolean;
      evidenceConsidered?: number;
      evidenceEligible?: boolean;
      evidenceMatchedToGeometry?: number;
      evidenceMatchedThroughWaypoints?: number;
      moodEvidenceCount?: number;
      naturalEvidenceCount?: number;
      preferredQualityEligible?: boolean;
      qualityEligible?: boolean;
      rejectionReason?: string | null;
      routeShapeEligible?: boolean;
      routeShapeRejectionReason?: string | null;
      scenicScore?: number;
      selected?: boolean;
      themeEvidenceCount?: number;
      timeCommitmentEligible?: boolean;
      waypointSpurDetected?: boolean;
    };
    type OrchestrationResult = {
      directions: { durationSeconds: number };
      routeGenerationDiagnostics: { candidateEligibility: CandidateDiagnostic[] };
      scenic_score: number;
      selectedRouteDurationSeconds: number;
      selectedWinner: string;
    };
    let scenario: Scenario = "preference";
    let reversePlaces = false;
    let exposeDiagnostics = true;
    let placesCalls = 0;
    let routeCalls = 0;
    let includedTypeCalls: string[][] = [];
    let returnedPrimaryTypeCalls: string[][] = [];
    let submitted: Array<Array<{ lat: number; lng: number }>> = [];
    const preferencePlaces = [
      ...Array.from({ length: 8 }, (_, index) => ({
        id: `preference-${index}`,
        lat: 51.04,
        lng: -0.35 + index * 0.1,
        primaryType: "woods",
        types: ["woods"],
        rating: 4,
        userRatingCount: 20,
      })),
      {
        id: "cheap-generic",
        lat: 51.005,
        lng: 0,
        primaryType: "tourist_attraction",
        types: ["tourist_attraction"],
        rating: 5,
        userRatingCount: 1_000,
      },
    ];
    const genericPlaces = [
      "park",
      "museum",
      "beach",
      "lake",
      "historical_place",
      "scenic_spot",
    ].map((primaryType, index) => ({
      id: `generic-${index}`,
      lat: 51.03 + index * 0.004,
      lng: -0.45 + index * 0.18,
      primaryType,
      types: [primaryType],
      rating: 4.5,
      userRatingCount: 50,
    }));
    const foodPlaces = [0, 1, 2].map((i) => ({
      id: `cafe-${i}`,
      displayName: `Countryside cafe ${i}`,
      lat: 51.025,
      lng: -0.25 + i * 0.25,
      primaryType: "cafe",
      types: ["cafe"],
      rating: i === 2 ? 2 : 4.7,
      userRatingCount: 100,
    }));
    const noPreferenceTypes = Array.from(
      { length: 18 },
      (_, index) => GENERIC_SCENIC_TYPES[index % GENERIC_SCENIC_TYPES.length],
    );
    const noPreferencePlaces = noPreferenceTypes.map((primaryType, index) => ({
      id: `no-preference-${index}`,
      lat: 51 + (index % 2 === 0 ? 0.22 : -0.2),
      lng: -0.82 + index * 0.15,
      primaryType,
      types: [primaryType],
      rating: 4.5,
      userRatingCount: 50,
    }));

    mock.module("@tanstack/react-start", () => ({
      ...actualTanstack,
      createServerFn: () => {
        const builder = {
          middleware: () => builder,
          inputValidator: () => builder,
          handler: (handler: unknown) => handler,
        };
        return builder;
      },
    }));
    mock.module("@/integrations/supabase/auth-middleware", () => ({
      ...actualAuth,
      requireSupabaseAuth: {},
    }));
    mock.module("./internal-testers.server", () => ({
      ...actualInternal,
      internalDiagnosticsEnabled: () => exposeDiagnostics,
      isInternalTestUser: () => true,
    }));
    // Keep the real history mapper, but isolate its database dependency as in
    // the +180 handler fixture. No Supabase client or credentials are needed.
    const historyWrites: Array<Record<string, unknown>> = [];
    mock.module("@/integrations/supabase/client.server", () => ({
      supabaseAdmin: {
        rpc: async (name: string, params: Record<string, unknown>) => {
          assert.equal(name, "record_generated_journey");
          historyWrites.push(params);
          return { error: null };
        },
      },
    }));
    mock.module("./route-generation-orchestration.server", () => ({
      ...actualOrchestration,
      executeProductionRouteGeneration: async (input: {
        generateRoute(input: { isPremium: boolean }): Promise<unknown>;
      }) => input.generateRoute({ isPremium: true }),
    }));
    mock.module("./google-maps.server", () => ({
      ...actualGoogle,
      geocodeAddress: async (address: string) => (address === "Origin" ? origin : destination),
      searchNearbyScenicPlaces: async (input: { includedTypes: string[] }) => {
        placesCalls += 1;
        includedTypeCalls.push([...input.includedTypes]);
        const preferenceSearch = input.includedTypes.includes("woods");
        const places =
          scenario === "food"
            ? [...genericPlaces, ...foodPlaces]
            : scenario === "no-preference-time"
              ? noPreferencePlaces
              : scenario === "preference" || scenario === "loss"
                ? preferencePlaces
                : scenario === "duplicates" && preferenceSearch
                  ? [preferencePlaces[0], preferencePlaces[0]]
                  : preferenceSearch
                    ? []
                    : genericPlaces;
        const requestedTypes = new Set(input.includedTypes);
        const providerFilteredPlaces =
          scenario === "no-preference-time"
            ? places.filter((place) => requestedTypes.has(place.primaryType))
            : places;
        if (scenario === "no-preference-time") {
          assert.ok(providerFilteredPlaces.every((place) => requestedTypes.has(place.primaryType)));
        }
        returnedPrimaryTypeCalls.push(providerFilteredPlaces.map((place) => place.primaryType));
        return reversePlaces ? [...providerFilteredPlaces].reverse() : providerFilteredPlaces;
      },
      computeDirections: async (input: {
        waypoints?: Array<{ lat: number; lng: number }>;
        alternatives?: boolean;
        destination: { lat: number; lng: number };
      }) => {
        assert.equal(input.destination.lat, destination.lat);
        assert.equal(input.destination.lng, destination.lng);
        if (!input.waypoints?.length || input.alternatives) {
          return directions([origin, destination], baselineSeconds);
        }
        routeCalls += 1;
        submitted.push(input.waypoints.map((point) => ({ ...point })));
        const noPreferenceTime = scenario === "no-preference-time";
        const returnedPoints =
          scenario === "loss"
            ? [origin, { lat: 50.98, lng: 0 }, destination]
            : noPreferenceTime && routeCalls > 1
              ? [
                  origin,
                  ...[
                    ...noPreferencePlaces.map(({ lat, lng }) => ({ lat, lng })),
                    ...input.waypoints,
                  ].sort((a, b) => a.lng - b.lng),
                  destination,
                ]
              : noPreferenceTime
                ? [
                    origin,
                    ...[
                      ...noPreferencePlaces.slice(0, 4).map(({ lat, lng }) => ({ lat, lng })),
                      ...input.waypoints,
                    ].sort((a, b) => a.lng - b.lng),
                    destination,
                  ]
                : [origin, ...input.waypoints, destination];
        const addedMinutes = noPreferenceTime ? (routeCalls === 1 ? 110 : 50) : 8;
        return directions(returnedPoints, baselineSeconds + addedMinutes * 60);
      },
    }));

    const originalInfo = console.info;
    console.info = () => {};
    try {
      const { planScenicRoute } = await import(
        `./routes.functions?preference-orchestration=${Date.now()}`
      );
      const run = async (
        mood: string,
        theme: string,
        extraMinutes = 10,
        discover: "Food & drink" | null = null,
      ) => {
        placesCalls = 0;
        routeCalls = 0;
        includedTypeCalls = [];
        returnedPrimaryTypeCalls = [];
        submitted = [];
        const previousHistoryWrites = historyWrites.length;
        const result = await (
          planScenicRoute as unknown as (input: {
            data: {
              start_address: string;
              end_address: string;
              mood: string;
              theme: string;
              discover: "Food & drink" | null;
              foodSubtype: "Coffee & cake" | null;
              extra_minutes: number;
              stops: string[];
            };
            context: { userId: string; supabase: object };
          }) => Promise<OrchestrationResult>
        )({
          data: {
            start_address: "Origin",
            end_address: "Destination",
            mood,
            theme,
            discover,
            foodSubtype: discover ? "Coffee & cake" : null,
            extra_minutes: extraMinutes,
            stops: [],
          },
          context: { userId: "00000000-0000-4000-8000-000000000000", supabase: {} },
        });
        assert.equal(historyWrites.length, previousHistoryWrites + 1);
        const recorded = historyWrites.at(-1)!;
        assert.equal(recorded.p_user_id, "00000000-0000-4000-8000-000000000000");
        assert.equal(recorded.p_mode, "planner");
        assert.equal(recorded.p_requested_extra_minutes, extraMinutes);
        assert.equal(recorded.p_planned_duration_s, Math.round(result.directions.durationSeconds));
        return result;
      };
      const assertBounds = (result: OrchestrationResult) => {
        assert.ok(placesCalls <= 15);
        assert.ok(routeCalls <= 6);
        assert.ok(
          result.routeGenerationDiagnostics.candidateEligibility.every(
            (candidate) => (candidate.evidenceConsidered ?? 0) <= 70,
          ),
        );
      };

      scenario = "preference";
      let result = await run("Adventurous", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.equal(submitted[0][0].lat, preferencePlaces[0].lat);
      const expectedConstruction = structuredClone(submitted[0]);
      assert.equal(result.directions.durationSeconds, result.selectedRouteDurationSeconds);
      assert.equal(result.selectedWinner, "scenik");
      const selectedPreference = result.routeGenerationDiagnostics.candidateEligibility.find(
        (candidate) => candidate.selected,
      );
      assert.ok(selectedPreference);
      assert.ok((selectedPreference.themeEvidenceCount ?? 0) > 0);
      assert.ok(result.scenic_score > 0);
      assertBounds(result);

      // Customer projection must not change provider work or the chosen journey.
      exposeDiagnostics = false;
      const customer = await run("Adventurous", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.deepEqual(submitted[0], expectedConstruction);
      assert.deepEqual(customer.directions, result.directions);
      assert.equal(customer.scenic_score, result.scenic_score);
      const serialized = JSON.stringify(customer);
      for (const field of [
        "routeGenerationDiagnostics",
        "scoringDiagnostics",
        "candidateCount",
        "eligibleCandidateCount",
        "selectedCandidateIndex",
        "explorationExhausted",
        "candidateEligibility",
        "correlationId",
        "scenicCandidateCount",
        "googleCandidateCount",
      ])
        assert.equal(serialized.includes(`"${field}"`), false, field);
      exposeDiagnostics = true;

      reversePlaces = true;
      const reversed = await run("Adventurous", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.deepEqual(submitted[0], expectedConstruction);
      assert.equal(reversed.selectedWinner, result.selectedWinner);
      reversePlaces = false;

      scenario = "food";
      const foodResult = await run("Peaceful", "Countryside", 10, "Food & drink");
      assert.ok(includedTypeCalls.every((types) => types.includes("cafe")));
      assert.ok(submitted.length > 0);
      for (const points of submitted) {
        const foodStops = points.filter((point) =>
          foodPlaces.some((food) => food.lat === point.lat && food.lng === point.lng),
        );
        assert.ok(foodStops.length <= 1, "at most one automatic food waypoint per candidate");
        assert.ok(!foodStops.some((p) => p.lng === foodPlaces[2].lng), "poor food excluded");
      }
      assert.deepEqual(historyWrites.at(-1)!.p_preferences, {
        moods: ["Peaceful"],
        themes: ["Countryside"],
        discover: "Food & drink",
        foodSubtype: "Coffee & cake",
      });
      assertBounds(foodResult);

      scenario = "fallback";
      result = await run("", "Villages");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.ok(includedTypeCalls.some((types) => types.includes("tourist_attraction")));
      assert.equal(result.selectedWinner, "scenik");
      const selectedGeneric = result.routeGenerationDiagnostics.candidateEligibility.find(
        (candidate) => candidate.selected,
      );
      assert.ok(selectedGeneric);
      assert.equal(selectedGeneric.themeEvidenceCount, 0);
      assertBounds(result);

      scenario = "duplicates";
      result = await run("", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 4);
      assert.ok(includedTypeCalls.some((types) => types.includes("tourist_attraction")));
      assertBounds(result);

      scenario = "neutral";
      result = await run("Joyful", "");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 0);
      assert.ok(includedTypeCalls.every((types) => !types.includes("hiking_area")));
      assert.ok(
        result.routeGenerationDiagnostics.candidateEligibility.every(
          (candidate) => (candidate.moodEvidenceCount ?? 0) === 0,
        ),
      );
      assertBounds(result);

      scenario = "unknown";
      const unknown = await run("malformed", "unknown");
      const unknownScore = unknown.scenic_score;
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 0);
      const none = await run("", "");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 0);
      assert.equal(unknownScore, none.scenic_score);
      assertBounds(none);

      scenario = "no-preference-time";
      result = await run("", "", 120);
      const generatedCandidates = result.routeGenerationDiagnostics.candidateEligibility.filter(
        (candidate) => candidate.candidateSource === "scenik",
      );
      const selectedNoPreference = generatedCandidates.find((candidate) => candidate.selected);
      const shorterHigherScore = generatedCandidates.find(
        (candidate) =>
          candidate.actualAddedMinutes === 50 &&
          (candidate.scenicScore ?? -1) > (selectedNoPreference?.scenicScore ?? Number.MAX_VALUE),
      );
      assert.ok(selectedNoPreference, JSON.stringify(generatedCandidates));
      assert.equal(selectedNoPreference.actualAddedMinutes, 110);
      assert.ok((selectedNoPreference.scenicScore ?? 0) >= 40);
      assert.ok((selectedNoPreference.scenicScore ?? 100) < 60);
      assert.equal(selectedNoPreference.duplicateEligible, true);
      assert.equal(selectedNoPreference.budgetEligible, true);
      assert.equal(selectedNoPreference.evidenceEligible, true);
      assert.equal(selectedNoPreference.routeShapeEligible, true);
      assert.equal(selectedNoPreference.preferredQualityEligible, false);
      assert.equal(selectedNoPreference.timeCommitmentEligible, true);
      assert.equal(selectedNoPreference.moodEvidenceCount, 0);
      assert.equal(selectedNoPreference.themeEvidenceCount, 0);
      assert.ok((selectedNoPreference.naturalEvidenceCount ?? 0) > 0);
      assert.ok(shorterHigherScore);
      assert.equal(shorterHigherScore.actualAddedMinutes, 50);
      assert.equal(shorterHigherScore.allowanceUtilisation, 50 / 120);
      assert.equal(shorterHigherScore.duplicateEligible, true);
      assert.equal(shorterHigherScore.budgetEligible, true);
      assert.equal(shorterHigherScore.evidenceEligible, true);
      assert.equal(shorterHigherScore.routeShapeEligible, true);
      assert.equal(shorterHigherScore.routeShapeRejectionReason, null);
      assert.equal(shorterHigherScore.waypointSpurDetected, false);
      assert.equal(shorterHigherScore.qualityEligible, true);
      assert.equal(shorterHigherScore.preferredQualityEligible, true);
      assert.equal(shorterHigherScore.timeCommitmentEligible, true);
      assert.ok((shorterHigherScore.baselineScoreImprovement ?? 0) >= 6);
      assert.ok((shorterHigherScore.scenicScore ?? 0) >= 60);
      assert.equal(shorterHigherScore.moodEvidenceCount, 0);
      assert.equal(shorterHigherScore.themeEvidenceCount, 0);
      assert.equal(shorterHigherScore.rejectionReason, "LOWER_TIME_FULFILMENT_BAND");
      assert.equal(result.selectedRouteDurationSeconds, baselineSeconds + 110 * 60);
      assert.equal(result.directions.durationSeconds, result.selectedRouteDurationSeconds);
      assert.equal(result.selectedWinner, "scenik");
      assert.ok(
        includedTypeCalls.every(
          (types) => JSON.stringify(types) === JSON.stringify(GENERIC_SCENIC_TYPES),
        ),
      );
      assert.equal(includedTypeCalls.length, returnedPrimaryTypeCalls.length);
      assert.ok(
        returnedPrimaryTypeCalls.every((returnedTypes, index) =>
          returnedTypes.every((type) => includedTypeCalls[index].includes(type)),
        ),
      );
      assertBounds(result);

      scenario = "loss";
      result = await run("Adventurous", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      const generated = result.routeGenerationDiagnostics.candidateEligibility.find(
        (candidate) => candidate.candidateSource === "scenik",
      );
      assert.ok(generated);
      assert.ok(submitted.length > 0);
      assert.ok(
        generated.evidenceMatchedToGeometry == null || generated.evidenceMatchedToGeometry === 0,
      );
      assert.ok(
        generated.evidenceMatchedThroughWaypoints == null ||
          generated.evidenceMatchedThroughWaypoints === 0,
      );
      assert.equal(generated.selected, false);
      assertBounds(result);
    } finally {
      console.info = originalInfo;
      mock.restore();
    }
  });
});
