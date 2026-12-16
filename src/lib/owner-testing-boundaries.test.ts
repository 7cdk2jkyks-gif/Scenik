import { beforeEach, expect, mock, test } from "bun:test";
const owner = "11111111-1111-4111-8111-111111111111";
let authorized = false,
  permanent = true,
  dbFailure = false;
const writes: Array<{ name: string; args: Record<string, unknown> }> = [];
let providerCalls = 0,
  rateReservations = 0;
let stopBeforeProviders = false;
mock.module("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://fixture.test/plan"),
}));
mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));
mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  },
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        getUserById: async (userId: string) => ({
          data: { user: { id: userId, is_anonymous: !permanent } },
          error: null,
        }),
      },
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "owner_testing_authorized")
        return { data: args.p_user_id === owner && authorized, error: dbFailure ? Error() : null };
      if (name === "read_introductory_journey") return { data: null, error: null };
      writes.push({ name, args });
      if (dbFailure) return { data: null, error: Error("unavailable") };
      return { data: true, error: null };
    },
  },
}));
mock.module("./route-generation-orchestration.server", () => ({
  executeProductionRouteGeneration: async (input: {
    readPremium(): Promise<boolean>;
    generateRoute(): Promise<unknown>;
  }) => {
    if (!(await input.readPremium())) throw Error("SCENIK_SUBSCRIPTION_REQUIRED");
    rateReservations++;
    if (stopBeforeProviders) throw Error("TEST_GENERATION_ACCESS_ALLOWED");
    return input.generateRoute();
  },
}));
mock.module("./google-maps.server", () => ({
  computeDirections: async () => {
    providerCalls++;
    return { route: "mock" };
  },
}));
const { Route } = await import("../routes/api/public/payments/revenuecat");
const post = (
  Route as unknown as {
    server: { handlers: { POST(input: { request: Request }): Promise<Response> } };
  }
).server.handlers.POST;
const { recoverNavigationRoute } = await import("./navigation-reroute.functions");
const context = {
  userId: owner,
  supabase: {
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        limit: async () => ({ data: [], error: null }),
      };
      return q;
    },
  },
};
const reroute = recoverNavigationRoute as unknown as (input: {
  context: typeof context;
  data: { origin: { lat: number; lng: number }; destination: { lat: number; lng: number } };
}) => Promise<unknown>;
const now = Date.now();
const payload = {
  event: {
    id: "grant-event",
    event_timestamp_ms: now - 1000,
    type: "NON_RENEWING_PURCHASE",
    app_user_id: owner,
    original_transaction_id: "grant",
    product_id: "rc_promo_owner_testing_monthly",
    entitlement_ids: ["owner_testing"],
    store: "PROMOTIONAL",
    period_type: "PROMOTIONAL",
    environment: "PRODUCTION",
    purchased_at_ms: now - 2000,
    expiration_at_ms: now + 86400000,
  },
};
const request = (authorization = "Bearer test-only-secret", body: unknown = payload) =>
  new Request("https://fixture.test/api/public/payments/revenuecat", {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  authorized = false;
  permanent = true;
  dbFailure = false;
  writes.length = 0;
  providerCalls = 0;
  rateReservations = 0;
  stopBeforeProviders = false;
  process.env.REVENUECAT_WEBHOOK_AUTH = "test-only-secret";
});
for (const mode of ["plan", "surprise"] as const) {
  test(`${mode} generation checks the matching server owner before introductory limits`, async () => {
    const handler = (mode === "plan"
      ? (await import("./routes.functions")).planScenicRoute
      : (await import("./surprise.functions")).planSurpriseJourney) as unknown as (input: {
      context: typeof context;
      data: Record<string, unknown>;
    }) => Promise<unknown>;
    const data = {
      journey_id: "33333333-3333-4333-8333-333333333333",
      request_id: "33333333-3333-4333-8333-333333333333",
      start_address: "Fixture start",
      end_address: "Fixture destination",
      origin: "Fixture start",
      stops: [],
      mood: "",
      theme: "",
      extra_minutes: 0,
    };
    authorized = true;
    stopBeforeProviders = true;
    await expect(handler({ context, data })).rejects.toThrow("TEST_GENERATION_ACCESS_ALLOWED");
    expect(rateReservations).toBe(1);
    expect(writes).toHaveLength(0);
    expect(providerCalls).toBe(0);

    // A grant for a different account cannot bypass the introductory gate.
    await expect(
      handler({ context: { ...context, userId: "22222222-2222-4222-8222-222222222222" }, data }),
    ).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
    authorized = false;
    await expect(handler({ context, data })).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
    authorized = true;
    dbFailure = true;
    await expect(handler({ context, data })).rejects.toThrow("JOURNEY_ACCESS_UNAVAILABLE");
    expect(rateReservations).toBe(1);
    expect(providerCalls).toBe(0);
  });
}
test("actual webhook rejects missing authentication before any writes", async () => {
  expect((await post({ request: request("Bearer wrong") })).status).toBe(401);
  expect(writes).toHaveLength(0);
});
test("actual webhook writes only separate grant RPC with verified owner", async () => {
  expect((await post({ request: request() })).status).toBe(200);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    name: "apply_owner_testing_event",
    args: { p_user_id: owner, p_kind: "grant" },
  });
});
test("actual webhook rejects sandbox, customer entitlement and anonymous owners", async () => {
  for (const fields of [{ environment: "SANDBOX" }, { entitlement_ids: ["premium"] }])
    await post({ request: request(undefined, { event: { ...payload.event, ...fields } }) });
  permanent = false;
  await post({ request: request() });
  expect(writes).toHaveLength(0);
});
test("actual webhook returns retryable failure when persistence fails", async () => {
  dbFailure = true;
  expect((await post({ request: request() })).status).toBe(503);
});
test("owner testing allows reroute through the existing metering boundary; revocation fails closed", async () => {
  const data = { origin: { lat: 51, lng: -1 }, destination: { lat: 52, lng: -2 } };
  authorized = true;
  await reroute({ context, data });
  expect(providerCalls).toBe(1);
  expect(rateReservations).toBe(1);
  authorized = false;
  await expect(reroute({ context, data })).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
  expect(providerCalls).toBe(1);
});
test("another authenticated account and database failure cannot use the grant", async () => {
  authorized = true;
  const data = { origin: { lat: 51, lng: -1 }, destination: { lat: 52, lng: -2 } };
  await expect(
    reroute({ context: { ...context, userId: "22222222-2222-4222-8222-222222222222" }, data }),
  ).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
  dbFailure = true;
  await expect(reroute({ context, data })).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
  expect(providerCalls).toBe(0);
});

