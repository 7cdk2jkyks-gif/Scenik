import { ownerTestingAuthorized } from "./owner-testing.server";
import { getRequest } from "@tanstack/react-start/server";
import { canonicalPreferenceModel } from "./journey-preferences";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { SurpriseInput } from "./surprise";

export const planSurpriseJourney = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ({
    ...SurpriseInput.parse(input),
    device_evidence: z.object({ device_evidence: z.string().max(32768).optional() }).parse(input)
      .device_evidence,
  }))
  .handler(async ({ data: payload, context }) => {
    const { device_evidence, ...data } = payload;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { withIntroductoryJourney } = await import("./introductory-journey.server");
    const { recordsAuthorizePremium } = await import("./subscription-entitlement.server");
    const { createIntroductoryDeviceCheck } = await import("./devicecheck.server");
    return withIntroductoryJourney({
      client: supabaseAdmin,
      userId: context.userId,
      requestId: data.request_id,
      mode: "surprise",
      deviceCheck: createIntroductoryDeviceCheck(
        supabaseAdmin,
        context.userId,
        data.request_id,
        device_evidence,
      ),
      request: data,
      signal: getRequest().signal,
      readPremium: async () => {
        const { data: records, error } = await context.supabase
          .from("subscriptions")
          .select(
            "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
          )
          .eq("user_id", context.userId)
          .order("created_at", { ascending: false })
          .limit(20);
        if (error) throw new Error("JOURNEY_ACCESS_UNAVAILABLE");
        return (
          recordsAuthorizePremium({ records: records ?? [], verifiedUserId: context.userId }) ||
          (await ownerTestingAuthorized(context.userId))
        );
      },
      generate: async (persistHistory, introductory) => {
        const { executeProductionRouteGeneration } =
          await import("./route-generation-orchestration.server");
        const { isInternalTestUser } = await import("./internal-testers.server");
        return executeProductionRouteGeneration({
          verifiedUserId: context.userId,
          internalTester: isInternalTestUser(context.userId),
          readPremium: async () => true,
          generateRoute: async () => {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            if (!introductory) {
              const { error: claimError } = await supabaseAdmin
                .from("surprise_generation_requests")
                .insert({ id: data.request_id, user_id: context.userId });
              if (claimError)
                throw new Error(
                  claimError.code === "23505"
                    ? "SURPRISE_ALREADY_REQUESTED"
                    : "SURPRISE_REQUEST_UNAVAILABLE",
                );
            }
            const { data: recent, error } = await context.supabase
              .from("journey_history")
              .select("destination_place_id,generated_at")
              .eq("user_id", context.userId)
              .eq("mode", "surprise")
              .order("generated_at", { ascending: false })
              .limit(200);
            if (error) throw new Error("SURPRISE_HISTORY_UNAVAILABLE");
            const maps = await import("./google-maps.server");
            const { generateSurprise } = await import("./surprise.server");
            const { generateScenicJourney } = await import("./scenic-journey-engine.server");
            const result = await generateSurprise(data, {
              maps,
              recent: recent ?? [],
              scenic: (input, overrides) =>
                generateScenicJourney(input, context.userId, true, overrides),
            });

            await persistHistory({
              id: data.request_id,
              mode: "surprise",
              preferences: canonicalPreferenceModel({
                moods: data.mood?.split(",") ?? [],
                themes: data.theme?.split(",") ?? [],
                discover: data.discover,
                foodSubtype: data.foodSubtype,
              }),
              mood: result.mood,
              theme: result.theme,
              requestedExtraMinutes: null,
              requestedDriveMinutes: data.requested_drive_minutes,
              plannedDistanceM: Math.round(result.directions.distanceMeters),
              plannedDurationS: Math.round(result.directions.durationSeconds),
              measuredExtraSeconds: Math.round(result.measuredExtraTimeSeconds),
              destinationPlaceId: result.surprise.destinationPlaceId,
              destinationRegionCode: null,
              discoveryCountPresented: result.journeyTimeline.length,
              discoveryCountEncountered: null,
              communitySourceRouteId: null,
            });
            const { providerCounts: _counts, ...journey } = result;
            void _counts;
            return { ...journey, journey_history_id: data.request_id };
          },
        });
      },
    });
  });
