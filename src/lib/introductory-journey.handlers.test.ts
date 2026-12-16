import { beforeEach, expect, mock, test } from "bun:test";
import { randomUUID } from "node:crypto";
const owner = randomUUID();
let premium = false;
let ownerTesting = false;
let consumed: { request: unknown; hash: unknown; journey: unknown } | null = null;
let reservation: Record<string, unknown> | null = null;
let failGeneration = false;
let providers = 0;
const calls: string[] = [];
const result = {
  mood: "Curious",
  theme: "Forest",
  measuredExtraTimeSeconds: 60,
  directions: { distanceMeters: 1000, durationSeconds: 600 },
  journeyTimeline: [],
  surprise: { destinationPlaceId: "place" },
  providerCounts: { routes: 2 },
};
mock.module("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (handler: unknown) => handler,
    };
    return chain;
  },
}));
mock.module("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://local.test/"),
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
mock.module("./devicecheck.server", () => ({
  createIntroductoryDeviceCheck: () => ({
    check: async () => ({
      verdict: "eligible",
      classification: "unused",
      envelope: "encrypted-test-token",
    }),
    reconcile: async () => {},
  }),
}));
mock.module("./internal-testers.server", () => ({ isInternalTestUser: () => false }));
mock.module("./google-maps.server", () => ({}));
mock.module("./route-generation-orchestration.server", () => ({
  executeProductionRouteGeneration: async (input: {
    readPremium(): Promise<boolean>;
    generateRoute(input: { isPremium: boolean }): Promise<unknown>;
  }) => {
    expect(await input.readPremium()).toBe(true);
    calls.push("existing-metering-boundary");
    return input.generateRoute({ isPremium: true });
  },
}));
mock.module("./scenic-journey-engine.server", () => ({
  generateScenicJourney: async (_data: unknown, _owner: string, fullQuality: boolean) => {
    expect(fullQuality).toBe(true);
    providers++;
    calls.push("provider");
    if (failGeneration) throw new Error("NO_QUALIFYING_ROUTE");
    return result;
  },
}));
mock.module("./surprise.server", () => ({
  generateSurprise: async () => {
    providers++;
    calls.push("provider");
    if (failGeneration) throw new Error("NO_QUALIFYING_ROUTE");
    return result;
  },
}));
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      insert: async () => {
        calls.push("subscriber-surprise-identity");
        return { error: null };
      },
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "owner_testing_authorized")
        return { data: args.p_user_id === owner && ownerTesting, error: null };
      calls.push(name);
      if (name === "reserve_introductory_journey") {
        if (consumed)
          return {
            data: {
              kind:
                consumed.request === args.p_request_id && consumed.hash === args.p_hash
                  ? "replay"
                  : "unavailable",
              journey: consumed.journey,
            },
            error: null,
          };
        if (reservation) return { data: { kind: "busy" }, error: null };
        reservation = args;
        return { data: { kind: "reserved" }, error: null };
      }
      if (name === "complete_introductory_journey_with_device") {
        expect(args.p_user_id).toBe(owner);
        consumed = {
          request: reservation?.p_request_id,
          hash: reservation?.p_hash,
          journey: args.p_journey,
        };
        reservation = null;
      }
      if (name === "release_introductory_journey") reservation = null;
      return { data: null, error: null };
    },
  },
}));
const { planScenicRoute } = await import("./routes.functions");
const { planSurpriseJourney } = await import("./surprise.functions");
const context = {
  userId: owner,
  supabase: {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({
          data:
            table === "subscriptions" && premium
              ? [
                  {
                    user_id: owner,
                    provider: "apple",
                    environment: "live",
                    status: "active",
                    product_id: "com.GoScenik.premium.monthly",
                    entitlement_id: "premium",
                    current_period_end: "2030-01-01T00:00:00Z",
                    period_type: "normal",
                  },
                ]
              : [],
          error: null,
        }),
      };
      return chain;
    },
  },
};
const request = (mode: "planner" | "surprise", id = randomUUID()) => ({
  journey_id: id,
  request_id: id,
  start_address: "Oxford",
  end_address: "Bath",
  mood: "Curious",
  theme: "Forest",
  extra_minutes: 20,
  stops: [],
  requested_drive_minutes: 45,
  mode,
});
const invoke = (mode: "planner" | "surprise", data = request(mode)) =>
  (mode === "planner" ? planScenicRoute : planSurpriseJourney) as unknown as (input: {
    data: typeof data;
    context: typeof context;
  }) => Promise<Record<string, unknown>>;
const run = (mode: "planner" | "surprise", data = request(mode)) =>
  invoke(mode, data)({ data, context });
beforeEach(() => {
  premium = false;
  ownerTesting = false;
  consumed = null;
  reservation = null;
  failGeneration = false;
  providers = 0;
  calls.length = 0;
});
for (const mode of ["planner", "surprise"] as const) {
  test(`${mode} actual handler reserves before metering/provider and records once after success`, async () => {
    const data = request(mode);
    const generated = await run(mode, data);
    expect(generated.journey_history_id).toBe(data.request_id);
    expect(calls).toEqual([
      "reserve_introductory_journey",
      "existing-metering-boundary",
      "provider",
      "complete_introductory_journey_with_device",
    ]);
    expect(await run(mode, data)).toEqual(generated);
    expect(providers).toBe(1);
    await expect(run(mode === "planner" ? "surprise" : "planner")).rejects.toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
    expect(providers).toBe(1);
  });
  test(`${mode} failure releases, later success still gets the allowance`, async () => {
    failGeneration = true;
    await expect(run(mode)).rejects.toThrow("NO_QUALIFYING_ROUTE");
    expect(consumed).toBeNull();
    expect(reservation).toBeNull();
    failGeneration = false;
    await run(mode);
    expect(consumed).not.toBeNull();
  });
  test(`${mode} subscriber retains existing history path and bypasses allowance`, async () => {
    premium = true;
    await run(mode);
    expect(calls).not.toContain("reserve_introductory_journey");
    expect(calls).toContain("record_generated_journey");
    expect(consumed).toBeNull();
    expect(providers).toBe(1);
  });
}

for (const mode of ["planner", "surprise"] as const) {
  test(`${mode} owner test grant permits repeat generation without consuming intro or changing paid status`, async () => {
    ownerTesting = true;
    await run(mode);
    await run(mode);
    expect(premium).toBe(false);
    expect(providers).toBe(2);
    expect(calls).not.toContain("reserve_introductory_journey");
    expect(calls.filter((c) => c === "existing-metering-boundary")).toHaveLength(2);
    expect(calls.filter((c) => c === "record_generated_journey")).toHaveLength(2);
    // After revocation an already-consumed account cannot use this capability.
    ownerTesting = false;
    consumed = { request: "earlier", hash: "earlier", journey: result };
    await expect(run(mode)).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
    expect(providers).toBe(2);
  });
}