test("subscription response exposes owner testing separately without paid Premium", async () => {
  const { getMySubscription } = await import("./payments.functions");
  const read = getMySubscription as unknown as (input: {
    context: typeof context;
    data: { environment: "live" };
  }) => Promise<{
    isPremium: boolean;
    accessSubscription: unknown;
    ownerTesting: { userId: string; authorized: boolean };
    entitlement: { access: string };
  }>;
  authorized = true;
  const response = await read({ context, data: { environment: "live" } });
  expect(response.ownerTesting).toEqual({ userId: owner, authorized: true });
  expect(response.isPremium).toBe(false);
  expect(response.accessSubscription).toBeNull();
  expect(response.entitlement.access).toBe("non_subscriber");
});

test("navigation's narration gate accepts the same verified owner grant as generation", async () => {
  const { authorizeLiveNarration } = await import("./narration-access.functions");
  const authorize = authorizeLiveNarration as unknown as (input: {
    context: typeof context;
    data: { journeyId: string } | undefined;
  }) => Promise<{ authorized: boolean }>;
  authorized = true;
  expect(await authorize({ context, data: undefined })).toEqual({ authorized: true });
  const journey = { journeyId: "33333333-3333-4333-8333-333333333333" };
  expect(await authorize({ context, data: journey })).toEqual({ authorized: true });
  expect(
    await authorize({
      context: { ...context, userId: "22222222-2222-4222-8222-222222222222" },
      data: journey,
    }),
  ).toEqual({ authorized: false });
  authorized = false;
  expect(await authorize({ context, data: journey })).toEqual({ authorized: false });
  authorized = true;
  dbFailure = true;
  expect(await authorize({ context, data: undefined })).toEqual({ authorized: false });
  expect(providerCalls).toBe(0);
  expect(writes).toHaveLength(0);
});
