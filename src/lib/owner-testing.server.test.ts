import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  parseOwnerTestingEvent,
  processOwnerTestingWebhook,
  readOwnerTestingAuthorization,
} from "./owner-testing.server";
import { trustedRevenueCatEvent } from "./revenuecat-webhook.server";
import { subscriptionAuthorizesPremium } from "./subscription-entitlement.server";
const owner = "11111111-1111-4111-8111-111111111111";
const now = Date.parse("2026-10-06T12:00:00Z");
const event = {
  id: "event-grant",
  event_timestamp_ms: now - 1000,
  type: "NON_RENEWING_PURCHASE",
  app_user_id: owner,
  original_transaction_id: "grant-1",
  product_id: "rc_promo_owner_testing_monthly",
  entitlement_ids: ["owner_testing"],
  store: "PROMOTIONAL",
  period_type: "PROMOTIONAL",
  environment: "PRODUCTION",
  purchased_at_ms: now - 2000,
  expiration_at_ms: now + 86400000,
};
test("valid promotional grant is distinct from paid authority", () => {
  expect(parseOwnerTestingEvent({ event }, now)).toMatchObject({
    userId: owner,
    kind: "grant",
    transactionId: "grant-1",
  });
  expect(trustedRevenueCatEvent({ event })).toBeNull();
  expect(
    subscriptionAuthorizesPremium({
      verifiedUserId: owner,
      production: true,
      nowMs: now,
      record: {
        user_id: owner,
        provider: "apple",
        environment: "live",
        status: "active",
        product_id: event.product_id,
        entitlement_id: "owner_testing",
        current_period_end: new Date(event.expiration_at_ms).toISOString(),
      },
    }),
  ).toBe(false);
});
for (const [name, fields] of Object.entries({
  sandbox: { environment: "SANDBOX" },
  appStore: { store: "APP_STORE" },
  paidEntitlement: { entitlement_ids: ["premium"] },
  mixedEntitlements: { entitlement_ids: ["owner_testing", "premium"] },
  missingEntitlement: { entitlement_ids: undefined },
  wrongPeriod: { period_type: "NORMAL" },
  anonymous: { app_user_id: "$RCAnonymousID:foo" },
  aliasOnly: { app_user_id: "anonymous", aliases: [owner] },
  expired: { expiration_at_ms: now },
  lifetime: { expiration_at_ms: null },
  invalidDate: { purchased_at_ms: NaN },
  futureEvent: { event_timestamp_ms: now + 120000 },
  futurePurchase: { purchased_at_ms: now + 5000 },
  missingTransaction: { original_transaction_id: undefined },
  storeProduct: { product_id: "com.GoScenik.premium.monthly" },
  transfer: { type: "TRANSFER" },
  renewal: { type: "RENEWAL" },
})) {
  test(`rejects ${name}`, () =>
    expect(parseOwnerTestingEvent({ event: { ...event, ...fields } }, now)).toBeNull());
}
for (const [type, kind] of [
  ["CANCELLATION", "revoke"],
  ["EXPIRATION", "expire"],
])
  test(`${type} remains processable after expiry`, () => {
    expect(
      parseOwnerTestingEvent(
        { event: { ...event, type, purchased_at_ms: now - 4000, expiration_at_ms: now - 2000 } },
        now,
      )?.kind,
    ).toBe(kind as "expire" | "revoke");
  });
for (const authorization of [null, "Bearer wrong", "secret", "Bearer  secret"])
  test(`unauthenticated webhook ${authorization} cannot persist`, async () => {
    let touched = false;
    expect(
      await processOwnerTestingWebhook({
        authorization,
        expected: "secret",
        payload: { event },
        now,
        permanentUserExists: async () => {
          touched = true;
          return true;
        },
        apply: async () => {
          touched = true;
          return true;
        },
      }),
    ).toBeNull();
    expect(touched).toBe(false);
  });
test("missing configuration and nonexistent/anonymous owner cannot persist", async () => {
  let applied = false;
  const input = {
    authorization: "Bearer secret",
    expected: "secret",
    payload: { event },
    now,
    permanentUserExists: async () => false,
    apply: async () => {
      applied = true;
      return true;
    },
  };
  expect(await processOwnerTestingWebhook({ ...input, expected: undefined })).toBeNull();
  expect(await processOwnerTestingWebhook(input)).toEqual({ received: true, applied: false });
  expect(applied).toBe(false);
});
test("authenticated event binds only canonical app_user_id and propagates persistence failure", async () => {
  let bound = "";
  const input = {
    authorization: "Bearer secret",
    expected: "secret",
    payload: { event: { ...event, aliases: ["22222222-2222-4222-8222-222222222222"] } },
    now,
    permanentUserExists: async (id: string) => {
      bound = id;
      return true;
    },
    apply: async () => true,
  };
  expect(await processOwnerTestingWebhook(input)).toEqual({ received: true, applied: true });
  expect(bound).toBe(owner);
  await expect(
    processOwnerTestingWebhook({
      ...input,
      apply: async () => {
        throw Error("database unavailable");
      },
    }),
  ).rejects.toThrow("database unavailable");
});
test("authorization rejects malformed identity, errors and truthy nonboolean client-like data", async () => {
  let queried = false;
  expect(
    await readOwnerTestingAuthorization("not-an-owner", async () => {
      queried = true;
      return { data: true, error: null };
    }),
  ).toBe(false);
  expect(queried).toBe(false);
  for (const data of [null, "true", 1, { authorized: true }])
    expect(await readOwnerTestingAuthorization(owner, async () => ({ data, error: null }))).toBe(
      false,
    );
  expect(
    await readOwnerTestingAuthorization(owner, async () => ({ data: true, error: Error() })),
  ).toBe(false);
  expect(
    await readOwnerTestingAuthorization(owner, async () => {
      throw Error();
    }),
  ).toBe(false);
  expect(
    await readOwnerTestingAuthorization(owner, async (id) => ({ data: id === owner, error: null })),
  ).toBe(true);
});
test("migration isolates grants with RLS, service-only authority and terminal replay protections", () => {
  const sql = readFileSync(
    new URL(
      "../../supabase/migrations/20261006000200_owner_testing_entitlement.sql",
      import.meta.url,
    ),
    "utf8",
  );
  expect(sql.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(3);
  expect(sql).toContain("FROM PUBLIC,anon,authenticated");
  expect(sql).toContain("pg_advisory_xact_lock");
  expect(sql).toContain("event_id text PRIMARY KEY");
  expect(sql).toContain("ON DELETE CASCADE");
  expect(sql).toContain("g.expires_at > now()");
  expect(sql).toContain("g.purchased_at > r.revoked_before");
  expect(sql).toContain("NOT coalesce(u.is_anonymous,false)");
  expect(sql).not.toMatch(/(?:INSERT INTO|UPDATE|ALTER TABLE) public\.subscriptions/);
});
