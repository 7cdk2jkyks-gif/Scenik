import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ComputedDirections, NavStep } from "./google-maps.server";
import {
  normalizeVisibleCategories,
  SCENIC_CATEGORY_WEIGHTS,
  scoreScenicRoute,
} from "./scenic-score";
import { safeMetricFingerprint } from "./scoring-fingerprint";

function step(distanceMeters: number, maneuver = "straight"): NavStep {
  return {
    instruction: "Continue",
    maneuver,
    distance: "",
    duration: "",
    distanceMeters,
    durationSeconds: 60,
  };
}

function directions(
  distanceMeters: number,
  durationSeconds: number,
  steps: NavStep[],
): ComputedDirections {
  return {
    encodedPolyline: `synthetic-${distanceMeters}-${steps.length}`,
    distance: "",
    duration: "",
    distanceMeters,
    durationSeconds,
    steps,
  };
}

const baseInput = {
  start: { lat: 51.5, lng: -0.12 },
  end: { lat: 51.58, lng: -0.12 },
  mood: "Peaceful",
  theme: "Countryside",
  extraMinutes: 10,
  stopCount: 0,
};

describe("scoreScenicRoute input sensitivity", () => {
  const direct = directions(9_200, 900, [step(4_600), step(4_600)]);
  const varied = directions(12_800, 1_200, [
    step(300, "turn-left"),
    step(900, "turn-right"),
    step(2_600, "turn-left"),
    step(9_000),
  ]);

  it("changes a geometry category when route metrics change", () => {
    const first = scoreScenicRoute({ ...baseInput, directions: direct });
    const second = scoreScenicRoute({ ...baseInput, directions: varied });
    assert.notDeepEqual(
      [first.breakdown.natural_beauty, first.breakdown.road_character, first.breakdown.diversity],
      [
        second.breakdown.natural_beauty,
        second.breakdown.road_character,
        second.breakdown.diversity,
      ],
    );
  });

  it("publishes all six categories on a 0–10 scale with weights totalling 100", () => {
    const result = scoreScenicRoute({ ...baseInput, directions: varied });
    const categories = [
      result.breakdown.natural_beauty,
      result.breakdown.points_of_interest,
      result.breakdown.mood_match,
      result.breakdown.road_character,
      result.breakdown.theme_match,
      result.breakdown.diversity,
    ];
    assert.ok(categories.every((value) => value >= 0 && value <= 10));
    assert.ok(result.total >= 0 && result.total <= 100);
    assert.equal(
      Object.values(SCENIC_CATEGORY_WEIGHTS).reduce((sum, weight) => sum + weight, 0),
      100,
    );
  });

  it("normalizes legacy category maxima safely", () => {
    assert.deepEqual(
      normalizeVisibleCategories(
        {
          natural_beauty: 25,
          points_of_interest: 10,
          mood_match: 5,
          road_character: 20,
          theme_match: 7.5,
          diversity: 10,
        },
        "legacy",
      ),
      {
        natural_beauty: 10,
        points_of_interest: 5,
        mood_match: 5,
        road_character: 10,
        theme_match: 5,
        diversity: 10,
      },
    );
  });

  it("does not award extra Mood Match for an additional unsupported mood", () => {
    const one = scoreScenicRoute({ ...baseInput, directions: direct });
    const two = scoreScenicRoute({ ...baseInput, mood: "Peaceful, Relaxed", directions: direct });
    assert.equal(one.breakdown.mood_match, two.breakdown.mood_match);
  });

  it("does not award Theme Match just for selecting another theme", () => {
    const one = scoreScenicRoute({ ...baseInput, directions: direct });
    const two = scoreScenicRoute({
      ...baseInput,
      theme: "Countryside, Villages",
      directions: direct,
    });
    assert.equal(one.breakdown.theme_match, two.breakdown.theme_match);
  });

  it("scores each candidate from its own geometry", () => {
    const first = scoreScenicRoute({ ...baseInput, directions: direct });
    const second = scoreScenicRoute({ ...baseInput, directions: varied });
    assert.notEqual(first.total, second.total);
  });

  it("produces distinct fingerprints for distinct scoring inputs", () => {
    const first = safeMetricFingerprint([0, 900, 9_200, 2, 1, 1, 10, 0]);
    const second = safeMetricFingerprint([1, 1_200, 12_800, 4, 1, 1, 10, 0]);
    assert.notEqual(first, second);
  });

  it("remains deterministic for identical inputs", () => {
    const first = scoreScenicRoute({ ...baseInput, directions: direct });
    const second = scoreScenicRoute({ ...baseInput, directions: direct });
    assert.deepEqual(first, second);
  });

  it("treats unknown, whitespace and hostile preference values exactly like no preference", () => {
    const none = scoreScenicRoute({ ...baseInput, mood: "", theme: "", directions: direct });
    for (const preferences of [
      { mood: "malformed", theme: "" },
      { mood: "  , unknown ", theme: "not-a-theme, " },
      { mood: { hostile: true }, theme: Number.NaN },
    ]) {
      const actual = scoreScenicRoute({
        ...baseInput,
        ...(preferences as unknown as { mood: string; theme: string }),
        directions: direct,
      });
      assert.deepEqual(actual, none);
    }
  });

  it("canonicalizes mixed and differently-cased valid scorer preferences", () => {
    const valid = scoreScenicRoute({
      ...baseInput,
      mood: "Peaceful",
      theme: "Forest",
      directions: direct,
    });
    const mixed = scoreScenicRoute({
      ...baseInput,
      mood: "unknown, peaceful",
      theme: "FOREST, malformed",
      directions: direct,
    });
    assert.deepEqual(mixed, valid);
  });

  it("does not fabricate evidence support for a known search-neutral mood", () => {
    const evidence = {
      natural: 9,
      historic: 9,
      cultural: 9,
      coastal: 9,
      viewpoint: 9,
      wildlife: 9,
      food: 9,
      otherPoi: 9,
    };
    const withoutEvidence = scoreScenicRoute({
      ...baseInput,
      mood: "Joyful",
      theme: "",
      directions: direct,
    });
    const withEvidence = scoreScenicRoute({
      ...baseInput,
      mood: "Joyful",
      theme: "",
      directions: direct,
      evidence,
    });
    assert.equal(withEvidence.breakdown.mood_match, withoutEvidence.breakdown.mood_match);
  });
});
