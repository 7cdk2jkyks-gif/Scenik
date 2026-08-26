import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  parseCanonicalEntitlementTimestamp,
  subscriptionAuthorizesPremium,
} from "./subscription-entitlement.server";
import {
  configuredPaddleProductIds,
  immutablePaddleProductId,
} from "./provider-identifiers.server";

const USER = "11111111-1111-4111-8111-111111111111";
const base = {
  user_id: USER,
  provider: "paddle",
  environment: "live",
  status: "active",
  product_id: "pro_immutable",
  current_period_end: "2099-01-01T00:00:00.000Z",
};

describe("Production subscription entitlement", () => {
  const original = process.env.SCENIK_PADDLE_PRODUCT_IDS;
  beforeAll(() => {
    process.env.SCENIK_PADDLE_PRODUCT_IDS = "pro_immutable";
  });
  afterAll(() => {
    if (original === undefined) delete process.env.SCENIK_PADDLE_PRODUCT_IDS;
    else process.env.SCENIK_PADDLE_PRODUCT_IDS = original;
  });
  test("accepts only owned live approved Paddle state", () => {
    expect(
      subscriptionAuthorizesPremium({ record: base, verifiedUserId: USER, production: true }),
    ).toBe(true);
    for (const record of [
      { ...base, environment: "sandbox" },
      { ...base, product_id: "wrong" },
      { ...base, status: "expired" },
      { ...base, user_id: "22222222-2222-4222-8222-222222222222" },
    ])
      expect(
        subscriptionAuthorizesPremium({ record, verifiedUserId: USER, production: true }),
      ).toBe(false);
  });

  test("preserves valid cancellation access only until its trusted period end", () => {
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, status: "canceled" },
        verifiedUserId: USER,
        production: true,
      }),
    ).toBe(true);
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, status: "canceled", current_period_end: "2020-01-01T00:00:00Z" },
        verifiedUserId: USER,
        production: true,
      }),
    ).toBe(false);
  });

  test("fails closed for every missing, invalid, or expired period", () => {
    const nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    for (const current_period_end of [
      null,
      "",
      "   ",
      "not-a-date",
      "2029-12-31T23:59:59.999Z",
      "2030-01-01T00:00:00.000Z",
    ]) {
      expect(
        subscriptionAuthorizesPremium({
          record: { ...base, current_period_end },
          verifiedUserId: USER,
          production: true,
          nowMs,
        }),
      ).toBe(false);
    }
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, current_period_end: "2030-01-01T00:00:00.001Z" },
        verifiedUserId: USER,
        production: true,
        nowMs,
      }),
    ).toBe(true);
  });

  test("accepts only explicit canonical ISO instants and rejects normalized calendar input", () => {
    for (const value of [
      "2026-09-25T20:30:00Z",
      "2026-09-25T21:30:00+01:00",
      "2026-09-25T19:30:00-01:00",
    ])
      expect(Number.isFinite(parseCanonicalEntitlementTimestamp(value))).toBe(true);
    for (const value of [
      "01/02/2099",
      "2099-01-02",
      "2099-01-02T10:00:00",
      "2099-13-02T10:00:00Z",
      "2099-01-32T10:00:00Z",
      "2099-02-29T10:00:00Z",
      "2099-01-02T24:00:00Z",
      "2099-01-02T10:00:00Zjunk",
      " 2099-01-02T10:00:00Z ",
      "",
      "Infinity",
      "NaN",
      "32503680000000",
    ])
      expect(Number.isNaN(parseCanonicalEntitlementTimestamp(value))).toBe(true);
  });

  test("enforces exact millisecond entitlement boundaries", () => {
    const nowMs = parseCanonicalEntitlementTimestamp("2030-01-01T00:00:00.000Z");
    for (const current_period_end of ["2029-12-31T23:59:59.999Z", "2030-01-01T00:00:00.000Z"])
      expect(
        subscriptionAuthorizesPremium({
          record: { ...base, current_period_end },
          verifiedUserId: USER,
          production: true,
          nowMs,
        }),
      ).toBe(false);
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, current_period_end: "2030-01-01T00:00:00.001Z" },
        verifiedUserId: USER,
        production: true,
        nowMs,
      }),
    ).toBe(true);
  });

  test("requires a wholly valid immutable Paddle Product allowlist", () => {
    expect([...configuredPaddleProductIds(undefined)]).toEqual([]);
    expect([...configuredPaddleProductIds("   ")]).toEqual([]);
    expect([...configuredPaddleProductIds("scenik_premium")]).toEqual([]);
    expect([...configuredPaddleProductIds("pro_valid,scenik_premium")]).toEqual([]);
    expect([...configuredPaddleProductIds("pro_valid")]).toEqual(["pro_valid"]);
    expect(
      immutablePaddleProductId({ id: "pro_valid", importMeta: { externalId: "scenik_premium" } }),
    ).toBe("pro_valid");
    expect(immutablePaddleProductId({ importMeta: { externalId: "scenik_premium" } })).toBeNull();
  });

  test("missing, friendly, malformed and wrong Paddle configuration fail closed", () => {
    const previous = process.env.SCENIK_PADDLE_PRODUCT_IDS;
    for (const configured of [undefined, "", "scenik_premium", "pro_wrong", "pro_immutable,bad"]) {
      if (configured === undefined) delete process.env.SCENIK_PADDLE_PRODUCT_IDS;
      else process.env.SCENIK_PADDLE_PRODUCT_IDS = configured;
      expect(
        subscriptionAuthorizesPremium({ record: base, verifiedUserId: USER, production: true }),
      ).toBe(false);
    }
    process.env.SCENIK_PADDLE_PRODUCT_IDS = previous ?? "pro_immutable";
  });

  test("rejects canceled expiry and unknown status", () => {
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, status: "canceled", current_period_end: "2020-01-01T00:00:00Z" },
        verifiedUserId: USER,
        production: true,
      }),
    ).toBe(false);
    expect(
      subscriptionAuthorizesPremium({
        record: { ...base, status: "mystery" },
        verifiedUserId: USER,
        production: true,
      }),
    ).toBe(false);
  });

  test("accepts only Production Apple records with approved product and entitlement", () => {
    const apple = {
      ...base,
      provider: "apple",
      product_id: "com.GoScenik.premium.monthly",
      entitlement_id: "premium",
    };
    expect(
      subscriptionAuthorizesPremium({ record: apple, verifiedUserId: USER, production: true }),
    ).toBe(true);
    for (const record of [
      { ...apple, environment: "sandbox" },
      { ...apple, provider: "google" },
      { ...apple, product_id: "wrong" },
      { ...apple, entitlement_id: "wrong" },
    ])
      expect(
        subscriptionAuthorizesPremium({ record, verifiedUserId: USER, production: true }),
      ).toBe(false);
  });
});
