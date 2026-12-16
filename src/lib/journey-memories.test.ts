import { test, expect } from "bun:test";
import { memoriesOwnerMatches, memoryDetails } from "./journey-memories";
import { requireScenikSubscription } from "./product-access.server";
const owner = "00000000-0000-4000-8000-000000000001";
test("photo owner never follows another account and private metadata is omitted", () => {
  expect(memoriesOwnerMatches(owner, owner)).toBe(true);
  expect(memoriesOwnerMatches(owner, "00000000-0000-4000-8000-000000000002")).toBe(false);
  expect(memoriesOwnerMatches(owner, undefined)).toBe(false);
  expect(memoryDetails({ source: "saved", score: NaN, mood: "PRIVATE ADDRESS" })).toEqual({
    source: "saved",
    score: null,
  });
});
test("original configured paid products use the same server gate; expired and wrong-owner records deny", () => {
  const previous = process.env.SCENIK_APPLE_V1_PRODUCTS_ENABLED,
    products = process.env.SCENIK_REVENUECAT_PRODUCT_IDS;
  process.env.SCENIK_APPLE_V1_PRODUCTS_ENABLED = "true";
  const ids = ["com.GoScenik.premium.monthly", "com.GoScenik.premium.annual"];
  process.env.SCENIK_REVENUECAT_PRODUCT_IDS = ids.join(",");
  try {
    for (const product_id of ids) {
      const row = {
        user_id: owner,
        provider: "apple",
        environment: "live",
        product_id,
        entitlement_id: "premium",
        status: "active",
        period_type: "normal",
        current_period_end: "2099-01-01T00:00:00Z",
      };
      expect(
        requireScenikSubscription({ records: [row], verifiedUserId: owner, production: true })
          .access,
      ).toBe("premium");
      expect(() =>
        requireScenikSubscription({ records: [row], verifiedUserId: "other", production: true }),
      ).toThrow();
      expect(() =>
        requireScenikSubscription({
          records: [{ ...row, current_period_end: "2020-01-01T00:00:00Z" }],
          verifiedUserId: owner,
          production: true,
        }),
      ).toThrow();
    }
  } finally {
    if (previous === undefined) delete process.env.SCENIK_APPLE_V1_PRODUCTS_ENABLED;
    else process.env.SCENIK_APPLE_V1_PRODUCTS_ENABLED = previous;
    if (products === undefined) delete process.env.SCENIK_REVENUECAT_PRODUCT_IDS;
    else process.env.SCENIK_REVENUECAT_PRODUCT_IDS = products;
  }
});
