import { ownerTestingAuthorized } from "./owner-testing.server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { introRpc, readIntroductoryJourney, type IntroStatus } from "./introductory-journey.server";

async function statusForOwner(userId: string, markSeen = false): Promise<IntroStatus> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { recordsAuthorizePremium } = await import("./subscription-entitlement.server");
  const { data, error } = await supabaseAdmin
    .from("subscriptions")
    .select(
      "user_id,provider,environment,status,product_id,entitlement_id,current_period_end,period_type",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error("JOURNEY_ACCESS_UNAVAILABLE");
  if (
    recordsAuthorizePremium({ records: data ?? [], verifiedUserId: userId }) ||
    (await ownerTestingAuthorized(userId))
  )
    return { available: false, showTransition: false, journeyId: null };
  const { reconcileDeviceWrites } = await import("./devicecheck.server");
  await reconcileDeviceWrites(supabaseAdmin).catch(() => {});
  return introRpc(supabaseAdmin, "introductory_journey_status", {
    p_user_id: userId,
    p_mark_seen: markSeen,
  });
}
export const getIntroductoryJourneyAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => statusForOwner(context.userId));
export const acknowledgeIntroductoryOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => statusForOwner(context.userId, true));
export const resumeIntroductoryJourney = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ journeyId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const journey = await readIntroductoryJourney(supabaseAdmin, context.userId, data.journeyId);
    if (!journey) throw new Error("JOURNEY_UNAVAILABLE");
    const { data: history } = await context.supabase
      .from("journey_history")
      .select("generated_at")
      .eq("id", data.journeyId)
      .eq("user_id", context.userId)
      .maybeSingle();
    return { ...journey, resumedIntroductory: { generatedAt: history?.generated_at ?? null } };
  });

// Only verified accounts reach this endpoint. A platform string is never evidence.
export const prepareIntroductoryDevice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        requestId: z.string().uuid(),
        token: z
          .string()
          .min(16)
          .max(16384)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/)
          .optional(),
        receipt: z.string().max(32768).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    // No Apple work for subscribers, ineligible accounts or existing-journey replay.
    const status = await statusForOwner(context.userId);
    if (!status.available) return null;
    const { prepareDeviceEvidence } = await import("./devicecheck.server");
    return prepareDeviceEvidence({
      userId: context.userId,
      requestId: data.requestId,
      token: data.token,
      receipt: data.receipt,
    });
  });
