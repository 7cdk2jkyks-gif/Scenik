import { test, expect, mock, afterAll } from "bun:test";
const owner = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
let available = true;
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
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
mock.module("./introductory-journey.server", () => ({
  introRpc: async () => {
    throw new Error("Unexpected RPC");
  },
  readIntroductoryJourney: async (_: unknown, user: string, journey: string) => {
    expect(user).toBe(owner);
    expect(journey).toBe(id);
    return available ? { journey_history_id: id, title: "Existing journey" } : null;
  },
}));
afterAll(() => mock.restore());
test("resume adds original owner-scoped history timestamp without regeneration", async () => {
  const { resumeIntroductoryJourney } = await import("./introductory-journey.functions");
  const filters: [string, string][] = [];
  let generatedAt: string | null = "2026-10-03T11:48:03Z";
  const query = {
    select: (columns: string) => {
      expect(columns).toBe("generated_at");
      return query;
    },
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: async () => ({ data: generatedAt ? { generated_at: generatedAt } : null }),
  };
  const context = {
    userId: owner,
    supabase: {
      from: (table: string) => {
        expect(table).toBe("journey_history");
        return query;
      },
    },
  };
  const invoke = resumeIntroductoryJourney as unknown as (input: {
    data: { journeyId: string };
    context: typeof context;
  }) => Promise<{ title: string; resumedIntroductory: { generatedAt: string | null } }>;
  const resumed = await invoke({ data: { journeyId: id }, context });
  expect(resumed.title).toBe("Existing journey");
  expect(resumed.resumedIntroductory.generatedAt).toBe(generatedAt);
  expect(filters).toEqual([
    ["id", id],
    ["user_id", owner],
  ]);
  generatedAt = null;
  expect(
    (await invoke({ data: { journeyId: id }, context })).resumedIntroductory.generatedAt,
  ).toBeNull();
  available = false;
  await expect(invoke({ data: { journeyId: id }, context })).rejects.toThrow("JOURNEY_UNAVAILABLE");
});
