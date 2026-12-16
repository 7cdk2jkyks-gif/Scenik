import { canonicalVerifiedUserId } from "./verified-user-id.server";

export type ExpensiveOperation =
  | "route_generation"
  | "reverse_geocode"
  | "speed_limit"
  | "premium_tts"
  | "paddle_restore";

const LIMITS: Record<ExpensiveOperation, { limit: number; windowSeconds: number }> = {
  route_generation: { limit: 6, windowSeconds: 60 },
  reverse_geocode: { limit: 30, windowSeconds: 60 },
  speed_limit: { limit: 120, windowSeconds: 60 },
  premium_tts: { limit: 60, windowSeconds: 60 },
  paddle_restore: { limit: 3, windowSeconds: 10 * 60 },
};

type RateLimitClient = {
  rpc(
    name: "consume_expensive_operation",
    args: {
      p_user_id: string;
      p_operation: string;
      p_limit: number;
      p_window_seconds: number;
    },
  ): PromiseLike<{ data: boolean | null; error: unknown }>;
};

export async function consumeExpensiveOperation(input: {
  client: RateLimitClient;
  verifiedUserId: string;
  operation: ExpensiveOperation;
}): Promise<void> {
  const userId = canonicalVerifiedUserId(input.verifiedUserId);
  if (!userId) throw new Error("EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE");
  const policy = LIMITS[input.operation];
  try {
    const { data, error } = await input.client.rpc("consume_expensive_operation", {
      p_user_id: userId,
      p_operation: input.operation,
      p_limit: policy.limit,
      p_window_seconds: policy.windowSeconds,
    });
    if (error) throw new Error("EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE");
    if (data !== true) throw new Error("EXPENSIVE_OPERATION_RATE_LIMITED");
  } catch (error) {
    if (
      error instanceof Error &&
      ["EXPENSIVE_OPERATION_RATE_LIMITED", "EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE"].includes(
        error.message,
      )
    )
      throw error;
    throw new Error("EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE");
  }
}

export async function enforceExpensiveOperationRateLimit(
  verifiedUserId: string,
  operation: ExpensiveOperation,
): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await consumeExpensiveOperation({
    client: supabaseAdmin as unknown as RateLimitClient,
    verifiedUserId,
    operation,
  });
}
