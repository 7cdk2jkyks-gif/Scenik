import { canonicalPreferenceModel } from "./journey-preferences";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ONBOARDING_VERSION, onboardingPreferencesSchema } from "./onboarding-domain";

function rowToPreferences(row: Record<string, unknown>) {
  const canonical = canonicalPreferenceModel({
    moods: Array.isArray(row.preferred_moods) ? row.preferred_moods : [],
    themes: Array.isArray(row.preferred_themes) ? row.preferred_themes : [],
    discover: row.preferred_discover,
    foodSubtype: row.food_subtype,
  });
  return onboardingPreferencesSchema.safeParse({
    onboardingVersion: row.onboarding_version,
    onboardingCompletedAt: row.onboarding_completed_at,
    drivingPriorities: row.driving_priorities,
    preferredThemes: canonical.themes,
    preferredMoods: canonical.moods,
    preferredDiscover: canonical.discover,
    foodSubtype: canonical.foodSubtype,
    preferredExtraTime: row.preferred_extra_time,
    journeyOccasions: row.journey_occasions,
    travelCompanions: row.travel_companions,
    detourPriorities: row.detour_priorities,
  });
}

export const getMyJourneyPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("journey_preferences")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("PREFERENCES_UNAVAILABLE");
    if (!data) return null;
    const parsed = rowToPreferences(data);
    return parsed.success ? parsed.data : null;
  });

export const saveMyJourneyPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => onboardingPreferencesSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId });
    const { error } = await context.supabase.from("journey_preferences").upsert(
      {
        user_id: context.userId,
        onboarding_version: data.onboardingVersion,
        onboarding_completed_at: data.onboardingCompletedAt,
        driving_priorities: data.drivingPriorities,
        preferred_themes: data.preferredThemes,
        preferred_moods: data.preferredMoods,
        preferred_discover: data.preferredDiscover ?? null,
        food_subtype:
          data.preferredDiscover === "Food & drink" ? (data.foodSubtype ?? "You choose") : null,
        preferred_extra_time: data.preferredExtraTime,
        journey_occasions: data.journeyOccasions,
        travel_companions: data.travelCompanions,
        detour_priorities: data.detourPriorities,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error("PREFERENCES_SAVE_FAILED");
    return { saved: true as const };
  });

/** Minimal owner-bound projection for a fresh planner, independent of onboarding flow state. */
export const getMyPlannerDefaults = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { onboardingPlannerDefaults } = await import("./planner-defaults");
    const { data, error } = await context.supabase
      .from("journey_preferences")
      .select(
        "preferred_moods,preferred_themes,preferred_extra_time,preferred_discover,food_subtype",
      )
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("PREFERENCES_UNAVAILABLE");
    return {
      ownerId: context.userId,
      defaults: data
        ? onboardingPlannerDefaults({
            preferredDiscover: data.preferred_discover,
            foodSubtype: data.food_subtype,
            preferredMoods: data.preferred_moods,
            preferredThemes: data.preferred_themes,
            preferredExtraTime: data.preferred_extra_time,
          })
        : null,
    };
  });

/** Existing-user editing: expected owner prevents an A draft being saved as B. */
export const getMyRetakePreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("journey_preferences")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("PREFERENCES_UNAVAILABLE");
    const parsed = data ? rowToPreferences(data) : null;
    if (parsed && !parsed.success) throw new Error("PREFERENCES_UNAVAILABLE");
    return { ownerId: context.userId, preferences: parsed?.success ? parsed.data : null };
  });

export const saveRetakenJourneyPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { ownerId: string; preferences: unknown }) => ({
    ownerId: typeof input?.ownerId === "string" ? input.ownerId : "",
    preferences: onboardingPreferencesSchema.parse(input?.preferences),
  }))
  .handler(async ({ data, context }) => {
    const { retakePreferenceColumns } = await import("./retake-preferences");
    const columns = retakePreferenceColumns({
      expectedOwnerId: data.ownerId,
      verifiedOwnerId: context.userId,
      preferences: data.preferences,
    });
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    await enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId });
    // Update only answers, preserving first-launch completion/version metadata.
    const { data: updated, error } = await context.supabase
      .from("journey_preferences")
      .update({ ...columns, updated_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .select("user_id")
      .maybeSingle();
    if (error) throw new Error("PREFERENCES_SAVE_FAILED");
    if (!updated) {
      // Older accounts can have no preference row. Creation still happens only
      // at completion; a concurrent insert fails safely rather than overwriting.
      const { error: insertError } = await context.supabase.from("journey_preferences").insert({
        user_id: context.userId,
        onboarding_version: ONBOARDING_VERSION,
        onboarding_completed_at: null,
        ...columns,
      });
      if (insertError) throw new Error("PREFERENCES_SAVE_FAILED");
    }
    return { saved: true as const, ownerId: context.userId };
  });
