import { test, mock } from "bun:test";
import assert from "node:assert/strict";
let handler: (input: { context: { userId: string; supabase: unknown } }) => Promise<unknown>;
const chain = {
  middleware: () => chain,
  handler: (fn: typeof handler) => {
    handler = fn;
    return fn;
  },
};
mock.module("@tanstack/react-start", () => ({ createServerFn: () => chain }));
mock.module("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: "verified-auth",
}));
await import("./journey-share.functions");
const record = {
  user_id: "owner",
  provider: "apple",
  environment: "live",
  status: "active",
  product_id: "com.GoScenik.premium.monthly",
  entitlement_id: "premium",
  current_period_end: "2099-01-01T00:00:00Z",
};
function context(records: unknown[], error: unknown = null, userId = "owner") {
  const query = {
    select: () => query,
    eq: (field: string, value: string) => {
      assert.equal(field, "user_id");
      assert.equal(value, userId);
      return query;
    },
    order: () => query,
    limit: async () => ({ data: records, error }),
  };
  return {
    userId,
    supabase: {
      from: (table: string) => {
        assert.equal(table, "subscriptions");
        return query;
      },
    },
  };
}
test("verified current subscriber and trial can open export", async () => {
  for (const status of ["active", "trialing"])
    assert.deepEqual(await handler({ context: context([{ ...record, status }]) }), {
      userId: "owner",
    });
});
test("absent, foreign, expired, revoked and lookup-failed access deny export", async () => {
  for (const records of [
    [],
    [{ ...record, user_id: "another" }],
    [{ ...record, current_period_end: "2020-01-01T00:00:00Z" }],
    [{ ...record, status: "revoked" }],
  ]) {
    await assert.rejects(handler({ context: context(records) }), /SCENIK_SUBSCRIPTION_REQUIRED/);
  }
  await assert.rejects(
    handler({ context: context([record], Error("offline")) }),
    /SHARING_ACCESS_UNAVAILABLE/,
  );
  // Owner-testing and CustomerInfo are not inputs to this boundary.
  await assert.rejects(
    handler({
      context: { ...context([]), ownerTesting: true, isPremium: true } as ReturnType<
        typeof context
      >,
    }),
    /SCENIK_SUBSCRIPTION_REQUIRED/,
  );
});
