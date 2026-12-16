import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { gatewayFetch, getPaddleClient, type PaddleEnv } from "@/lib/paddle.server";
import { serverCapture } from "@/lib/analytics/server";
import { AnalyticsEvent } from "@/lib/analytics/events";
import {
  resolveCanonicalPaddlePrice,
  trustedPaddleEnvironment,
} from "./paddle-price-resolver.server";
import { executePaddleRestore, type PaddleRestoreDependencies } from "./paddle-restore.server";
import { enforceExpensiveOperationRateLimit } from "./expensive-operation-rate-limit.server";
import { createPaddleOwnershipBinding } from "./paddle-ownership.server";

export function validateRestorePurchasesInput(data: unknown): Record<string, never> {
  return z.object({}).strict().parse(data);
}

export async function executeRestorePurchasesBoundary(input: {
  data: unknown;
  verifiedUserId: string;
  trustedEnvironment(): PaddleEnv;
  dependencies: PaddleRestoreDependencies;
  capture?(properties: {
    product_id: string;
    status: string;
    environment: PaddleEnv;
  }): Promise<void>;
}): Promise<{ restored: boolean; reason?: string }> {
  validateRestorePurchasesInput(input.data);
  const environment = input.trustedEnvironment();
  const result = await executePaddleRestore({
    verifiedUserId: input.verifiedUserId,
    environment,
    dependencies: input.dependencies,
  });
  if (!result.restored) return result;
  await input.capture?.({
    product_id: result.persisted.product_id,
    status: result.persisted.status,
    environment,
  });
  return { restored: true };
}

export async function executePaddleCheckoutBindingBoundary(input: {
  data: unknown;
  verifiedUserId: string;
  trustedEnvironment(): PaddleEnv;
}): Promise<{ userId: string; ownershipProof: string }> {
  z.object({}).strict().parse(input.data);
  return createPaddleOwnershipBinding({
    verifiedUserId: input.verifiedUserId,
    environment: input.trustedEnvironment(),
  });
}

export const resolvePaddlePrice = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ priceId: z.string() }).strict().parse(data))
  .handler(async ({ data }) => {
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "public_metadata" });
    const environment = trustedPaddleEnvironment();
    return resolveCanonicalPaddlePrice({
      alias: data.priceId,
      environment,
      fetchPrice: async (alias, trustedEnvironment) => {
        const response = await gatewayFetch(
          trustedEnvironment,
          `/prices?external_id=${encodeURIComponent(alias)}`,
        );
        if (!response.ok) throw new Error("PADDLE_PRICE_UNAVAILABLE");
        return response.json() as Promise<unknown>;
      },
    });
  });

export const getPaddleCheckoutBinding = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({}).strict().parse(data))
  .handler(async ({ data, context }) =>
    executePaddleCheckoutBindingBoundary({
      data,
      verifiedUserId: context.userId,
      trustedEnvironment: trustedPaddleEnvironment,
    }),
  );

export const getMySubscription = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ environment: z.enum(["sandbox", "live"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { authoritativeProductEntitlement } = await import("./product-entitlement.server");
    const { subscriptionAuthorizesPremium } = await import("./subscription-entitlement.server");
    const { data: rows } = await context.supabase
      .from("subscriptions")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    const sub =
      rows?.find((row) => row.provider === "paddle" && row.environment === data.environment) ??
      null;
    const entitlement = authoritativeProductEntitlement({
      records: rows ?? [],
      verifiedUserId: context.userId,
    });
    const accessSubscription =
      rows?.find((record) =>
        subscriptionAuthorizesPremium({
          record,
          verifiedUserId: context.userId,
        }),
      ) ?? null;
    const { ownerTestingAuthorized } = await import("./owner-testing.server");
    const ownerTesting = await ownerTestingAuthorized(context.userId);
    return {
      ownerTesting: { userId: context.userId, authorized: ownerTesting },
      subscription: sub,
      accessSubscription,
      isPremium: entitlement.access !== "non_subscriber",
      entitlement,
    };
  });

export const getMyUsage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { count } = await context.supabase
      .from("route_generations")
      .select("*", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .gte("created_at", monthStart.toISOString());
    return { generationsThisMonth: count ?? 0, freeLimit: 3 };
  });

