import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { liveNarrationAccess } from "./narration-access.functions";

export const authorizeActiveJourneyRecovery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        owner: z.string().uuid(),
        journeyId: z.string().uuid().optional(),
        destination: z
          .object({
            lat: z.number().finite().min(-90).max(90),
            lng: z.number().finite().min(-180).max(180),
          })
          .strict(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data: input, context }) => {
    if (input.owner !== context.userId) return { authorized: false };
    const { data, error } = await context.supabase
      .from("subscriptions")
      .select(
        "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return { authorized: false };
    if (liveNarrationAccess({ records: data ?? [], verifiedUserId: context.userId }).authorized) {
      return { authorized: true };
    }
    const { ownerTestingAuthorized } = await import("./owner-testing.server");
    if (await ownerTestingAuthorized(context.userId)) return { authorized: true };
    const { introductoryNavigationAuthorized } = await import("./introductory-journey.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Read the existing owner-bound redemption only. Never reserve, redeem or generate.
    return {
      authorized: await introductoryNavigationAuthorized({
        client: supabaseAdmin,
        userId: context.userId,
        journeyId: input.journeyId,
        destination: input.destination,
      }),
    };
  });
