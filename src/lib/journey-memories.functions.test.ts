import { test, expect, mock } from "bun:test";
const chain = {
  middleware: () => chain,
  inputValidator: () => chain,
  handler: (fn: unknown) => fn,
};
mock.module("@tanstack/react-start", () => ({ createServerFn: () => chain }));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "verified" }));
mock.module("./abuse-control.server", () => ({ enforceRequestAbuseLimits: async () => {} }));
const mod = await import("./journey-memories.functions");
const owner = "00000000-0000-4000-8000-000000000001";
function fixture(paid: boolean, anonymous = false) {
  const writes: unknown[] = [];
  let reads = 0;
  const query = {
    select: () => query,
    eq: (field: string, id: string) => {
      expect(field).toBe("user_id");
      expect(id).toBe(owner);
      return query;
    },
    order: () => query,
    limit: async () => {
      reads++;
      return {
        data: paid
          ? [
              {
                user_id: owner,
                provider: "apple",
                environment: "live",
                status: "active",
                product_id: "com.GoScenik.premium.monthly",
                entitlement_id: "premium",
                current_period_end: "2099-01-01T00:00:00Z",
              },
            ]
          : [],
        error: null,
      };
    },
    upsert: async (row: unknown) => {
      writes.push(row);
      return { error: null };
    },
  };
  return {
    context: {
      userId: owner,
      claims: { is_anonymous: anonymous },
      supabase: { from: () => query },
    },
    writes,
    reads: () => reads,
  };
}
const set = mod.setMemoriesPreference as unknown as (input: {
  context: ReturnType<typeof fixture>["context"];
  data: { enabled: boolean; version: 1 };
}) => Promise<unknown>;
test("enable rereads server entitlement and writes only verified owner/version", async () => {
  const f = fixture(true);
  await set({ context: f.context, data: { enabled: true, version: 1 } });
  expect(f.reads()).toBe(1);
  expect(f.writes).toHaveLength(1);
  expect(f.writes[0]).toMatchObject({ user_id: owner, version: 1, enabled: true });
});
test("non-subscriber and anonymous enable cannot persist preference", async () => {
  for (const f of [fixture(false), fixture(true, true)]) {
    await expect(
      set({ context: f.context, data: { enabled: true, version: 1 } }),
    ).rejects.toThrow();
    expect(f.writes).toHaveLength(0);
  }
});
test("withdrawal does not depend on paid entitlement", async () => {
  const f = fixture(false);
  await set({ context: f.context, data: { enabled: false, version: 1 } });
  expect(f.reads()).toBe(0);
  expect(f.writes[0]).toMatchObject({ user_id: owner, version: 1, enabled: false });
});
