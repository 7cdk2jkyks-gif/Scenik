import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { parseScenikVoiceKey } from "./scenik-voice";

export const getMyScenikVoice = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("profiles")
      .select("scenik_voice")
      .eq("id", context.userId)
      .maybeSingle();
    if (error) throw new Error("VOICE_PREFERENCE_UNAVAILABLE");
    return { voiceKey: parseScenikVoiceKey(data?.scenik_voice) };
  });

export const saveMyScenikVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ voiceKey: z.enum(["voice_1", "voice_2"]) })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId });
    const { error } = await context.supabase.from("profiles").upsert({
      id: context.userId,
      scenik_voice: data.voiceKey,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error("VOICE_PREFERENCE_SAVE_FAILED");
    return { saved: true as const, voiceKey: data.voiceKey };
  });
