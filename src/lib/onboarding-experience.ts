import { ONBOARDING_SCREENS, type OnboardingPreferences } from "./onboarding-domain";

export { ONBOARDING_SCREENS };

export type OnboardingScreen = (typeof ONBOARDING_SCREENS)[number];
export type OnboardingHandoffResult =
  | "applied"
  | "no_draft"
  | "kept_existing"
  | "invalid_owner"
  | "owner_mismatch";

export function onboardingPreviewAvailable(production: boolean): boolean {
  return typeof production === "boolean";
}

export function onboardingContinuationState(
  result: OnboardingHandoffResult,
): "ready" | "restart" | "blocked" {
  if (result === "applied" || result === "kept_existing") return "ready";
  return result === "no_draft" ? "restart" : "blocked";
}

export function nextOnboardingScreen(screen: OnboardingScreen): OnboardingScreen {
  if (screen === "profile_building") return "ready";
  if (screen === "ready") return "account";
  if (screen === "account") return "unlock_preview";
  if (
    ["driving_style", "demo", "journey_sketch", "demo_result", "narration_preview"].includes(screen)
  )
    return "ready";
  const index = ONBOARDING_SCREENS.indexOf(screen);
  return ONBOARDING_SCREENS[Math.min(index + 1, ONBOARDING_SCREENS.length - 1)];
}

export function toggleBoundedSelection<T extends string>(
  current: readonly T[],
  value: T,
  maximum: number,
): T[] {
  return updateOnboardingSelection(current, value, maximum);
}

export function updateOnboardingSelection<T extends string | number>(
  current: readonly T[],
  value: T,
  maximum: number,
): T[] {
  if (current.includes(value)) return current.filter((item) => item !== value);
  if (maximum === 1) return [value];
  return current.length < maximum ? [...current, value] : [...current];
}

export function drivingStyleCopy(preferences: OnboardingPreferences): string {
  const parts: string[] = [];
  const theme = preferences.preferredThemes[0];
  const priority = preferences.drivingPriorities[0];
  const mood = preferences.preferredMoods[0];
  if (mood) parts.push(`${mood.toLowerCase()} journeys`);
  if (theme) parts.push(`${theme.toLowerCase()} scenery`);
  if (priority === "great_driving_roads") parts.push("roads that feel good to drive");
  else if (priority === "beautiful_scenery") parts.push("beautiful scenery");
  else if (priority === "peace_and_quiet") parts.push("peace and quiet");
  else if (priority === "places_worth_discovering") parts.push("places worth discovering");
  else if (priority === "something_unexpected") parts.push("something unexpected");
  const natural = parts.slice(0, 3);
  if (!natural.length)
    return "You'd give the journey a little more time to find a drive worth taking.";
  const description =
    natural.length === 1
      ? natural[0]
      : `${natural.slice(0, -1).join(", ")} and ${natural[natural.length - 1]}`;
  return `You'd trade a little time for ${description}.`;
}

export function demoDefaultsFromPreferences(preferences: OnboardingPreferences) {
  return {
    mood: preferences.preferredMoods[0] ?? "Peaceful",
    theme: preferences.preferredThemes[0] ?? "Forest",
    extraMinutes: preferences.preferredExtraTime,
  };
}

export function journeySketchTimings(reducedMotion: boolean): readonly number[] {
  return reducedMotion ? [0, 0, 0, 0, 0] : [0, 900, 1_850, 2_850, 4_100];
}

/** Old persisted presentation steps resume at the single current reveal. */
export function currentOnboardingScreen(screen: OnboardingScreen): OnboardingScreen {
  return ["driving_style", "demo", "journey_sketch", "demo_result", "narration_preview"].includes(
    screen,
  )
    ? "ready"
    : screen;
}
