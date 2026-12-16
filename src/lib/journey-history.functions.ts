import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const TransitionInput = z.object({
  id: z.string().uuid(),
  transition: z.enum(["started", "completed"]),
  discoveryCountEncountered: z.number().int().min(0).nullable().optional(),
  plannedDistanceM: z.number().int().min(0).nullable().optional(),
  plannedDurationS: z.number().int().min(0).nullable().optional(),
  measuredExtraSeconds: z.number().int().min(0).nullable().optional(),
  completedScenicScore: z.number().int().min(0).max(100).nullable().optional(),
  measuredNavigationSeconds: z.number().int().min(0).max(2147483647).nullable().optional(),
  discoveryCountPresented: z.number().int().min(0).nullable().optional(),
});

export const transitionMyJourneyHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => TransitionInput.parse(input))
  .handler(async ({ data, context }) => {
    const { persistJourneyTransition } = await import("./journey-history.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await persistJourneyTransition(supabaseAdmin, {
      ...data,
      verifiedUserId: context.userId,
    });
    return { ok: true as const };
  });
