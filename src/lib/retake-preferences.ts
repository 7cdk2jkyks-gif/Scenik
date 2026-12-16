import { onboardingPreferencesSchema, type OnboardingPreferences } from "./onboarding-domain";
import type { OnboardingScreen } from "./onboarding-experience";

/** Retake is an explicit, authenticated edit; it never visits auth or checkout. */
export function nextRetakeScreen(screen: OnboardingScreen): OnboardingScreen | null {
  if (screen === "narration_preview") return "ready";
  if (screen === "ready") return "unlock_preview";
  if (screen === "unlock_preview") return null;
  return null;
}

/** Only preference columns are writable; completion/version/access are excluded. */
export function retakePreferenceColumns(input: {
  expectedOwnerId: string;
  verifiedOwnerId: string;
  preferences: OnboardingPreferences;
}) {
  if (!input.expectedOwnerId || input.expectedOwnerId !== input.verifiedOwnerId) {
    throw new Error("PREFERENCE_OWNER_CHANGED");
  }
  const p = onboardingPreferencesSchema.parse(input.preferences);
  return {
    driving_priorities: p.drivingPriorities,
    preferred_themes: p.preferredThemes,
    preferred_moods: p.preferredMoods,
    preferred_discover: p.preferredDiscover ?? null,
    food_subtype: p.preferredDiscover === "Food & drink" ? (p.foodSubtype ?? "You choose") : null,
    preferred_extra_time: p.preferredExtraTime,
    journey_occasions: p.journeyOccasions,
    travel_companions: p.travelCompanions,
    detour_priorities: p.detourPriorities,
  };
}
