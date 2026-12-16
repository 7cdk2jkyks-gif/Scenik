import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  processTrustedRevenueCatEvent,
  shouldApplyRevenueCatEvent,
  trustedRevenueCatEvent,
  type RevenueCatOrderingState,
  type TrustedRevenueCatEvent,
} from "./revenuecat-webhook.server";

const USER = "11111111-1111-4111-8111-111111111111";
const valid = {
  api_version: "1.0",
  event: {
    id: "evt_1",
    event_timestamp_ms: 2_000,
    type: "RENEWAL",
    app_user_id: USER,
    product_id: "com.GoScenik.premium.monthly",
    entitlement_ids: ["premium"],
    store: "APP_STORE",
    environment: "PRODUCTION",
    purchased_at_ms: 1_000,
    expiration_at_ms: 3_000,
    original_transaction_id: "tx_1",
  },
};

describe("RevenueCat trusted webhook boundary", () => {
  test("accepts a complete approved Production event", () => {
    expect(trustedRevenueCatEvent(valid)).toMatchObject({
      eventId: "evt_1",
      userId: USER,
      status: "active",
      entitlementId: "premium",
    });
  });

  const rejectedCases: Array<[string, Partial<(typeof valid)["event"]>]> = [
    ["unknown event", { type: "TRANSFER" }],
    ["missing event identity", { id: undefined }],
    ["missing event time", { event_timestamp_ms: undefined }],
    ["missing entitlement", { entitlement_ids: undefined }],
    ["wrong product", { product_id: "unapproved" }],
    ["wrong store", { store: "PLAY_STORE" }],
    ["sandbox", { environment: "SANDBOX" }],
    ["unbound identity", { app_user_id: "anonymous-id" }],
  ];
  test.each(rejectedCases)(
    "rejects %s",
    (_label: string, replacement: Partial<(typeof valid)["event"]>) => {
      expect(
        trustedRevenueCatEvent({
          ...valid,
          event: { ...valid.event, ...replacement },
        }),
      ).toBeNull();
    },
  );

  test("maps cancellation and expiration explicitly without active fallback", () => {
    expect(
      trustedRevenueCatEvent({
        ...valid,
        event: { ...valid.event, type: "CANCELLATION" },
      })?.status,
    ).toBe("canceled");
    expect(
      trustedRevenueCatEvent({
        ...valid,
        event: { ...valid.event, type: "EXPIRATION" },
      })?.status,
    ).toBe("expired");
  });

  test("retains authoritative RevenueCat period classification", () => {
    expect(
      trustedRevenueCatEvent({
        ...valid,
        event: { ...valid.event, period_type: "TRIAL" },
      }),
    ).toMatchObject({ status: "trialing", periodType: "trial" });
    expect(
      trustedRevenueCatEvent({
        ...valid,
        event: { ...valid.event, period_type: "NORMAL" },
      }),
    ).toMatchObject({ status: "active", periodType: "normal" });
    expect(trustedRevenueCatEvent(valid)).toMatchObject({
      periodType: "unknown",
    });
  });

  test("Sprint C migration persists period type without weakening ordering", async () => {
    const sql = await readFile(
      "supabase/migrations/20260906000100_sprint_c_subscription_preferences.sql",
      "utf8",
    );
    expect(sql).toContain("period_type text NOT NULL DEFAULT 'unknown'");
    expect(sql).toContain("period_type=EXCLUDED.period_type");
    expect(sql).toContain("TO service_role");
  });

  test("the migration makes duplicate and stale delivery atomic and service-role-only", async () => {
    const sql = await readFile(
      "supabase/migrations/20260825000100_atomic_cost_controls.sql",
      "utf8",
    );
    expect(sql).toContain("subscriptions_revenuecat_event_id_uniq");
    expect(sql).toContain("subscriptions.revenuecat_event_at < EXCLUDED.revenuecat_event_at");
    expect(sql).toContain("EXCEPTION WHEN unique_violation");
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.apply_revenuecat_subscription_event");
    expect(sql).toContain("TO service_role");
    expect(sql).toContain("WHEN 'expired' THEN 3");
    expect(sql).toContain("WHEN 'canceled' THEN 2");
    expect(sql).toContain("WHEN 'past_due' THEN 1");
  });

  function state(
    eventId: string,
    eventAtMs: number,
    status: RevenueCatOrderingState["status"],
  ): RevenueCatOrderingState {
    return { eventId, eventAtMs, status };
  }

  function reduce(events: RevenueCatOrderingState[]): RevenueCatOrderingState | null {
    return events.reduce<RevenueCatOrderingState | null>(
      (current, event) => (shouldApplyRevenueCatEvent(current, event) ? event : current),
      null,
    );
  }

  test("executes duplicate, newer and stale ordering decisions", () => {
    const renewal = state("evt_renewal", 2_000, "active");
    expect(shouldApplyRevenueCatEvent(renewal, renewal)).toBe(false);
    expect(shouldApplyRevenueCatEvent(state("evt_old", 1_000, "expired"), renewal)).toBe(true);
    expect(shouldApplyRevenueCatEvent(renewal, state("evt_cancel", 1_000, "canceled"))).toBe(false);
    expect(shouldApplyRevenueCatEvent(renewal, state("evt_expire", 1_000, "expired"))).toBe(false);
  });

  test.each([
    [state("renew", 2_000, "active"), state("expire", 2_000, "expired"), "expired"],
    [state("renew", 2_000, "active"), state("cancel", 2_000, "canceled"), "canceled"],
    [state("a", 2_000, "active"), state("b", 2_000, "active"), "active"],
  ])("equal-time pairs converge independently of arrival order", (first, second, expected) => {
    const forward = reduce([first, second]);
    const reverse = reduce([second, first]);
    expect(forward).toEqual(reverse);
    expect(forward?.status).toBe(expected);
  });

  test("fails closed for malformed ordering identity and timestamp", () => {
    expect(shouldApplyRevenueCatEvent(null, state("", 2_000, "active"))).toBe(false);
    expect(shouldApplyRevenueCatEvent(null, state("evt", Number.NaN, "active"))).toBe(false);
    expect(shouldApplyRevenueCatEvent(null, state("evt", 0, "active"))).toBe(false);
  });

  test("matches SQL by treating an unknown stored status as least restrictive", () => {
    expect(
      shouldApplyRevenueCatEvent(
        state("event-a", 1_000, "unknown"),
        state("event-b", 1_000, "expired"),
      ),
    ).toBe(true);
  });

  test("Production orchestration rejects a nonexistent user and makes retries idempotent", async () => {
    const event = trustedRevenueCatEvent(valid) as TrustedRevenueCatEvent;
    let applied = 0;
    expect(
      await processTrustedRevenueCatEvent(event, {
        userExists: async () => false,
        readCurrent: async () => null,
        apply: async () => {
          applied += 1;
          return true;
        },
      }),
    ).toBe(false);
    expect(applied).toBe(0);

    let current: RevenueCatOrderingState | null = null;
    const dependencies = {
      userExists: async () => true,
      readCurrent: async () => current,
      apply: async (accepted: TrustedRevenueCatEvent) => {
        applied += 1;
        current = accepted;
        return true;
      },
    };
    expect(await processTrustedRevenueCatEvent(event, dependencies)).toBe(true);
    expect(await processTrustedRevenueCatEvent(event, dependencies)).toBe(false);
    expect(applied).toBe(1);
  });

  test("unapproved provider state never reaches trusted ordering", async () => {
    let orderingCalls = 0;
    for (const replacement of [
      { product_id: "unapproved" },
      { entitlement_ids: ["unapproved"] },
      { store: "PLAY_STORE" },
    ]) {
      const event = trustedRevenueCatEvent({
        ...valid,
        event: { ...valid.event, ...replacement },
      });
      if (event) {
        orderingCalls += 1;
        await processTrustedRevenueCatEvent(event, {
          userExists: async () => true,
          readCurrent: async () => null,
          apply: async () => true,
        });
      }
    }
    expect(orderingCalls).toBe(0);
  });
});
