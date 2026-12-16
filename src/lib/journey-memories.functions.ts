import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MEMORIES_VERSION } from "./journey-memories";
export const getMemoriesPreference = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (context.claims.is_anonymous === true) throw new Error("MEMORIES_ACCOUNT_REQUIRED");
    const { data, error } = await context.supabase
      .from("journey_memories_preferences")
      .select("version,enabled,updated_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("MEMORIES_UNAVAILABLE");
    return { ownerId: context.userId, preference: data };
  });
export const setMemoriesPreference = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ enabled: z.boolean(), version: z.literal(MEMORIES_VERSION) }).parse(input),
  )
  .handler(async ({ context, data }) => {
    if (context.claims.is_anonymous === true) throw new Error("MEMORIES_ACCOUNT_REQUIRED");
    if (data.enabled) {
      const { requireScenikSubscription } = await import("./product-access.server");
      const result = await context.supabase
        .from("subscriptions")
        .select("*")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(20);
      if (result.error) throw new Error("MEMORIES_ACCESS_UNAVAILABLE");
      requireScenikSubscription({ records: result.data ?? [], verifiedUserId: context.userId });
    }
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId });
    const result = await context.supabase.from("journey_memories_preferences").upsert({
      user_id: context.userId,
      version: data.version,
      enabled: data.enabled,
      updated_at: new Date().toISOString(),
    });
    if (result.error) throw new Error("MEMORIES_SAVE_FAILED");
    return { ownerId: context.userId, enabled: data.enabled };
  });
