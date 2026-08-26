import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  executePaddleRestore,
  MAX_PADDLE_RESTORE_CUSTOMERS,
  MAX_PADDLE_RESTORE_SUBSCRIPTIONS_PER_CUSTOMER,
  type PaddleRestoreDependencies,
} from "./paddle-restore.server";
import type { PaddleSubscriptionPersistenceRow } from "./paddle-subscription-persistence.server";
import { subscriptionAuthorizesPremium } from "./subscription-entitlement.server";
import { createPaddleOwnershipBinding } from "./paddle-ownership.server";
import { executeRestorePurchasesBoundary } from "./payments.functions";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const subscription = {
  id: "sub_real123",
  customerId: "ctm_real123",
  status: "active",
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
  customData: { userId: USER, ownershipProof: "" },
};

function dependencies(overrides: Partial<PaddleRestoreDependencies> = {}) {
  const events: string[] = [];
  const rows: PaddleSubscriptionPersistenceRow[] = [];
  const value: PaddleRestoreDependencies = {
    rateLimit: async () => void events.push("limit"),
    getVerifiedEmail: async () => "verified@example.test",
    findCustomers: async (_email, environment, limit) => {
      events.push(`customers:${environment}:${limit}`);
      return { data: [{ id: "ctm_real123" }] };
    },
    findSubscriptions: async (_customer, environment, limit) => {
      events.push(`subscriptions:${environment}:${limit}`);
      return { data: [subscription] };
    },
    upsert: async (row) => {
      events.push("persist");
      rows.push(row);
    },
    ...overrides,
  };
  return { value, events, rows };
}