export const getMyBadges = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("user_badges")
      .select("badge_key, awarded_at")
      .eq("user_id", context.userId)
      .order("awarded_at", { ascending: false });
    return data ?? [];
  });

export const getUserBadges = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "public_metadata" });
    const { createClient } = await import("@supabase/supabase-js");
    const supabasePublic = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: {
          storage: undefined,
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );
    const { data: rows } = await supabasePublic
      .from("user_badges")
      .select("badge_key, awarded_at")
      .eq("user_id", data.userId)
      .order("awarded_at", { ascending: false });
    return rows ?? [];
  });

export const getCustomerPortalUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ environment: z.enum(["sandbox", "live"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: rows } = await context.supabase
      .from("subscriptions")
      .select("paddle_customer_id, paddle_subscription_id")
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .eq("provider", "paddle")
      .order("created_at", { ascending: false })
      .limit(1);
    const sub = rows?.[0];
    if (!sub || !sub.paddle_customer_id || !sub.paddle_subscription_id) {
      throw new Error("No Paddle subscription found");
    }
    const paddle = getPaddleClient(data.environment as PaddleEnv);
    const session = await paddle.customerPortalSessions.create(sub.paddle_customer_id, [
      sub.paddle_subscription_id,
    ]);
    return session.urls.general.overview as string;
  });

export const cancelMySubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ environment: z.enum(["sandbox", "live"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: rows } = await context.supabase
      .from("subscriptions")
      .select("paddle_subscription_id, status")
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .eq("provider", "paddle")
      .order("created_at", { ascending: false })
      .limit(1);
    const sub = rows?.[0];
    if (!sub || !sub.paddle_subscription_id) throw new Error("No active Paddle subscription");
    if (sub.status === "canceled") return { ok: true, alreadyCanceled: true };
    const paddle = getPaddleClient(data.environment as PaddleEnv);
    await paddle.subscriptions.cancel(sub.paddle_subscription_id, {
      effectiveFrom: "next_billing_period",
    });
    return { ok: true };
  });

export const resumeMySubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ environment: z.enum(["sandbox", "live"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: rows } = await context.supabase
      .from("subscriptions")
      .select("paddle_subscription_id, status, cancel_at_period_end")
      .eq("user_id", context.userId)
      .eq("environment", data.environment)
      .eq("provider", "paddle")
      .order("created_at", { ascending: false })
      .limit(1);
    const sub = rows?.[0];
    if (!sub || !sub.paddle_subscription_id) throw new Error("No Paddle subscription to resume");
    const paddle = getPaddleClient(data.environment as PaddleEnv);
    // Clear the scheduled cancellation
    await paddle.subscriptions.update(sub.paddle_subscription_id, {
      scheduledChange: null,
    });
    return { ok: true };
  });

export const restorePurchases = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateRestorePurchasesInput)
  .handler(async ({ data, context }) =>
    executeRestorePurchasesBoundary({
      data,
      verifiedUserId: context.userId,
      trustedEnvironment: trustedPaddleEnvironment,
      dependencies: {
        rateLimit: (userId) => enforceExpensiveOperationRateLimit(userId, "paddle_restore"),
        getVerifiedEmail: async () => {
          const { data, error } = await context.supabase.auth.getUser();
          return error ? null : (data.user?.email ?? null);
        },
        findCustomers: async (email, env, limit) => {
          const response = await gatewayFetch(
            env,
            `/customers?email=${encodeURIComponent(email)}&status=active&per_page=${limit}`,
          );
          if (!response.ok) throw new Error("PADDLE_RESTORE_UNAVAILABLE");
          return response.json() as Promise<unknown>;
        },
        findSubscriptions: async (customerId, env, limit) => {
          const response = await gatewayFetch(
            env,
            `/subscriptions?customer_id=${encodeURIComponent(customerId)}&per_page=${limit}`,
          );
          if (!response.ok) throw new Error("PADDLE_RESTORE_UNAVAILABLE");
          return response.json() as Promise<unknown>;
        },
        upsert: async (row) => {
          const { error } = await context.supabase
            .from("subscriptions")
            .upsert(row, { onConflict: "paddle_subscription_id" });
          if (error) throw new Error("PADDLE_RESTORE_UNAVAILABLE");
        },
      },
      capture: (properties) =>
        serverCapture(AnalyticsEvent.PremiumSubscriptionRestored, context.userId, properties),
    }),
  );
