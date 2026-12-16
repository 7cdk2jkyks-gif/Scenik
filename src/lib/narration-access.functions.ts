import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { authoritativeProductEntitlement } from "./product-entitlement.server";
import type { SubscriptionTrustRecord } from "./subscription-entitlement.server";

export function liveNarrationAccess(input: {
  records: readonly SubscriptionTrustRecord[];
  verifiedUserId: string;
  production?: boolean;
  nowMs?: number;
}): { authorized: boolean } {
  const entitlement = authoritativeProductEntitlement(input);
  return { authorized: entitlement.access !== "non_subscriber" };
}

export const authorizeLiveNarration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ journeyId: z.string().uuid().optional() }).optional().parse(input),
  )
  .handler(async ({ data: input, context }) => {
    const { data, error } = await context.supabase
      .from("subscriptions")
      .select(
        "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return { authorized: false as const };
    const subscription = liveNarrationAccess({
      records: data ?? [],
      verifiedUserId: context.userId,
    });
    if (subscription.authorized) return subscription;
    // Navigation calls this gate after checking journey access. Re-read the
    // same server-owned grant here; never promote it to a paid subscription.
    const { ownerTestingAuthorized } = await import("./owner-testing.server");
    if (await ownerTestingAuthorized(context.userId)) return { authorized: true };
    if (!input?.journeyId) return subscription;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { introductoryNavigationAuthorized } = await import("./introductory-journey.server");
    return {
      authorized: await introductoryNavigationAuthorized({
        client: supabaseAdmin,
        userId: context.userId,
        journeyId: input.journeyId,
      }),
    };
  });
