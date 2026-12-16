import { test, expect } from "bun:test";
import { journeyEndpointLabel, resumedJourneyLabel } from "./journey-presentation";
import { createFoodFunnel, safeFoodFunnel } from "./food-funnel-diagnostics";
import { createMarkerDiagnosticRecorder, type MarkerDiagnostic } from "./marker-diagnostics";
import { createPositionPresenter, positionIcon } from "./navigation-position";

test("coordinate endpoints show resolved place or Current location, never latitude", () => {
  expect(journeyEndpointLabel("51.123456,-1.234567", "Starting point", "Market Street, Bath")).toBe(
    "Market Street, Bath",
  );
  expect(journeyEndpointLabel("51.123456,-1.234567", "Starting point")).toBe("Current location");
  expect(journeyEndpointLabel("51.123456,-1.234567", "Starting point", "51.123456,-1.234567")).toBe(
    "Current location",
  );
  expect(journeyEndpointLabel("51.123456", "Starting point")).toBe("Current location");
  expect(journeyEndpointLabel("Bath, UK", "Destination")).toBe("Bath");
  expect(journeyEndpointLabel("", "Destination")).toBe("Destination");
});
test("resumed copy identifies original generation time rather than resume time", () => {
  const label = resumedJourneyLabel("2026-10-03T11:48:03Z");
  expect(label).toContain("Resumed introductory journey");
  expect(label).toContain("Originally generated");
  expect(label).toContain("2026");
  expect(resumedJourneyLabel(null)).toContain("Original generation time unavailable");
  expect(resumedJourneyLabel("bad")).not.toContain("Invalid Date");
});
test("Food funnel observes subtype-specific stages without filtering/changing provider results", () => {
  const make = (id: string, type: string, rating = 4.5) => ({
    id,
    primaryType: type,
    types: [type],
    displayName: id,
    rating,
    userRatingCount: 30,
    lat: 51,
    lng: -1,
  });
  const good = make("private-cafe", "cafe");
  const weak = make("private-bakery", "bakery", 2);
  const other = make("private-pub", "pub");
  const raw = [good, weak, other];
  const before = JSON.stringify(raw);
  const funnel = createFoodFunnel("Food & drink", "Coffee & cake");
  funnel.search(raw, [good, other]);
  funnel.route([good, other]);
  funnel.surface([
    {
      name: "private-cafe",
      category: "cafe",
      evidenceTypes: ["cafe"],
      atSeconds: 1,
      description: "",
    },
  ]);
  expect(funnel.snapshot()).toEqual({
    searched: 2,
    qualityAccepted: 1,
    routeAssociated: 1,
    surfaced: 1,
  });
  expect(JSON.stringify(funnel.snapshot())).not.toContain("private");
  expect(JSON.stringify(raw)).toBe(before);
  expect(createFoodFunnel(null, null).snapshot()).toBeNull();
});
test("food counts clamp and project only explicit numeric fields", () => {
  expect(
    safeFoodFunnel({
      searched: Infinity,
      qualityAccepted: -1,
      routeAssociated: 999999,
      surfaced: 2.5,
    }),
  ).toEqual({ searched: 0, qualityAccepted: 0, routeAssociated: 1000, surfaced: 2 });
  const f = createFoodFunnel("Food & drink", "Coffee & cake");
  const place = {
    id: "private",
    primaryType: "cafe",
    types: ["cafe"],
    displayName: "Cafe",
    rating: 5,
    userRatingCount: 50,
    lat: 1,
    lng: 2,
  };
  for (let i = 0; i < 1005; i++) f.search([place], [place]);
  expect(f.snapshot()?.searched).toBe(1000);
});
test("marker diagnostics deduplicate and discard arbitrary payloads", () => {
  const seen: MarkerDiagnostic[] = [];
  const record = createMarkerDiagnosticRecorder((d) => seen.push(d));
  const payload = {
    marker: "neutral",
    reason: "NO_FIX",
    lat: 51.123456,
    token: "private",
  } as MarkerDiagnostic;
  record(payload);
  record(payload);
  record({ marker: "neutral", reason: "private" } as unknown as MarkerDiagnostic);
  expect(seen).toEqual([{ marker: "neutral", reason: "NO_FIX" }]);
});
test("neutral remains opaque and non-directional until accepted heading; expiry removes arrow", () => {
  let now = 1000;
  let expire!: () => void;
  let icon = positionIcon("neutral", 0, 7);
  const diagnostics: MarkerDiagnostic[] = [];
  const presenter = createPositionPresenter(
    (next) => {
      icon = next;
    },
    7,
    () => 0,
    {
      now: () => now,
      frame: () => 1,
      cancelFrame() {},
      timer: (f) => {
        expire = f;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer() {},
    },
    undefined,
    (d) => diagnostics.push(d),
  );
  presenter.setNavigation(true);
  expect(icon.path).toBe(7);
  expect(icon.fillOpacity).toBe(1);
  presenter.update({ heading: 30, speed: 0, accuracy: 5, timestamp: now });
  expect(icon.path).toBe(7);
  expect(diagnostics.at(-1)?.reason).toBe("NOT_MOVING");
  presenter.deviceHeading(30, 5, now);
  expect(typeof icon.path).toBe("string");
  now += 4000;
  expire();
  expect(icon.path).toBe(7);
  expect(icon.fillOpacity).toBe(1);
  expect(diagnostics.at(-1)?.reason).toBe("HEADING_EXPIRED");
  presenter.update(null, "POSITION_REJECTED_ACCURACY");
  expect(diagnostics.at(-1)?.reason).toBe("POSITION_REJECTED_ACCURACY");
  presenter.destroy();
});

test("route summary carries only bounded food counters, never place payloads", async () => {
  const { serializeRouteGenerationDiagnostic } = await import("./route-generation-diagnostics");
  const food = {
    searched: 4,
    qualityAccepted: 2,
    routeAssociated: 1,
    surfaced: 1,
    name: "private-place",
    coordinates: [51.123456, -1.234567],
  };
  const output = serializeRouteGenerationDiagnostic({
    correlationId: "safe",
    requestedExtraMinutes: 75,
    baselineDurationSeconds: 500,
    plannedExplorationStages: [],
    attemptsPlanned: 0,
    attemptsCompleted: 0,
    intendedTargetMinutes: [],
    adaptiveTargetMinutes: [],
    actualAddedMinutesReturned: 37,
    outcomeClassification: "WEAK_ROUTE_SELECTED",
    candidateEligibility: [],
    candidateScenicScores: [],
    finalSelectionReason: null,
    totalServerProcessingDurationMs: 1,
    foodFunnel: food,
  });
  expect(output).toContain(
    '"foodFunnel":{"searched":4,"qualityAccepted":2,"routeAssociated":1,"surfaced":1}',
  );
  expect(output).not.toContain("private-place");
  expect(output).not.toContain("51.123456");
});
