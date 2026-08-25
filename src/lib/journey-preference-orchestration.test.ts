import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("preference-led Production route orchestration", () => {
  it("connects preference allocation, feasibility, association, scoring and selection", async () => {
    // @ts-expect-error Bun provides module mocks without repository-wide Bun declarations.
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
    type Scenario = "preference" | "fallback" | "duplicates" | "neutral" | "unknown" | "loss";
    type CandidateDiagnostic = {
      candidateSource?: string;
      evidenceConsidered?: number;
      evidenceMatchedToGeometry?: number;
      evidenceMatchedThroughWaypoints?: number;
      moodEvidenceCount?: number;
      selected?: boolean;
      themeEvidenceCount?: number;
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
    let placesCalls = 0;
    let routeCalls = 0;
    let includedTypeCalls: string[][] = [];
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
      internalDiagnosticsEnabled: () => true,
      isInternalTestUser: () => true,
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
        let places =
          scenario === "preference" || scenario === "loss"
            ? preferencePlaces
            : scenario === "duplicates" && preferenceSearch
              ? [preferencePlaces[0], preferencePlaces[0]]
              : preferenceSearch
                ? []
                : genericPlaces;
        if (reversePlaces) places = [...places].reverse();
        return places;
      },
      computeDirections: async (input: {
        waypoints?: Array<{ lat: number; lng: number }>;
        alternatives?: boolean;
      }) => {
        if (!input.waypoints?.length || input.alternatives) {
          return directions([origin, destination], baselineSeconds);
        }
        routeCalls += 1;
        submitted.push(input.waypoints.map((point) => ({ ...point })));
        const returnedPoints =
          scenario === "loss"
            ? [origin, { lat: 50.98, lng: 0 }, destination]
            : [origin, ...input.waypoints, destination];
        return directions(returnedPoints, baselineSeconds + 8 * 60);
      },
    }));

    const originalInfo = console.info;
    console.info = () => {};
    try {
      const { planScenicRoute } = await import(
        `./routes.functions?preference-orchestration=${Date.now()}`
      );
      const run = async (mood: string, theme: string) => {
        placesCalls = 0;
        routeCalls = 0;
        includedTypeCalls = [];
        submitted = [];
        return (
          planScenicRoute as unknown as (input: {
            data: {
              start_address: string;
              end_address: string;
              mood: string;
              theme: string;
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
            extra_minutes: 10,
            stops: [],
          },
          context: { userId: "00000000-0000-4000-8000-000000000000", supabase: {} },
        });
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
      assert.ok(selectedPreference.themeEvidenceCount > 0);
      assert.ok(result.scenic_score > 0);
      assertBounds(result);

      reversePlaces = true;
      const reversed = await run("Adventurous", "Forest");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.deepEqual(submitted[0], expectedConstruction);
      assert.equal(reversed.selectedWinner, result.selectedWinner);
      reversePlaces = false;

      scenario = "fallback";
      result = await run("", "Foodie");
      assert.equal(placesCalls, 5);
      assert.equal(routeCalls, 2);
      assert.ok(includedTypeCalls.some((types) => types.includes("tourist_attraction")));
      assert.equal(result.selectedWinner, "scenik");
      const selectedGeneric = result.routeGenerationDiagnostics.candidateEligibility.find(
        (candidate) => candidate.selected,
      );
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
