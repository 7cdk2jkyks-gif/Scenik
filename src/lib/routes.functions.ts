import { ownerTestingAuthorized } from "./owner-testing.server";
import { getRequest } from "@tanstack/react-start/server";
import { SCENIK_DISCOVER, FOOD_SUBTYPES, canonicalPreferenceModel } from "./journey-preferences";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const PlanInput = z.object({
  journey_id: z.string().uuid(),
  device_evidence: z.string().max(32768).optional(),
  start_address: z.string().min(2),
  end_address: z.string().min(2),
  mood: z
    .string()
    .refine((v) => v.split(",").filter((x) => x.trim()).length <= 2, "Choose at most two moods")
    .default(""),
  theme: z
    .string()
    .refine((v) => v.split(",").filter((x) => x.trim()).length <= 2, "Choose at most two themes")
    .default(""),
  discover: z.enum(SCENIK_DISCOVER).nullable().optional(),
  foodSubtype: z.enum(FOOD_SUBTYPES).nullable().optional(),
  extra_minutes: z.number().int().min(0).max(240),
  stops: z.array(z.string().min(2)).max(8).default([]),
});

export const planScenicRoute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const parsed = PlanInput.parse(input);
    const canonical = canonicalPreferenceModel({
      moods: parsed.mood.split(","),
      themes: parsed.theme.split(","),
      discover: parsed.discover,
      foodSubtype: parsed.foodSubtype,
    });
    return {
      ...parsed,
      mood: canonical.moods.join(", "),
      theme: canonical.themes.join(", "),
      discover: canonical.discover,
      foodSubtype: canonical.foodSubtype,
    };
  })
  .handler(async ({ data: payload, context }) => {
    const { device_evidence, ...data } = payload;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { withIntroductoryJourney } = await import("./introductory-journey.server");
    const { recordsAuthorizePremium } = await import("./subscription-entitlement.server");
    const { createIntroductoryDeviceCheck } = await import("./devicecheck.server");
    return withIntroductoryJourney({
      client: supabaseAdmin,
      userId: context.userId,
      requestId: data.journey_id,
      mode: "planner",
      deviceCheck: createIntroductoryDeviceCheck(
        supabaseAdmin,
        context.userId,
        data.journey_id,
        device_evidence,
      ),
      request: data,
      signal: getRequest().signal,
      readPremium: async () => {
        const { data: subRows, error } = await context.supabase
          .from("subscriptions")
          .select(
            "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
          )
          .eq("user_id", context.userId)
          .order("created_at", { ascending: false })
          .limit(20);
        if (error) throw new Error("JOURNEY_ACCESS_UNAVAILABLE");
        return (
          recordsAuthorizePremium({
            records: subRows ?? [],
            verifiedUserId: context.userId,
          }) || (await ownerTestingAuthorized(context.userId))
        );
      },
      generate: async (persistHistory) => {
        const { isInternalTestUser } = await import("./internal-testers.server");
        const internalTester = isInternalTestUser(context.userId);
        const { executeProductionRouteGeneration } =
          await import("./route-generation-orchestration.server");
        const { generateAndRecordJourney } = await import("./journey-history");

        const generatedJourney = await generateAndRecordJourney({
          generate: () =>
            executeProductionRouteGeneration({
              verifiedUserId: context.userId,
              internalTester,
              readPremium: async () => true,
              generateRoute: async ({ isPremium }) => {
                const { generateScenicJourney } = await import("./scenic-journey-engine.server");
                return generateScenicJourney(data, context.userId, isPremium);
              },
            }),
          record: async (generated) => {
            await persistHistory({
              id: data.journey_id,
              mode: "planner",
              preferences: canonicalPreferenceModel({
                moods: data.mood?.split(",") ?? [],
                themes: data.theme?.split(",") ?? [],
                discover: data.discover,
                foodSubtype: data.foodSubtype,
              }),
              mood: generated.mood,
              theme: generated.theme,
              requestedExtraMinutes: data.extra_minutes,
              requestedDriveMinutes: null,
              plannedDistanceM: Math.max(0, Math.round(generated.directions.distanceMeters)),
              plannedDurationS: Math.max(0, Math.round(generated.directions.durationSeconds)),
              measuredExtraSeconds: Math.max(0, Math.round(generated.measuredExtraTimeSeconds)),
              destinationPlaceId: null,
              destinationRegionCode: null,
              discoveryCountPresented: generated.journeyTimeline.length,
              // The current progress model estimates time along a planned route. It cannot
              // prove that an individual place was passed, so completion must leave this null.
              discoveryCountEncountered: null,
              communitySourceRouteId: null,
            });
          },
        });
        return { ...generatedJourney, journey_history_id: data.journey_id };
      },
    });
  });

const SaveInput = z.object({
  journey_history_id: z.string().uuid().nullable().optional(),
  title: z.string(),
  mood: z.string(),
  theme: z.string(),
  extra_minutes: z.number().int(),
  start_address: z.string(),
  end_address: z.string(),
  start_lat: z.number(),
  start_lng: z.number(),
  end_lat: z.number(),
  end_lng: z.number(),
  waypoints: z.array(
    z.object({
      name: z.string(),
      lat: z.number(),
      lng: z.number(),
      description: z.string(),
    }),
  ),
  scenic_score: z.number().int(),
  narrative: z.string(),
  highlights: z.array(z.string()),
});

