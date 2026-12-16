import type { OnboardingPreferences } from "./onboarding-domain";

/** Synthetic examples, used only by local review and tests. */
const base = {
  onboardingVersion: 1,
  onboardingCompletedAt: null,
  journeyOccasions: [],
  travelCompanions: [],
  detourPriorities: [],
} as const;
export const ONBOARDING_REVIEW_PROFILES: Record<"A" | "B" | "C", OnboardingPreferences> = {
  A: {
    ...base,
    journeyOccasions: [],
    travelCompanions: [],
    detourPriorities: [],
    preferredMoods: ["Peaceful"],
    preferredThemes: ["Coastal"],
    drivingPriorities: ["beautiful_scenery", "peace_and_quiet"],
    preferredExtraTime: 30,
  },
  B: {
    ...base,
    journeyOccasions: [],
    travelCompanions: [],
    detourPriorities: [],
    preferredMoods: ["Adventurous"],
    preferredThemes: ["Forest"],
    drivingPriorities: ["great_driving_roads", "something_unexpected"],
    preferredExtraTime: 60,
  },
  C: {
    ...base,
    journeyOccasions: [],
    travelCompanions: [],
    detourPriorities: [],
    preferredMoods: ["Curious"],
    preferredThemes: ["Historic"],
    drivingPriorities: ["places_worth_discovering"],
    preferredExtraTime: 20,
  },
};
