import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  TOUR_VERSION,
  emptyEducation,
  mergeEducation,
  type EducationState,
} from "./product-education";
const owner = z.object({ ownerId: z.string().uuid() });
const action = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tour"),
    version: z.literal(TOUR_VERSION),
    outcome: z.enum(["completed", "skipped"]),
  }),
  z.object({
    kind: z.literal("hint"),
    hint: z.enum(["mood-v1", "theme-v1", "extra-time-v1", "drive-time-v1"]),
  }),
]);
const normalize = (
  row: {
    tour_version: number;
    tour_outcome: string | null;
    tour_outcome_at: string | null;
    completed_hints: unknown;
  } | null,
): EducationState =>
  row
    ? {
        tour_version: row.tour_version,
        tour_outcome: row.tour_outcome as EducationState["tour_outcome"],
        tour_outcome_at: row.tour_outcome_at,
        completed_hints: Array.isArray(row.completed_hints)
          ? row.completed_hints.filter((v): v is string => typeof v === "string")
          : [],
      }
    : emptyEducation();
export const getMyProductEducation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => owner.parse(input))
  .handler(async ({ data, context }) => {
    if (data.ownerId !== context.userId || context.claims.is_anonymous === true)
      throw new Error("EDUCATION_OWNER_MISMATCH");
    const [education, preferences] = await Promise.all([
      context.supabase
        .from("product_education_state")
        .select("*")
        .eq("user_id", context.userId)
        .maybeSingle(),
      context.supabase
        .from("journey_preferences")
        .select("onboarding_completed_at")
        .eq("user_id", context.userId)
        .maybeSingle(),
    ]);
    if (education.error || preferences.error) throw new Error("EDUCATION_UNAVAILABLE");
    return {
      ownerId: context.userId,
      onboardingComplete: Boolean(preferences.data?.onboarding_completed_at),
      state: normalize(education.data),
    };
  });
export const recordMyProductEducation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => owner.extend({ action }).parse(input))
  .handler(async ({ data, context }) => {
    if (data.ownerId !== context.userId || context.claims.is_anonymous === true)
      throw new Error("EDUCATION_OWNER_MISMATCH");
    // Compare-and-swap prevents concurrent hint/tour writes from replacing each other.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: row, error } = await context.supabase
        .from("product_education_state")
        .select("*")
        .eq("user_id", context.userId)
        .maybeSingle();
      if (error) throw new Error("EDUCATION_UNAVAILABLE");
      const next = mergeEducation(normalize(row), data.action);
      if (next.completed_hints.length > 32) throw new Error("EDUCATION_HISTORY_FULL");
      if (!row) {
        const result = await context.supabase
          .from("product_education_state")
          .insert({ user_id: context.userId, ...next });
        if (!result.error) return next;
        if (result.error.code === "23505") continue;
        throw new Error("EDUCATION_SAVE_FAILED");
      }
      const result = await context.supabase
        .from("product_education_state")
        .update(next)
        .eq("user_id", context.userId)
        .eq("updated_at", row.updated_at)
        .select("user_id");
      if (result.error) throw new Error("EDUCATION_SAVE_FAILED");
      if (result.data?.length) return next;
    }
    throw new Error("EDUCATION_SAVE_CONFLICT");
  });
