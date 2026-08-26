import { describe, expect, test } from "bun:test";
import { consumeExpensiveOperation } from "./expensive-operation-rate-limit.server";

const USER = "11111111-1111-4111-8111-111111111111";

describe("expensive operation rate limiting", () => {
  test("uses isolated authenticated user buckets for every protected operation", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = {
      rpc: async (_name: string, args: Record<string, unknown>) => {
        calls.push(args);
        return { data: true, error: null };
      },
    };
    for (const operation of [
      "route_generation",
      "reverse_geocode",
      "speed_limit",
      "paddle_restore",
    ] as const) {
      await consumeExpensiveOperation({ client, verifiedUserId: USER, operation });
    }
    expect(calls.map((call) => call.p_operation)).toEqual([
      "route_generation",
      "reverse_geocode",
      "speed_limit",
      "paddle_restore",
    ]);
    expect(calls.every((call) => call.p_user_id === USER)).toBe(true);
    expect(calls[3]).toMatchObject({ p_limit: 3, p_window_seconds: 600 });
  });

  test("rejects excess and fails closed when the limiter is unavailable", async () => {
    await expect(
      consumeExpensiveOperation({
        client: { rpc: async () => ({ data: false, error: null }) },
        verifiedUserId: USER,
        operation: "route_generation",
      }),
    ).rejects.toThrow("EXPENSIVE_OPERATION_RATE_LIMITED");
    await expect(
      consumeExpensiveOperation({
        client: { rpc: async () => ({ data: null, error: {} }) },
        verifiedUserId: USER,
        operation: "reverse_geocode",
      }),
    ).rejects.toThrow("EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE");
  });
});
