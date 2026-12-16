import assert from "node:assert/strict";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EventName } from "./paddle.server";
import { createPaddleOwnershipBinding } from "./paddle-ownership.server";
import { executePaddleWebhookRequest } from "./paddle-webhook-handler.server";
import {
  executePaddleSubscriptionCreatedWebhook,
  type PaddleSubscriptionPersistenceRow,
} from "./paddle-subscription-persistence.server";
import { subscriptionAuthorizesPremium } from "./subscription-entitlement.server";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

describe("connected Paddle webhook authenticity boundary", () => {
  const originalLive = process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
  const originalSandbox = process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;
  const originalProducts = process.env.SCENIK_PADDLE_PRODUCT_IDS;
  beforeAll(() => {
    process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = "test-live-ownership-secret";
    process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET = "test-sandbox-ownership-secret";
    process.env.SCENIK_PADDLE_PRODUCT_IDS = "pro_real123";
  });
  afterAll(() => {
    if (originalLive === undefined) delete process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
    else process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = originalLive;
    if (originalSandbox === undefined) delete process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;
    else process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET = originalSandbox;
    if (originalProducts === undefined) delete process.env.SCENIK_PADDLE_PRODUCT_IDS;
    else process.env.SCENIK_PADDLE_PRODUCT_IDS = originalProducts;
  });

  async function subscription(userId: string, environment: "live" | "sandbox") {
    return {
      id: `sub_${userId === USER_A ? "a" : "b"}`,
      customerId: `ctm_${userId === USER_A ? "a" : "b"}`,
      status: "active",
      customData: await createPaddleOwnershipBinding({ verifiedUserId: userId, environment }),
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
  }

  test("verification precedes persistence and invalid signatures fail closed", async () => {
    let writes = 0;
    const request = new Request("https://example.test/api/public/payments/webhook?env=live", {
      method: "POST",
      body: "raw-provider-body",
    });
    await expect(
      executePaddleWebhookRequest(request, {
        verify: async (incoming) => {
          expect(await incoming.text()).toBe("raw-provider-body");
          throw new Error("INVALID_SIGNATURE");
        },
        subscriptionCreated: async () => void (writes += 1),
        subscriptionUpdated: async () => void (writes += 1),
        subscriptionCanceled: async () => void (writes += 1),
      }),
    ).rejects.toThrow("INVALID_SIGNATURE");
    expect(writes).toBe(0);
  });

  test("verified events preserve signed owner, immutable product and environment", async () => {
    for (const environment of ["live", "sandbox"] as const) {
      for (const userId of [USER_A, USER_B]) {
        const rows: PaddleSubscriptionPersistenceRow[] = [];
        const providerSubscription = await subscription(userId, environment);
        await executePaddleWebhookRequest(
          new Request(`https://example.test/api/public/payments/webhook?env=${environment}`, {
            method: "POST",
            body: "signed",
          }),
          {
            verify: async () => ({
              eventType: EventName.SubscriptionCreated,
              data: providerSubscription,
            }),
            subscriptionCreated: async (data, env) => {
              await executePaddleSubscriptionCreatedWebhook(
                data as typeof providerSubscription,
                env,
                {
                  userExists: async (candidate) => [USER_A, USER_B].includes(candidate),
                  upsert: async (row) => void rows.push(row),
                  afterPersist: async () => undefined,
                },
              );
            },
            subscriptionUpdated: async () => undefined,
            subscriptionCanceled: async () => undefined,
          },
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          user_id: userId,
          product_id: "pro_real123",
          environment,
        });
        expect(rows[0].product_id).not.toBe("scenik_premium");
        expect(
          subscriptionAuthorizesPremium({
            record: rows[0],
            verifiedUserId: userId,
            production: true,
          }),
        ).toBe(environment === "live");
      }
    }
  });

  test("malformed verified payload and invalid environment perform no trusted write", async () => {
    let writes = 0;
    for (const url of [
      "https://example.test/api/public/payments/webhook?env=live",
      "https://example.test/api/public/payments/webhook?env=hostile",
    ]) {
      try {
        await executePaddleWebhookRequest(new Request(url, { method: "POST", body: "body" }), {
          verify: async () => ({ eventType: EventName.SubscriptionCreated, data: {} }),
          subscriptionCreated: async (data, environment) => {
            assert.deepEqual(data, {});
            await executePaddleSubscriptionCreatedWebhook({}, environment, {
              userExists: async () => true,
              upsert: async () => void (writes += 1),
              afterPersist: async () => undefined,
            });
          },
          subscriptionUpdated: async () => undefined,
          subscriptionCanceled: async () => undefined,
        });
      } catch {
        // Invalid environment is expected to fail before verification.
      }
    }
    expect(writes).toBe(0);
  });
});
