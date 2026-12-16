import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
export const listCompletedMemoryJourneys = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (context.claims.is_anonymous === true) throw Error("MEMORIES_ACCOUNT_REQUIRED");
    const { data, error } = await context.supabase
      .from("journey_history")
      .select("id,completed_at,mood,theme,completed_scenic_score,measured_navigation_seconds")
      .eq("user_id", context.userId)
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .limit(30);
    if (error) throw Error("COMPLETED_MEMORIES_UNAVAILABLE");
    return { ownerId: context.userId, journeys: data ?? [] };
  });
