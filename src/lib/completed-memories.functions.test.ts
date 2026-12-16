import { test, expect, mock } from "bun:test";
const chain = { middleware: () => chain, handler: (fn: unknown) => fn };
mock.module("@tanstack/react-start", () => ({ createServerFn: () => chain }));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: "verified" }));
const { listCompletedMemoryJourneys } = await import("./completed-memories.functions");
test("completed history reads only verified owner and completed rows, with no invented metrics", async () => {
  const calls: unknown[] = [];
  const q = {
    select: (s: string) => {
      calls.push(s);
      return q;
    },
    eq: (...a: unknown[]) => {
      calls.push(a);
      return q;
    },
    not: (...a: unknown[]) => {
      calls.push(a);
      return q;
    },
    order: () => q,
    limit: async () => ({
      data: [{ id: "journey", completed_at: "2026-10-30", mood: "peaceful", theme: "coastal" }],
      error: null,
    }),
  };
  const context = {
    userId: "owner",
    claims: { is_anonymous: false },
    supabase: {
      from: (name: string) => {
        expect(name).toBe("journey_history");
        return q;
      },
    },
  };
  const run = listCompletedMemoryJourneys as unknown as (i: {
    context: typeof context;
  }) => Promise<{ ownerId: string; journeys: unknown[] }>;
  const result = await run({ context });
  expect(result.ownerId).toBe("owner");
  expect(calls).toEqual([
    "id,completed_at,mood,theme,completed_scenic_score,measured_navigation_seconds",
    ["user_id", "owner"],
    ["completed_at", "is", null],
  ]);
  await expect(run({ context: { ...context, claims: { is_anonymous: true } } })).rejects.toThrow(
    "MEMORIES_ACCOUNT_REQUIRED",
  );
  expect(calls).toHaveLength(3);
});
