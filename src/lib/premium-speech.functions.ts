import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const requestPremiumSpeech = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        text: z.string().min(1).max(420),
        kind: z.enum(["turn", "narration", "preview"]),
        voiceKey: z.enum(["voice_1", "voice_2"]),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { elevenLabsSpendIsDisabled, executeSubscriberProviderOperation } =
      await import("./provider-cost-boundary.server");
    if (elevenLabsSpendIsDisabled()) throw new Error("ELEVENLABS_SPEND_DISABLED");
    const audio = await executeSubscriberProviderOperation({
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
          recordsAuthorizePremium({ records: records ?? [], verifiedUserId: context.userId })
        );
      },
      rateLimit: async (verifiedUserId) => {
        const { enforceExpensiveOperationRateLimit } =
          await import("./expensive-operation-rate-limit.server");
        await enforceExpensiveOperationRateLimit(verifiedUserId, "premium_tts");
      },
      invokeProvider: async () => {
        const { synthesizePremiumSpeech } = await import("./elevenlabs.server");
        return synthesizePremiumSpeech(data);
      },
    });
    return {
      audioBase64: Buffer.from(audio.bytes).toString("base64"),
      mimeType: audio.mimeType,
      cache: audio.cache,
      timing: audio.timing,
    };
  });
