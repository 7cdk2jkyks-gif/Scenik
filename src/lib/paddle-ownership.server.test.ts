import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPaddleOwnershipBinding, verifiedPaddleOwnership } from "./paddle-ownership.server";
import { executePaddleCheckoutBindingBoundary } from "./payments.functions";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

describe("Paddle durable ownership proof", () => {
  const original = process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
  beforeAll(() => {
    process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = "test-live-ownership-secret";
  });
  afterAll(() => {
    if (original === undefined) delete process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
    else process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = original;
  });

  test("binds the canonical authenticated user and rejects substitution or environment replay", async () => {
    const binding = await createPaddleOwnershipBinding({
      verifiedUserId: USER_A,
      environment: "live",
    });
    expect(await verifiedPaddleOwnership({ ...binding, environment: "live" })).toBe(USER_A);
    expect(
      await verifiedPaddleOwnership({ ...binding, userId: USER_B, environment: "live" }),
    ).toBeNull();
    expect(await verifiedPaddleOwnership({ ...binding, environment: "sandbox" })).toBeNull();
    expect(
      await verifiedPaddleOwnership({
        userId: USER_A,
        ownershipProof: "malformed",
        environment: "live",
      }),
    ).toBeNull();
  });

  test("Production-used checkout boundary rejects client ownership and emits server-owned metadata", async () => {
    await expect(
      executePaddleCheckoutBindingBoundary({
        data: { userId: USER_B },
        verifiedUserId: USER_A,
        trustedEnvironment: () => "live",
      }),
    ).rejects.toThrow();
    const binding = await executePaddleCheckoutBindingBoundary({
      data: {},
      verifiedUserId: USER_A,
      trustedEnvironment: () => "live",
    });
    expect(binding.userId).toBe(USER_A);
    expect(await verifiedPaddleOwnership({ ...binding, environment: "live" })).toBe(USER_A);
  });
});
