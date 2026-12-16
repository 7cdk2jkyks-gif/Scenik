import { expect, test } from "bun:test";
import {
  SCENIK_MOODS,
  SCENIK_THEMES,
  SCENIK_DISCOVER,
  canonicalPreferenceModel,
  canonicalEvidenceSupportCounts,
  preferenceSearchTypes,
  canonicalMoods,
} from "./journey-preferences";
import { SurpriseInput, rankDestinations } from "./surprise";
import { worthwhileFood, discoveryCandidateFilter } from "./discovery-preferences";
import { onboardingPlannerDefaults } from "./planner-defaults";
import { onboardingPreferencesSchema } from "./onboarding-domain";
import { scoreScenicRoute } from "./scenic-score";
import type { NearbyScenicPlace, ComputedDirections } from "./google-maps.server";

test("exact ordered 8/8/8 taxonomy", () => {
  expect(SCENIK_MOODS).toEqual([
    "Peaceful",
    "Adventurous",
    "Romantic",
    "Curious",
    "Joyful",
    "Reflective",
    "Energetic",
    "Cosy",
  ]);
  expect(SCENIK_THEMES).toEqual([
    "Coastal",
    "Mountain",
    "Forest",
    "Countryside",
    "Historic",
    "Villages",
    "Lakes & rivers",
    "Open landscapes",
  ]);
  expect(SCENIK_DISCOVER).toEqual([
    "Food & drink",
    "Wildlife",
    "Waterfalls",
    "Viewpoints",
    "Dog friendly",
    "Castles & ruins",
    "Arts & culture",
    "Stargazing",
  ]);
});
test("limits, legacy removal and unambiguous Foodie conversion", () => {
  expect(
    canonicalPreferenceModel({
      moods: ["Inspired", "Peaceful", "Curious", "Romantic"],
      themes: ["Foodie", "Forest", "Coastal", "Mountain"],
    }),
  ).toEqual({
    moods: ["Peaceful", "Curious"],
    themes: ["Forest", "Coastal"],
    discover: "Food & drink",
    foodSubtype: "You choose",
  });
  expect(canonicalPreferenceModel({ discover: ["Wildlife", "Viewpoints"] })).toEqual({
    moods: [],
    themes: [],
    discover: null,
    foodSubtype: null,
  });
  expect(canonicalMoods(["Inspired", "Relaxed", "Nostalgic"])).toEqual([]);
});
test("Surprise nullable category is exclusive with explicit values; max 180 in five-minute steps", () => {
  const base = {
    request_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    origin: "Oxford",
    mood: null,
    theme: null,
  };
  expect(
    SurpriseInput.parse({
      ...base,
      requested_drive_minutes: 180,
      mood: "Peaceful, Curious",
      theme: "Forest, Coastal",
    }).mood,
  ).toBe("Peaceful, Curious");
  for (const fields of [
    { mood: "Peaceful, Curious, Romantic" },
    { theme: "Forest, Coastal, Mountain" },
    { mood: "You choose, Peaceful" },
    { discover: ["Wildlife", "Viewpoints"] },
    { requested_drive_minutes: 185 },
    { requested_drive_minutes: 179 },
  ])
    expect(
      SurpriseInput.safeParse({ ...base, requested_drive_minutes: 180, ...fields }).success,
    ).toBe(false);
});
test("food subtype is neutral by default and cleared when food is deselected", () => {
  expect(canonicalPreferenceModel({ discover: "Food & drink" }).foodSubtype).toBe("You choose");
  expect(
    canonicalPreferenceModel({ discover: "Wildlife", foodSubtype: "Country pub" }).foodSubtype,
  ).toBeNull();
});
test("category evidence uses best matching selection, never doubles, and removed values earn none", () => {
  const evidence = {
    natural: 2,
    historic: 3,
    cultural: 1,
    coastal: 1,
    viewpoint: 2,
    wildlife: 1,
    food: 4,
    otherPoi: 2,
  };
  const a = canonicalEvidenceSupportCounts({ evidence, moods: ["Peaceful"], themes: ["Forest"] });
  const b = canonicalEvidenceSupportCounts({
    evidence,
    moods: ["Romantic"],
    themes: ["Countryside"],
  });
  expect(
    canonicalEvidenceSupportCounts({
      evidence,
      moods: ["Peaceful", "Romantic"],
      themes: ["Forest", "Countryside"],
    }),
  ).toEqual({ natural: 2, mood: Math.max(a.mood, b.mood), theme: Math.max(a.theme, b.theme) });
  expect(
    canonicalEvidenceSupportCounts({ evidence, moods: ["Inspired"], themes: ["Foodie"] }),
  ).toEqual({ natural: 2, mood: 0, theme: 0 });
});
test("retained single preferences preserve search types and scoring contributions", () => {
  expect(preferenceSearchTypes({ moods: ["Peaceful"], themes: ["Forest"] })).toEqual({
    moodTypes: ["park", "garden", "nature_preserve"],
    themeTypes: ["woods", "nature_preserve", "national_park", "state_park"],
    preferenceTypes: ["woods", "nature_preserve", "national_park", "state_park", "park", "garden"],
  });
  const evidence = {
    natural: 2,
    historic: 3,
    cultural: 1,
    coastal: 1,
    viewpoint: 2,
    wildlife: 1,
    food: 4,
    otherPoi: 2,
  };
  expect(
    canonicalEvidenceSupportCounts({ evidence, moods: ["Peaceful"], themes: ["Forest"] }),
  ).toEqual({ natural: 2, mood: 4.2, theme: 2 });
  const base = {
    start: { lat: 51, lng: 0 },
    end: { lat: 51.1, lng: 0.1 },
    extraMinutes: 30,
    stopCount: 0,
    directions: {
      distanceMeters: 20000,
      durationSeconds: 1800,
      steps: [],
    } as unknown as ComputedDirections,
    evidence,
  };
  expect(scoreScenicRoute({ ...base, mood: "Inspired", theme: "Foodie" })).toEqual(
    scoreScenicRoute({ ...base, mood: "", theme: "" }),
  );
});
test("food needs quality evidence; Plan pool admits at most one while retaining scenic places", () => {
  const p = {
    id: "a",
    displayName: "River Cafe",
    lat: 51,
    lng: 0,
    primaryType: "cafe",
    types: ["cafe"],
    rating: 4.5,
    userRatingCount: 60,
  } as NearbyScenicPlace;
  expect(worthwhileFood(p, "Coffee & cake")).toBe(true);
  expect(worthwhileFood({ ...p, rating: 3.8 }, "Coffee & cake")).toBe(false);
  expect(worthwhileFood({ ...p, userRatingCount: 1 }, "Coffee & cake")).toBe(false);
  const filter = discoveryCandidateFilter("Food & drink", "Coffee & cake");
  const scenic = { ...p, id: "park", primaryType: "park", types: ["park"] };
  expect(
    filter([p, { ...p, id: "b" }, scenic])
      .map((p) => p.id)
      .sort(),
  ).toEqual(["a", "park"]);
  expect(
    filter([{ ...p, id: "b" }, p, scenic])
      .map((p) => p.id)
      .sort(),
  ).toEqual(["a", "park"]);
});
test("onboarding selection caps and fresh editable defaults include Discover", () => {
  const p = {
    onboardingVersion: 1,
    onboardingCompletedAt: null,
    drivingPriorities: [],
    preferredMoods: ["Peaceful", "Curious"],
    preferredThemes: ["Forest", "Coastal"],
    preferredDiscover: "Food & drink",
    foodSubtype: "Local food",
    preferredExtraTime: 30,
    journeyOccasions: [],
    travelCompanions: [],
    detourPriorities: [],
  };
  expect(onboardingPreferencesSchema.safeParse(p).success).toBe(true);
  expect(
    onboardingPreferencesSchema.safeParse({
      ...p,
      preferredMoods: ["Peaceful", "Curious", "Joyful"],
    }).success,
  ).toBe(false);
  expect(onboardingPlannerDefaults(p)).toEqual({
    moods: ["Peaceful", "Curious"],
    themes: ["Forest", "Coastal"],
    discover: "Food & drink",
    foodSubtype: "Local food",
    requestedExtraMinutes: 30,
  });
});

test("explicit Discover categories are eligible without masquerading as a Theme", () => {
  const park = {
    id: "dog-park",
    displayName: "Riverside dog park",
    lat: 51,
    lng: 0,
    primaryType: "dog_park",
    types: ["dog_park"],
    rating: 4.6,
    userRatingCount: 50,
  } as NearbyScenicPlace;
  expect(
    rankDestinations(
      [park],
      {
        origin: "Oxford",
        requested_drive_minutes: 60,
        mood: null,
        theme: null,
        discover: "Dog friendly",
        foodSubtype: null,
      },
      [],
    ).map((p) => p.id),
  ).toEqual(["dog-park"]);
});
