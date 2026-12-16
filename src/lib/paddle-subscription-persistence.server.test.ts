import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  executePaddleSubscriptionCreatedWebhook,
  persistPaddleWebhookSubscription,
  persistRestoredPaddleSubscription,
  type PaddleSubscriptionPersistenceRow,
} from "./paddle-subscription-persistence.server";
import { subscriptionAuthorizesPremium } from "./subscription-entitlement.server";
import { createPaddleOwnershipBinding } from "./paddle-ownership.server";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const fixture = {
  id: "sub_real",
  customerId: "ctm_real",
  status: "active",
  customData: { userId: USER, ownershipProof: "" },
  currentBillingPeriod: {
    startsAt: "2026-08-01T00:00:00Z",
    endsAt: "2099-09-01T00:00:00Z",
  },
  items: [
    {
      product: { id: "pro_real123", importMeta: { externalId: "scenik_premium" } },
      price: { importMeta: { externalId: "scenik_premium_monthly_v2" } },
    },
  ],
};

function authorizes(row: PaddleSubscriptionPersistenceRow): boolean {
  return subscriptionAuthorizesPremium({
    record: row,
    verifiedUserId: row.user_id,
    production: true,
  });
}

describe("connected Paddle immutable Product ID persistence", () => {
  const original = process.env.SCENIK_PADDLE_PRODUCT_IDS;
  const originalLiveSecret = process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
  const originalSandboxSecret = process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;
  let sandboxBinding: { userId: string; ownershipProof: string };
  beforeAll(async () => {
    process.env.SCENIK_PADDLE_PRODUCT_IDS = "pro_real123";
    process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = "test-live-ownership-secret";
    process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET = "test-sandbox-ownership-secret";
    fixture.customData = await createPaddleOwnershipBinding({
      verifiedUserId: USER,
      environment: "live",
    });
    sandboxBinding = await createPaddleOwnershipBinding({
      verifiedUserId: USER,
      environment: "sandbox",
    });
  });
  afterAll(() => {
    if (original === undefined) delete process.env.SCENIK_PADDLE_PRODUCT_IDS;
    else process.env.SCENIK_PADDLE_PRODUCT_IDS = original;
    if (originalLiveSecret === undefined) delete process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
    else process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = originalLiveSecret;
    if (originalSandboxSecret === undefined) delete process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;
    else process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET = originalSandboxSecret;
  });

  test("webhook path persists provider product.id and entitlement ignores conflicting friendly ID", async () => {
    const rows: PaddleSubscriptionPersistenceRow[] = [];
    const row = await persistPaddleWebhookSubscription(fixture, "live", {
      userExists: async (userId) => userId === USER,
      upsert: async (value) => void rows.push(value),
    });
    expect(rows).toHaveLength(1);
    expect(row?.product_id).toBe("pro_real123");
    expect(row?.product_id).not.toBe("scenik_premium");
    expect(authorizes(row!)).toBe(true);
  });

  test("Production webhook orchestration persists before its post-persist action", async () => {
    const events: string[] = [];
    let stored: PaddleSubscriptionPersistenceRow | null = null;
    const row = await executePaddleSubscriptionCreatedWebhook(fixture, "live", {
      userExists: async (userId) => userId === USER,
      upsert: async (value) => {
        stored = value;
        events.push("persist");
      },
      afterPersist: async (value) => {
        expect(value === stored).toBe(true);
        events.push("after");
      },
    });
    expect(events).toEqual(["persist", "after"]);
    expect(row).toMatchObject({ user_id: USER, product_id: "pro_real123", environment: "live" });
    expect(authorizes(row!)).toBe(true);
  });

  test("Production webhook orchestration performs no post-persist action for rejected input", async () => {
    for (const value of [
      { ...fixture, items: [{ ...fixture.items[0], product: { id: "friendly" } }] },
      { ...fixture, customData: { userId: OTHER_USER } },
    ]) {
      let writes = 0;
      let after = 0;
      const row = await executePaddleSubscriptionCreatedWebhook(value, "live", {
        userExists: async (userId) => userId === USER,
        upsert: async () => void (writes += 1),
        afterPersist: async () => void (after += 1),
      });
      expect(row).toBeNull();
      expect({ writes, after }).toEqual({ writes: 0, after: 0 });
    }
  });

  test("webhook path rejects malformed product and wrong user binding before persistence", async () => {
    for (const subscription of [
      { ...fixture, items: [{ ...fixture.items[0], product: { id: "scenik_premium" } }] },
      { ...fixture, customData: { userId: OTHER_USER } },
    ]) {
      let writes = 0;
      const row = await persistPaddleWebhookSubscription(subscription, "live", {
        userExists: async (userId) => userId === USER,
        upsert: async () => {
          writes += 1;
        },
      });
      expect(row).toBeNull();
      expect(writes).toBe(0);
    }
  });

  test("wrong product, sandbox and invalid period persist truthfully but fail entitlement", async () => {
    const cases = [
      {
        subscription: {
          ...fixture,
          items: [{ ...fixture.items[0], product: { id: "pro_wrong" } }],
        },
        environment: "live" as const,
      },
      {
        subscription: { ...fixture, customData: sandboxBinding },
        environment: "sandbox" as const,
      },
      {
        subscription: {
          ...fixture,
          currentBillingPeriod: { ...fixture.currentBillingPeriod, endsAt: "not-a-date" },
        },
        environment: "live" as const,
      },
    ];
    for (const item of cases) {
      let after = 0;
      const row = await executePaddleSubscriptionCreatedWebhook(
        item.subscription,
        item.environment,
        {
          userExists: async () => true,
          upsert: async () => undefined,
          afterPersist: async () => void (after += 1),
        },
      );
      expect(row).not.toBeNull();
      expect(after).toBe(1);
      expect(authorizes(row!)).toBe(false);
    }
  });

  test("restore path preserves verified ownership/environment and persists immutable product.id", async () => {
    let stored: PaddleSubscriptionPersistenceRow | null = null;
    const row = await persistRestoredPaddleSubscription(
      { subscription: fixture, verifiedUserId: USER, environment: "live" },
      { upsert: async (value) => void (stored = value) },
    );
    expect(stored === row).toBe(true);
    expect(row).toMatchObject({
      user_id: USER,
      environment: "live",
      product_id: "pro_real123",
      price_id: "scenik_premium_monthly_v2",
    });
    expect(authorizes(row!)).toBe(true);
  });

  test("restore rejects malformed product and friendly historical rows remain unauthorized", async () => {
    let writes = 0;
    const restored = await persistRestoredPaddleSubscription(
      {
        subscription: { ...fixture, items: [{ ...fixture.items[0], product: undefined }] },
        verifiedUserId: USER,
        environment: "live",
      },
      { upsert: async () => void (writes += 1) },
    );
    expect(restored).toBeNull();
    expect(writes).toBe(0);
    const wrongProduct = await persistRestoredPaddleSubscription(
      {
        subscription: {
          ...fixture,
          items: [{ ...fixture.items[0], product: { id: "pro_wrong" } }],
        },
        verifiedUserId: USER,
        environment: "live",
      },
      { upsert: async () => undefined },
    );
    expect(wrongProduct).not.toBeNull();
    expect(authorizes(wrongProduct!)).toBe(false);
    expect(
      subscriptionAuthorizesPremium({
        record: {
          ...fixture,
          user_id: USER,
          provider: "paddle",
          environment: "live",
          product_id: "scenik_premium",
          current_period_end: fixture.currentBillingPeriod.endsAt,
        },
        verifiedUserId: USER,
        production: true,
      }),
    ).toBe(false);
  });
});
