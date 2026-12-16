import { describe, expect, test } from "bun:test";
import { executeSaveRouteBoundary } from "./routes.functions";

const USER = "11111111-1111-4111-8111-111111111111";
const active = (periodType: string) => ({
  user_id: USER,
  provider: "apple",
  environment: "live",
  status: periodType === "trial" ? "trialing" : "active",
  product_id: "com.GoScenik.premium.monthly",
  entitlement_id: "premium",
  current_period_end: "2030-01-01T00:00:00Z",
  period_type: periodType,
});

describe("direct save-route access", () => {
  test("denies a direct non-subscriber mutation before insertion", async () => {
    let inserts = 0;
    await expect(
      executeSaveRouteBoundary({
        verifiedUserId: USER,
        subscriptions: [],
        insert: async () => ++inserts,
      }),
    ).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
    expect(inserts).toBe(0);
  });

  test("allows an authoritative subscriber or trial", async () => {
    for (const periodType of ["normal", "trial"]) {
      let inserts = 0;
      await expect(
        executeSaveRouteBoundary({
          verifiedUserId: USER,
          subscriptions: [active(periodType)],
          insert: async () => ++inserts,
        }),
      ).resolves.toBe(1);
      expect(inserts).toBe(1);
    }
  });
});

test("server-verified included journey may be saved without granting subscription", async () => {
  let inserts = 0;
  expect(
    await executeSaveRouteBoundary({
      verifiedUserId: USER,
      subscriptions: [],
      introductoryAuthorized: true,
      insert: async () => ++inserts,
    }),
  ).toBe(1);
});

test("introductory save accepts only the stored route or its server-retained upgrade", async () => {
  const { matchesIntroductorySave } = await import("./routes.functions");
  const saved = {
    journey_history_id: USER,
    title: "A real journey",
    mood: "Curious",
    theme: "Forest",
    extra_minutes: 20,
    start_address: "Oxford",
    start_lat: 51.7,
    start_lng: -1.2,
    end_address: "Bath",
    end_lat: 51.3,
    end_lng: -2.3,
    waypoints: [{ name: "View", lat: 51.5, lng: -2, description: "Lookout" }],
    scenic_score: 90,
    narrative: "A journey",
    highlights: ["Forest"],
  };
  const persisted = {
    ...saved,
    start: { address: saved.start_address, lat: saved.start_lat, lng: saved.start_lng },
    end: { address: saved.end_address, lat: saved.end_lat, lng: saved.end_lng },
    routeUpgradeCandidate: { payload: { scenic_score: 95 } },
  } as unknown as Parameters<typeof matchesIntroductorySave>[1];
  expect(matchesIntroductorySave(saved, persisted)).toBe(true);
  expect(matchesIntroductorySave({ ...saved, scenic_score: 95 }, persisted)).toBe(true);
  expect(matchesIntroductorySave({ ...saved, end_lat: 60 }, persisted)).toBe(false);
  expect(matchesIntroductorySave({ ...saved, waypoints: [] }, persisted)).toBe(false);
  expect(
    matchesIntroductorySave(
      { ...saved, journey_history_id: "22222222-2222-4222-8222-222222222222" },
      persisted,
    ),
  ).toBe(false);
  expect(matchesIntroductorySave(saved, null)).toBe(false);
});
