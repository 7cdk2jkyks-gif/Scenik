import { describe, expect, test } from "bun:test";
import { authoritativeProductEntitlement } from "./product-entitlement.server";
import { requireScenikSubscription } from "./product-access.server";

const USER = "11111111-1111-4111-8111-111111111111";
const FUTURE = "2099-01-01T00:00:00Z";

function apple(overrides: Record<string, unknown> = {}) {
  return {
    user_id: USER,
    provider: "apple",
    environment: "live",
    status: "active",
    product_id: "com.GoScenik.premium.monthly",
    entitlement_id: "premium",
    current_period_end: FUTURE,
    period_type: "normal",
    ...overrides,
  };
}

describe("Sprint C authoritative product access", () => {
  test("denies missing and expired subscriptions", () => {
    expect(() => requireScenikSubscription({ records: [], verifiedUserId: USER })).toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
    expect(() =>
      requireScenikSubscription({
        records: [apple({ current_period_end: "2020-01-01T00:00:00Z" })],
        verifiedUserId: USER,
      }),
    ).toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
  });

  test("allows paid and authoritative trial records", () => {
    expect(requireScenikSubscription({ records: [apple()], verifiedUserId: USER })).toMatchObject({
      access: "premium",
      trialClassification: "authoritative_paid",
    });
    expect(
      requireScenikSubscription({
        records: [apple({ status: "trialing", period_type: "trial" })],
        verifiedUserId: USER,
      }).access,
    ).toBe("premium_trial");
  });

  test("classifies trusted paid periods while preserving legacy null compatibility", () => {
    for (const period_type of ["normal", "intro", "promo"]) {
      expect(
        authoritativeProductEntitlement({
          records: [apple({ period_type })],
          verifiedUserId: USER,
        }),
      ).toEqual({ access: "premium", trialClassification: "authoritative_paid" });
    }
    for (const period_type of ["unknown", null]) {
      expect(
        authoritativeProductEntitlement({
          records: [apple({ period_type })],
          verifiedUserId: USER,
        }),
      ).toEqual({ access: "premium", trialClassification: "unknown" });
    }
    expect(
      authoritativeProductEntitlement({
        records: [apple({ period_type: null, current_period_end: "2020-01-01T00:00:00Z" })],
        verifiedUserId: USER,
      }).access,
    ).toBe("non_subscriber");
    expect(
      authoritativeProductEntitlement({
        records: [apple({ status: "canceled", period_type: "normal" })],
        verifiedUserId: USER,
      }).access,
    ).toBe("premium");
  });

  test("client, sandbox, wrong-owner and tester-like values cannot authorize", () => {
    for (const record of [
      apple({ environment: "sandbox" }),
      apple({ user_id: "22222222-2222-4222-8222-222222222222" }),
      apple({ isPremium: true, internalTester: true }),
    ]) {
      const result = authoritativeProductEntitlement({
        records: [record],
        verifiedUserId: USER,
        production: true,
      });
      if (record.user_id === USER && record.environment === "live") {
        // Unknown client-only fields are deliberately irrelevant to a valid server record.
        expect(result.access).toBe("premium");
      } else expect(result.access).toBe("non_subscriber");
    }
  });
});
