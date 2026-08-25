import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalEvidenceSupportCounts,
  canonicalMoods,
  canonicalThemes,
  MOOD_PREFERENCES,
  preferenceSearchTypes,
  preferenceFirstSearchAllocation,
  SCENIK_MOODS,
  SCENIK_THEMES,
  THEME_PREFERENCES,
} from "./journey-preferences";

describe("canonical journey preferences", () => {
  it("covers every UI mood and theme with stable case-insensitive canonical values", () => {
    assert.deepEqual(Object.keys(MOOD_PREFERENCES), [...SCENIK_MOODS]);
    assert.deepEqual(Object.keys(THEME_PREFERENCES), [...SCENIK_THEMES]);
    for (const mood of SCENIK_MOODS) assert.deepEqual(canonicalMoods([mood.toLowerCase()]), [mood]);
    for (const theme of SCENIK_THEMES)
      assert.deepEqual(canonicalThemes([theme.toLowerCase()]), [theme]);
  });

  it("marks unsupported subjective moods search-neutral without fabricated support", () => {
    for (const mood of ["Joyful", "Playful", "Cosy", "Spontaneous", "Focused"] as const) {
      assert.equal(MOOD_PREFERENCES[mood].searchNeutral, true);
      assert.deepEqual(MOOD_PREFERENCES[mood].searchTypes, []);
      assert.equal(
        canonicalEvidenceSupportCounts({
          evidence: {
            natural: 9,
            historic: 9,
            cultural: 9,
            coastal: 9,
            viewpoint: 9,
            wildlife: 9,
            food: 9,
            otherPoi: 9,
          },
          moods: [mood],
          themes: [],
        }).mood,
        0,
      );
    }
  });

  it("keeps generic scenic types separate from canonical preference types", () => {
    const forestAdventure = preferenceSearchTypes({
      moods: ["Adventurous"],
      themes: ["Forest"],
    });
    assert.deepEqual(forestAdventure.themeTypes, [
      "woods",
      "nature_preserve",
      "national_park",
      "state_park",
    ]);
    assert.deepEqual(forestAdventure.moodTypes, ["hiking_area", "scenic_spot", "national_park"]);
    assert.deepEqual(preferenceSearchTypes({ moods: ["Focused"], themes: [] }).preferenceTypes, []);
  });

  it("allocates a bounded preference-first phase and only falls back when insufficient", () => {
    assert.deepEqual(
      preferenceFirstSearchAllocation({ totalSearches: 7, hasPreferenceTypes: true }),
      { preferenceSearches: 4, remainingSearches: 3, useGenericFallback: true },
    );
    assert.equal(
      preferenceFirstSearchAllocation({
        totalSearches: 7,
        hasPreferenceTypes: true,
        preferenceEvidenceFound: 2,
      }).useGenericFallback,
      false,
    );
    assert.deepEqual(
      preferenceFirstSearchAllocation({ totalSearches: 7, hasPreferenceTypes: false }),
      { preferenceSearches: 0, remainingSearches: 7, useGenericFallback: true },
    );
  });
});
