import { describe, expect, test } from "bun:test";

import {
  ILLUSTRATIVE_DEMO_JOURNEY,
  demoJourneySchema,
  journeySketchDescription,
} from "./journey-sketch";
import type { OnboardingPreferences } from "./onboarding-domain";
import {
  ONBOARDING_SCREENS,
  demoDefaultsFromPreferences,
  drivingStyleCopy,
  journeySketchTimings,
  nextOnboardingScreen,
  onboardingContinuationState,
  onboardingPreviewAvailable,
  toggleBoundedSelection,
  updateOnboardingSelection,
} from "./onboarding-experience";

function preferences(): OnboardingPreferences {
  return {
    onboardingVersion: 1,
    onboardingCompletedAt: null,
    drivingPriorities: ["great_driving_roads", "peace_and_quiet"],
    preferredThemes: ["Forest", "Historic"],
    preferredMoods: ["Peaceful"],
    preferredExtraTime: 45,
    journeyOccasions: ["road_trips"],
    travelCompanions: [],
    detourPriorities: ["beautiful_road"],
  };
}

describe("onboarding visual experience", () => {
  test("uses a deterministic, bounded screen sequence", () => {
    expect(ONBOARDING_SCREENS[0]).toBe("welcome");
    expect(nextOnboardingScreen("welcome")).toBe("idea");
    expect(nextOnboardingScreen("unlock_preview")).toBe("unlock_preview");
  });

  test("enforces question selection limits without displacing prior choices", () => {
    expect(toggleBoundedSelection(["a"], "b", 2)).toEqual(["a", "b"]);
    expect(toggleBoundedSelection(["a", "b"], "c", 2)).toEqual(["a", "b"]);
    expect(toggleBoundedSelection(["a", "b"], "a", 2)).toEqual(["b"]);
  });

  test("replaces a prior single-select value atomically", () => {
    expect(updateOnboardingSelection([30], 60, 1)).toEqual([60]);
    expect(updateOnboardingSelection([60], 60, 1)).toEqual([]);
  });

  test("builds a deterministic profile only from selected preferences", () => {
    expect(drivingStyleCopy(preferences())).toBe(
      "You'd trade a little time for peaceful journeys, forest scenery and roads that feel good to drive.",
    );
    expect(
      drivingStyleCopy({
        ...preferences(),
        preferredThemes: [],
        preferredMoods: [],
        drivingPriorities: [],
      }),
    ).toBe("You'd give the journey a little more time to find a drive worth taking.");
  });

  test("maps the questionnaire into the static demo without a provider result", () => {
    expect(demoDefaultsFromPreferences(preferences())).toEqual({
      mood: "Peaceful",
      theme: "Forest",
      extraMinutes: 45,
    });
    expect(demoJourneySchema.safeParse(ILLUSTRATIVE_DEMO_JOURNEY).success).toBe(true);
    expect(ILLUSTRATIVE_DEMO_JOURNEY).toMatchObject({
      illustrative: true,
      fastestMinutes: 62,
      scenikMinutes: 87,
      extraMinutes: 25,
    });
  });

  test("collapses sketch timing for reduced motion and keeps production guarded", () => {
    expect(journeySketchTimings(true)).toEqual([0, 0, 0, 0, 0]);
    expect(journeySketchTimings(false).at(-1)).toBeGreaterThanOrEqual(4_000);
    expect(onboardingPreviewAvailable(false)).toBe(true);
    expect(onboardingPreviewAvailable(true)).toBe(true);
  });

  test("names both illustrative routes and exposes one concise comparison", () => {
    expect(journeySketchDescription("Forest", "Adventurous", 30)).toBe(
      "Comparison between the fastest route and a Scenik route shaped around Forest, Adventurous driving and 30 extra minutes.",
    );
  });

  test("requires a valid persisted handoff before exposing the ready state", () => {
    expect(onboardingContinuationState("applied")).toBe("ready");
    expect(onboardingContinuationState("kept_existing")).toBe("ready");
    expect(onboardingContinuationState("no_draft")).toBe("restart");
    expect(onboardingContinuationState("invalid_owner")).toBe("blocked");
    expect(onboardingContinuationState("owner_mismatch")).toBe("blocked");
  });
});
