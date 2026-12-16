import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readReturningOnboarding } from "./returning-onboarding";
import { ONBOARDING_REVIEW_PROFILES } from "./onboarding-review-profiles";

test("fresh-browser completed account restores server selections and skips onboarding", async () => {
  const preferences = {
    ...ONBOARDING_REVIEW_PROFILES.A,
    onboardingCompletedAt: "2026-10-01T10:00:00Z",
  };
  const state = await readReturningOnboarding(async () => preferences);
  expect(state.completed).toBe(true);
  expect(state.preferences).toEqual(preferences);
});
test("partial and missing server preferences cannot be treated as completed", async () => {
  const partial = { ...ONBOARDING_REVIEW_PROFILES.A, onboardingCompletedAt: null };
  expect(await readReturningOnboarding(async () => partial)).toEqual({
    completed: false,
    preferences: partial,
  });
  expect(await readReturningOnboarding(async () => null)).toEqual({
    completed: false,
    preferences: null,
  });
});
test("failed server read never falls back to a local completed flag", async () => {
  await expect(
    readReturningOnboarding(async () => {
      throw Error("PREFERENCES_UNAVAILABLE");
    }),
  ).rejects.toThrow("PREFERENCES_UNAVAILABLE");
});
test("all-platform authenticated guard and welcome entry use server onboarding path", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  expect(read("../routes/_authenticated/route.tsx")).toContain(
    "readReturningOnboarding(getMyJourneyPreferences)",
  );
  expect(read("../components/onboarding/OnboardingIntroduction.tsx")).toContain(
    'href="/auth?authIntent=onboarding"',
  );
  expect(read("../components/onboarding/OnboardingExperience.tsx")).toContain(
    "existing: existingPreferences?.onboardingCompletedAt",
  );
});
