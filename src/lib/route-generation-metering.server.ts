import type { Database } from "@/integrations/supabase/types";
import { canonicalVerifiedUserId } from "./verified-user-id.server";

export const FREE_ROUTE_GENERATION_LIMIT = 3;

export type MeteringFailureCode =
  | "ROUTE_GENERATION_METERING_READ_FAILED"
  | "ROUTE_GENERATION_METERING_INSERT_FAILED"
  | "ROUTE_GENERATION_METERING_RESERVATION_FAILED";

type ReservationClient = {
  rpc(
    name: "reserve_route_generation",
    args: {
      p_user_id: string;
      p_limit: number;
      p_exempt: boolean;
    },
  ): PromiseLike<{ data: boolean | null; error: unknown }>;
};

type MeteringClient = {
  from(table: "route_generations"): {
    select(
      columns: "*",
      options: { count: "exact"; head: true },
    ): {
      eq(
        column: "user_id",
        value: string,
      ): {
        gte(
          column: "created_at",
          value: string,
        ): PromiseLike<{
          count: number | null;
          error: { code?: string } | null;
        }>;
      };
    };
    insert(row: Database["public"]["Tables"]["route_generations"]["Insert"]): PromiseLike<{
      error: { code?: string } | null;
    }>;
  };
};

export class RouteGenerationMeteringError extends Error {
  constructor(readonly code: MeteringFailureCode) {
    super(code);
    this.name = "RouteGenerationMeteringError";
  }
}

export function currentCalendarMonthStart(now = new Date()): Date {
  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export function enforceRouteGenerationAllowance(input: {
  usedThisMonth: number;
  isPremium: boolean;
  internalTester: boolean;
}): void {
  if (
    !input.internalTester &&
    !input.isPremium &&
    input.usedThisMonth >= FREE_ROUTE_GENERATION_LIMIT
  ) {
    throw new Error(`FREE_LIMIT_REACHED:${FREE_ROUTE_GENERATION_LIMIT}`);
  }
}

function requireVerifiedUserId(userId: string): string {
  const canonicalUserId = canonicalVerifiedUserId(userId);
  if (!canonicalUserId) {
    throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_READ_FAILED");
  }
  return canonicalUserId;
}

export async function readRouteGenerationUsage(input: {
  client: MeteringClient;
  verifiedUserId: string;
  monthStart?: Date;
}): Promise<number> {
  const userId = requireVerifiedUserId(input.verifiedUserId);
  try {
    const { count, error } = await input.client
      .from("route_generations")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", (input.monthStart ?? currentCalendarMonthStart()).toISOString());
    if (error || count == null || !Number.isSafeInteger(count) || count < 0) {
      throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_READ_FAILED");
    }
    return count;
  } catch (error) {
    if (error instanceof RouteGenerationMeteringError) throw error;
    throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_READ_FAILED");
  }
}

export async function recordRouteGeneration(input: {
  client: MeteringClient;
  verifiedUserId: string;
}): Promise<void> {
  const userId = requireVerifiedUserId(input.verifiedUserId);
  try {
    const { error } = await input.client.from("route_generations").insert({ user_id: userId });
    if (error) {
      throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_INSERT_FAILED");
    }
  } catch (error) {
    if (error instanceof RouteGenerationMeteringError) throw error;
    throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_INSERT_FAILED");
  }
}

// Materialize only the metering result fields instead of structurally comparing
// Supabase's recursive query-builder types with the small testable boundary.
async function serverMeteringClient(): Promise<MeteringClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    from: (table) => ({
      select: (columns, options) => ({
        eq: (column, value) => ({
          gte: async (timeColumn, start) => {
            const { count, error } = await supabaseAdmin
              .from(table)
              .select(columns, options)
              .eq(column, value)
              .gte(timeColumn, start);
            return { count, error };
          },
        }),
      }),
      insert: async (row) => {
        const { error } = await supabaseAdmin.from(table).insert(row);
        return { error };
      },
    }),
  };
}

export async function readServerRouteGenerationUsage(verifiedUserId: string): Promise<number> {
  return readRouteGenerationUsage({ client: await serverMeteringClient(), verifiedUserId });
}

export async function recordServerRouteGeneration(verifiedUserId: string): Promise<void> {
  return recordRouteGeneration({ client: await serverMeteringClient(), verifiedUserId });
}

export async function reserveRouteGeneration(input: {
  client: ReservationClient;
  verifiedUserId: string;
  isPremium: boolean;
  internalTester: boolean;
}): Promise<void> {
  const userId = requireVerifiedUserId(input.verifiedUserId);
  try {
    const { data, error } = await input.client.rpc("reserve_route_generation", {
      p_user_id: userId,
      p_limit: FREE_ROUTE_GENERATION_LIMIT,
      p_exempt: input.isPremium || input.internalTester,
    });
    if (error)
      throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_RESERVATION_FAILED");
    if (data !== true) throw new Error(`FREE_LIMIT_REACHED:${FREE_ROUTE_GENERATION_LIMIT}`);
  } catch (error) {
    if (
      error instanceof RouteGenerationMeteringError ||
      (error instanceof Error && error.message.startsWith("FREE_LIMIT_REACHED:"))
    )
      throw error;
    throw new RouteGenerationMeteringError("ROUTE_GENERATION_METERING_RESERVATION_FAILED");
  }
}

export async function reserveServerRouteGeneration(input: {
  verifiedUserId: string;
  isPremium: boolean;
  internalTester: boolean;
}): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await reserveRouteGeneration({
    client: supabaseAdmin as unknown as ReservationClient,
    ...input,
  });
}
