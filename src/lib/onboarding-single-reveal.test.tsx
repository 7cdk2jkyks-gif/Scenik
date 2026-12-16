import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PersonalizationLoading,
  ProfileReveal,
  SCENIK_DRAWING_PATH,
} from "../components/onboarding/PersonalizedJourney";
import { illustrativeJourney } from "./illustrative-journey";
import { ONBOARDING_REVIEW_PROFILES } from "./onboarding-review-profiles";
import { nextOnboardingScreen, currentOnboardingScreen } from "./onboarding-experience";

test("one final reveal replaces obsolete intermediate screens and preserves auth step", () => {
  expect(nextOnboardingScreen("profile_building")).toBe("ready");
  expect(nextOnboardingScreen("ready")).toBe("account");
  expect(nextOnboardingScreen("account")).toBe("unlock_preview");
  for (const old of ["journey_sketch", "demo_result", "narration_preview"] as const)
    expect(currentOnboardingScreen(old)).toBe("ready");
});
test("pen traces the identical orange path; reduced motion has no motion element", () => {
  const j = illustrativeJourney(ONBOARDING_REVIEW_PROFILES.A);
  const moving = renderToStaticMarkup(<PersonalizationLoading journey={j} reducedMotion={false} />);
  expect(moving).toContain(`path="${SCENIK_DRAWING_PATH}"`);
  expect(moving).toContain(`d="${SCENIK_DRAWING_PATH}"`);
  expect(moving).not.toContain("illustration-fastest");
  const still = renderToStaticMarkup(<PersonalizationLoading journey={j} reducedMotion />);
  expect(still).not.toContain("animateMotion");
  expect(still).toContain("motion-still");
});
test("final reveal celebrates personalized content with no instructional diagram", () => {
  const discoveries = new Set<string>();
  for (const p of Object.values(ONBOARDING_REVIEW_PROFILES)) {
    const j = illustrativeJourney(p);
    discoveries.add(j.detourPlace);
    const html = renderToStaticMarkup(<ProfileReveal journey={j} />);
    expect(html).not.toMatch(
      /<figure|<svg|Fastest route|Destination|Worth the detour|Your Scenik route/,
    );
    expect(html).toContain(j.title);
    expect(html).toContain(j.summary);
  }
  expect(discoveries.size).toBe(3);
});
