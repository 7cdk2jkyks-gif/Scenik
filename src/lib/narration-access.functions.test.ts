import { describe, expect, test } from "bun:test";
import { liveNarrationAccess } from "./narration-access.functions";

const USER = "11111111-1111-4111-8111-111111111111";
const record = (overrides: Record<string, unknown> = {}) => ({
  user_id: USER,
  provider: "apple",
  environment: "live",
  status: "active",
  product_id: "com.GoScenik.premium.monthly",
  entitlement_id: "premium",
  current_period_end: "2030-01-01T00:00:00Z",
  period_type: "normal",
  ...overrides,
});

describe("authoritative live Scenic Narration", () => {
  test("denies historical or hydrated narration for missing and expired access", () => {
    expect(liveNarrationAccess({ records: [], verifiedUserId: USER }).authorized).toBe(false);
    expect(
      liveNarrationAccess({
        records: [record({ current_period_end: "2020-01-01T00:00:00Z" })],
        verifiedUserId: USER,
      }).authorized,
    ).toBe(false);
  });

  test("allows only an authoritative trial or subscriber", () => {
    expect(liveNarrationAccess({ records: [record()], verifiedUserId: USER }).authorized).toBe(
      true,
    );
    expect(
      liveNarrationAccess({
        records: [record({ status: "trialing", period_type: "trial" })],
        verifiedUserId: USER,
      }).authorized,
    ).toBe(true);
  });

  test("ignores CustomerInfo-like and tester fields", () => {
    expect(
      liveNarrationAccess({
        records: [record({ environment: "sandbox", customerInfo: true, internalTester: true })],
        verifiedUserId: USER,
        production: true,
      }).authorized,
    ).toBe(false);
  });
});
