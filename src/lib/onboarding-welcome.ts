import type { OnboardingScreen } from "./onboarding-experience";

// Presentation only. Existing versioned draft validation and account handoff
// remain the authority for preferences; this never determines product access.
export function initialOnboardingPresentation({
  restoredScreen,
  returning = false,
  replay = false,
}: {
  restoredScreen?: OnboardingScreen;
  returning?: boolean;
  replay?: boolean;
}): OnboardingScreen {
  if (replay) return "priorities";
  if (restoredScreen && restoredScreen !== "welcome" && restoredScreen !== "idea")
    return restoredScreen;
  return returning ? "priorities" : (restoredScreen ?? "welcome");
}

export function showFirstLaunchAtHome(authed: boolean | null, oauthReturn: boolean) {
  return authed === false && !oauthReturn;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    onboardingEntry?: "replay";
  }
}
