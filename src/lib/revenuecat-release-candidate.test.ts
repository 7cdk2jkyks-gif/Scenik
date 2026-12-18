import { test, expect, mock } from "bun:test";
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const payload = {
  event: {
    id: "renewal",
    type: "RENEWAL",
    event_timestamp_ms: 2000,
    app_user_id: owner,
    original_transaction_id: "transaction",
    product_id: "com.GoScenik.premium.monthly",
    entitlement_ids: ["premium"],
    store: "APP_STORE",
    environment: "PRODUCTION",
  },
};
let lookupError: { status: number } | null = null,
  anonymous = false,
  clockFailure = false;
let writes: Array<{ name: string; args: Record<string, unknown> }> = [];
mock.module("@tanstack/react-router", () => ({ createFileRoute: () => (value: unknown) => value }));
mock.module("@/lib/owner-testing.server", () => ({ parseOwnerTestingEvent: () => false }));
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { is_anonymous: anonymous } },
          error: lookupError,
        }),
      },
    },
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        limit: async () => ({
          data: [
            {
              store_transaction_id: "transaction",
              user_id: owner,
              product_id: payload.event.product_id,
            },
          ],
          error: null,
        }),
        single: async () => ({
          data: { revision: 0 },
          error: clockFailure ? new Error("clock") : null,
        }),
        maybeSingle: async () => ({
          data: table === "subscriptions" ? { user_id: owner } : null,
          error: null,
        }),
      };
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      writes.push({ name, args });
      return { data: name !== "receive_revenuecat_transfer", error: null };
    },
  },
}));
const { Route } = await import("../routes/api/public/payments/revenuecat");
const post = (
  Route as unknown as {
    server: { handlers: { POST: (x: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;
const request = (body: unknown, auth = true) =>
  post({
    request: new Request("https://fixture.invalid", {
      method: "POST",
      headers: { authorization: auth ? "Bearer fixture-only" : "wrong" },
      body: JSON.stringify(body),
    }),
  });
test("actual handler wires current ownership, retries, transfer persistence and atomic apply", async () => {
  const saved = { ...process.env };
  const originalFetch = globalThis.fetch;
  process.env.REVENUECAT_WEBHOOK_AUTH = "fixture-only";
  process.env.REVENUECAT_V2_SECRET_KEY = "fixture";
  process.env.REVENUECAT_PROJECT_ID = "projfixture";
  globalThis.fetch = async () =>
    Response.json({
      object: "list",
      items: [
        {
          object: "subscription",
          customer_id: other,
          environment: "production",
          store: "app_store",
          ownership: "purchased",
          product_id: "prod",
          gives_access: true,
          status: "active",
          current_period_ends_at: Date.now() + 60000,
          entitlements: {
            items: [
              {
                lookup_key: "premium",
                project_id: "projfixture",
                products: { items: [{ id: "prod", store_identifier: payload.event.product_id }] },
              },
            ],
          },
        },
      ],
    });
  try {
    expect((await request(payload, false)).status).toBe(401);
    expect(writes.length).toBe(0);
    lookupError = { status: 500 };
    expect((await request(payload)).status).toBe(503);
    expect(writes.length).toBe(0);
    lookupError = null;
    expect((await request(payload)).status).toBe(200);
    expect(writes[0].name).toBe("apply_revenuecat_verified_event");
    expect(writes[0].args.p_event).toMatchObject({ userId: other, status: "active" });
    anonymous = true;
    expect((await request(payload)).status).toBe(200);
    expect(writes[1].args.p_event).toMatchObject({ userId: owner, status: "expired" });
    anonymous = false;
    const transfer = {
      event: {
        id: "transfer",
        type: "TRANSFER",
        event_timestamp_ms: Date.now(),
        transferred_from: [owner],
        transferred_to: [other],
      },
    };
    writes = [];
    expect((await request(transfer)).status).toBe(200);
    expect(writes.map((x) => x.name)).toEqual([
      "receive_revenuecat_transfer",
      "apply_revenuecat_transfer",
    ]);
    expect(writes[1].args.p_evidence).toMatchObject([{ owner: other, status: "active" }]);
    clockFailure = true;
    expect((await request(payload)).status).toBe(503);
    clockFailure = false;
    writes = [];
    expect((await request({ event: { ...transfer.event, environment: "SANDBOX" } })).status).toBe(
      200,
    );
    expect(writes.length).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of [
      "REVENUECAT_WEBHOOK_AUTH",
      "REVENUECAT_V2_SECRET_KEY",
      "REVENUECAT_PROJECT_ID",
    ]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
