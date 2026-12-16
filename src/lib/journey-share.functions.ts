import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const authorizeJourneyShare = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireScenikSubscription } = await import("./product-access.server");
    const { data, error } = await context.supabase
      .from("subscriptions")
      .select(
        "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error("SHARING_ACCESS_UNAVAILABLE");
    requireScenikSubscription({ records: data ?? [], verifiedUserId: context.userId });
    return { userId: context.userId };
  });
