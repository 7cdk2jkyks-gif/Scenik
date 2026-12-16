import { withNavigationDeadline } from "./navigation-deadline";
import { ownerTestingAuthorized } from "./owner-testing.server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
const point = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
/** One direct recovery route, charged against existing route-generation limits. */
export const recoverNavigationRoute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ origin: point, destination: point, journeyId: z.string().uuid().optional() })
      .parse(input),
  )
  .handler(async ({ data, context }) =>
    withNavigationDeadline(async (signal) => {
      const { executeProductionRouteGeneration } =
        await import("./route-generation-orchestration.server");
      return executeProductionRouteGeneration({
        signal,
        verifiedUserId: context.userId,
        internalTester: false,
        readPremium: async () => {
          const { recordsAuthorizePremium } = await import("./subscription-entitlement.server");
          const { data: records, error } = await context.supabase
            .from("subscriptions")
            .select(
              "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
            )
            .eq("user_id", context.userId)
            .order("created_at", { ascending: false })
            .limit(20);
          if (error) return false;
          if (recordsAuthorizePremium({ records: records ?? [], verifiedUserId: context.userId }))
            return true;
          if (await ownerTestingAuthorized(context.userId)) return true;
          if (!data.journeyId) return false;
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { introductoryNavigationAuthorized } =
            await import("./introductory-journey.server");
          return introductoryNavigationAuthorized({
            client: supabaseAdmin,
            userId: context.userId,
            journeyId: data.journeyId,
            destination: data.destination,
          });
        },
        generateRoute: async () => {
          const { computeDirections } = await import("./google-maps.server");
          signal.throwIfAborted();
          return computeDirections({ ...data, signal, waypoints: [], alternatives: false });
        },
      });
    }, 25000),
  );
