import type { OnboardingPreferences } from "./onboarding-domain";

/** Read only owner-authenticated server preferences; browser drafts are not completion authority. */
export async function readReturningOnboarding(read: () => Promise<OnboardingPreferences | null>) {
  const preferences = await read();
  return { completed: Boolean(preferences?.onboardingCompletedAt), preferences };
}