describe("Production-used Paddle restore orchestration", () => {
  const originalSecret = process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
  let otherBinding: { userId: string; ownershipProof: string };
  beforeAll(async () => {
    process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = "test-live-ownership-secret";
    subscription.customData = await createPaddleOwnershipBinding({
      verifiedUserId: USER,
      environment: "live",
    });
    otherBinding = await createPaddleOwnershipBinding({
      verifiedUserId: OTHER_USER,
      environment: "live",
    });
  });
  afterAll(() => {
    if (originalSecret === undefined) delete process.env.PAYMENTS_LIVE_WEBHOOK_SECRET;
    else process.env.PAYMENTS_LIVE_WEBHOOK_SECRET = originalSecret;
  });
  test("limits before gateway work and restores immutable product for authenticated owner", async () => {
    const prior = process.env.SCENIK_PADDLE_PRODUCT_IDS;
    process.env.SCENIK_PADDLE_PRODUCT_IDS = "pro_real123";
    try {
      const fixture = dependencies();
      const result = await executePaddleRestore({
        verifiedUserId: USER,
        environment: "live",
        dependencies: fixture.value,
      });
      expect(fixture.events).toEqual([
        "limit",
        "customers:live:3",
        "subscriptions:live:50",
        "persist",
      ]);
      expect(result.restored).toBe(true);
      expect(fixture.rows[0]).toMatchObject({
        user_id: USER,
        environment: "live",
        product_id: "pro_real123",
      });
      expect(fixture.rows[0].product_id).not.toBe("scenik_premium");
      expect(
        subscriptionAuthorizesPremium({
          record: fixture.rows[0],
          verifiedUserId: USER,
          production: true,
        }),
      ).toBe(true);
    } finally {
      if (prior === undefined) delete process.env.SCENIK_PADDLE_PRODUCT_IDS;
      else process.env.SCENIK_PADDLE_PRODUCT_IDS = prior;
    }
  });

  test("limiter rejection and database failure start no provider or persistence work", async () => {
    for (const message of [
      "EXPENSIVE_OPERATION_RATE_LIMITED",
      "EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE",
    ]) {
      let work = 0;
      const fixture = dependencies({
        rateLimit: async () => {
          throw new Error(message);
        },
        getVerifiedEmail: async () => {
          work += 1;
          return null;
        },
        findCustomers: async () => {
          work += 1;
          return {};
        },
        upsert: async () => void (work += 1),
      });
      await expect(
        executePaddleRestore({
          verifiedUserId: USER,
          environment: "live",
          dependencies: fixture.value,
        }),
      ).rejects.toThrow(message);
      expect(work).toBe(0);
    }
  });

  test("bounds hostile customer and subscription collections to four gateway calls", async () => {
    let customerCalls = 0;
    let subscriptionCalls = 0;
    const fixture = dependencies({
      findCustomers: async (_email, _environment, limit) => {
        customerCalls += 1;
        expect(limit).toBe(MAX_PADDLE_RESTORE_CUSTOMERS);
        return { data: Array.from({ length: 100 }, (_, index) => ({ id: `ctm_${index}` })) };
      },
      findSubscriptions: async (_customer, _environment, limit) => {
        subscriptionCalls += 1;
        expect(limit).toBe(MAX_PADDLE_RESTORE_SUBSCRIPTIONS_PER_CUSTOMER);
        return { data: Array.from({ length: 100 }, () => ({ id: "malformed" })) };
      },
    });
    await executePaddleRestore({
      verifiedUserId: USER,
      environment: "live",
      dependencies: fixture.value,
    });
    expect(customerCalls).toBe(1);
    expect(subscriptionCalls).toBe(3);
  });

  test("malformed products do not persist; wrong products remain unauthorized", async () => {
    for (const productId of ["friendly", "pro_wrong"] as const) {
      const fixture = dependencies({
        findSubscriptions: async () => ({
          data: [
            {
              ...subscription,
              items: [{ ...subscription.items[0], product: { id: productId } }],
            },
          ],
        }),
      });
      const result = await executePaddleRestore({
        verifiedUserId: USER,
        environment: "live",
        dependencies: fixture.value,
      });
      if (productId === "friendly") {
        expect(result).toEqual({ restored: false, reason: "missing_product_info" });
        expect(fixture.rows).toHaveLength(0);
      } else {
        expect(fixture.rows).toHaveLength(1);
        expect(
          subscriptionAuthorizesPremium({
            record: fixture.rows[0],
            verifiedUserId: USER,
            production: true,
          }),
        ).toBe(false);
      }
    }
  });

  test("rejects missing, malformed, different-user and recycled-email ownership", async () => {
    for (const customData of [
      undefined,
      { userId: USER, ownershipProof: "malformed" },
      otherBinding,
    ]) {
      const fixture = dependencies({
        findSubscriptions: async () => ({ data: [{ ...subscription, customData }] }),
      });
      expect(
        await executePaddleRestore({
          verifiedUserId: USER,
          environment: "live",
          dependencies: fixture.value,
        }),
      ).toEqual({ restored: false, reason: "no_subscription" });
      expect(fixture.rows).toHaveLength(0);
    }
  });

  test("shared email selects only the current user's bound subscription", async () => {
    const own = { ...subscription, id: "sub_own", customerId: "ctm_own", status: "past_due" };
    const other = {
      ...subscription,
      id: "sub_other",
      customerId: "ctm_other",
      status: "active",
      customData: otherBinding,
    };
    const fixture = dependencies({
      findCustomers: async () => ({ data: [{ id: "ctm_own" }, { id: "ctm_other" }] }),
      findSubscriptions: async (customerId) => ({
        data: [customerId === "ctm_own" ? own : other],
      }),
    });
    const result = await executePaddleRestore({
      verifiedUserId: USER,
      environment: "live",
      dependencies: fixture.value,
    });
    expect(result.restored).toBe(true);
    expect(fixture.rows).toHaveLength(1);
    expect(fixture.rows[0]).toMatchObject({
      user_id: USER,
      paddle_subscription_id: "sub_own",
    });
  });

  test("Production-used boundary validates before limiter and derives trusted live", async () => {
    const fixture = dependencies();
    await expect(
      executeRestorePurchasesBoundary({
        data: { environment: "sandbox", userId: OTHER_USER },
        verifiedUserId: USER,
        trustedEnvironment: () => "live",
        dependencies: fixture.value,
      }),
    ).rejects.toThrow();
    expect(fixture.events).toEqual([]);
    expect(
      await executeRestorePurchasesBoundary({
        data: {},
        verifiedUserId: USER,
        trustedEnvironment: () => "live",
        dependencies: fixture.value,
      }),
    ).toEqual({ restored: true });
    expect(fixture.events[0]).toBe("limit");
    expect(fixture.events).toContain("customers:live:3");
    expect(fixture.rows[0].user_id).toBe(USER);
  });

  test("server boundary rejects all client environment/provider fields", () => {
    const boundary = readFileSync(new URL("./payments.functions.ts", import.meta.url), "utf8");
    const restore = boundary.slice(boundary.indexOf("export const restorePurchases"));
    expect(restore).toContain("validateRestorePurchasesInput");
    expect(restore).toContain("trustedEnvironment: trustedPaddleEnvironment");
    expect(restore).not.toContain("data.environment");
    const settings = readFileSync(
      new URL("../routes/_authenticated/settings.tsx", import.meta.url),
      "utf8",
    );
    expect(settings).toContain("restoreFn({ data: {} })");
  });
});