/** Only a stored server-produced journey (including its retained upgrade) grants save access. */
export function matchesIntroductorySave(
  input: z.infer<typeof SaveInput>,
  persisted: Awaited<
    ReturnType<typeof import("./introductory-journey.server").readIntroductoryJourney>
  >,
): boolean {
  if (!persisted) return false;
  const variants = [persisted];
  if (persisted.routeUpgradeCandidate)
    variants.push({ ...persisted, ...persisted.routeUpgradeCandidate.payload });
  return variants.some((journey) => {
    const canonical = SaveInput.safeParse({
      ...journey,
      start_address: journey.start.address,
      start_lat: journey.start.lat,
      start_lng: journey.start.lng,
      end_address: journey.end.address,
      end_lat: journey.end.lat,
      end_lng: journey.end.lng,
    });
    return (
      canonical.success && JSON.stringify(canonical.data) === JSON.stringify(SaveInput.parse(input))
    );
  });
}

export async function executeSaveRouteBoundary<T>(input: {
  verifiedUserId: string;
  subscriptions: readonly import("./subscription-entitlement.server").SubscriptionTrustRecord[];
  introductoryAuthorized?: boolean;
  insert(): Promise<T>;
}): Promise<T> {
  const { requireScenikSubscription } = await import("./product-access.server");
  if (!input.introductoryAuthorized)
    requireScenikSubscription({
      records: input.subscriptions,
      verifiedUserId: input.verifiedUserId,
    });
  return input.insert();
}

export const saveRoute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => SaveInput.parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId });
    const { data: subscriptions, error: subscriptionError } = await context.supabase
      .from("subscriptions")
      .select(
        "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (subscriptionError) throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
    let introductoryAuthorized = false;
    if (data.journey_history_id) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { readIntroductoryJourney } = await import("./introductory-journey.server");
      const persisted = await readIntroductoryJourney(
        supabaseAdmin,
        context.userId,
        data.journey_history_id,
      );
      if (persisted) {
        introductoryAuthorized = matchesIntroductorySave(data, persisted);
      }
    }
    return executeSaveRouteBoundary({
      verifiedUserId: context.userId,
      subscriptions: subscriptions ?? [],
      introductoryAuthorized,
      insert: async () => {
        const { journey_history_id: journeyHistoryId, ...route } = data;
        const { error, data: row } = await context.supabase
          .from("routes")
          .insert({ ...route, user_id: context.userId })
          .select()
          .single();
        if (error) throw new Error(error.message);
        if (journeyHistoryId) {
          const { persistJourneyTransition } = await import("./journey-history.server");
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          try {
            await persistJourneyTransition(supabaseAdmin, {
              id: journeyHistoryId,
              verifiedUserId: context.userId,
              transition: "saved",
            });
          } catch {
            // Avoid reporting a successful save without its canonical lifecycle state.
            await context.supabase.from("routes").delete().eq("id", row.id);
            throw new Error("JOURNEY_SAVE_HISTORY_FAILED");
          }
        }
        return row;
      },
    });
  });

export const listMyRoutes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("routes")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const deleteRoute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: row, error: fetchErr } = await context.supabase
      .from("routes")
      .select("is_public")
      .eq("id", data.id)
      .maybeSingle();
    if (fetchErr) throw new Error(fetchErr.message);
    if (row?.is_public) {
      throw new Error("This route is shared publicly. Make it private before deleting.");
    }
    const { error } = await context.supabase.from("routes").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const fetchSpeedLimit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ lat: z.number(), lng: z.number() }).parse(input))
  .handler(async ({ data, context }) => {
    const { executeSubscriberProviderOperation } = await import("./provider-cost-boundary.server");
    const { enforceExpensiveOperationRateLimit } =
      await import("./expensive-operation-rate-limit.server");
    return executeSubscriberProviderOperation({
      verifiedUserId: context.userId,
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
        return (
          !error &&
          (recordsAuthorizePremium({ records: records ?? [], verifiedUserId: context.userId }) ||
            (await ownerTestingAuthorized(context.userId)))
        );
      },
      rateLimit: (verifiedUserId) =>
        enforceExpensiveOperationRateLimit(verifiedUserId, "speed_limit"),
      invokeProvider: async () => {
        const { getSpeedLimitKmh } = await import("./ai-gateway.server");
        return { kmh: await getSpeedLimitKmh(data) };
      },
    });
  });

export const reverseGeocode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { executeLocationDisplayLookup } = await import("./location-display.server");
    const { enforceExpensiveOperationRateLimit } =
      await import("./expensive-operation-rate-limit.server");
    return executeLocationDisplayLookup({
      verifiedUserId: context.userId,
      rateLimit: (owner) => enforceExpensiveOperationRateLimit(owner, "reverse_geocode"),
      invokeGeocoder: async () => {
        const { reverseGeocodeLatLng } = await import("./google-maps.server");
        const r = await reverseGeocodeLatLng(data.lat, data.lng);
        return { address: r.displayLabel ?? r.formatted, lat: r.lat, lng: r.lng };
      },
    });
  });

export const waypointFacts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        name: z.string().min(1),
        lat: z.number(),
        lng: z.number(),
        theme: z.string().optional(),
        language: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async () => {
    return { facts: "Scenic commentary is unavailable during the Phase A migration." };
  });

export const recommendThemesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        start: z.string().min(2),
        end: z.string().min(2),
        available: z.array(z.string()).min(1),
      })
      .parse(input),
  )
  .handler(async () => {
    return { themes: [] as string[] };
  });
