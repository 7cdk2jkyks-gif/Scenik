import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  onboardingPreferencesSchema,
  savePreAuthOnboardingDraft,
  handoffPreAuthOnboardingDraft,
} from "./onboarding-domain";
import { demoDefaultsFromPreferences, drivingStyleCopy } from "./onboarding-experience";
import { initialPlannerDefaults } from "./planner-defaults";
import { onboardingPlannerDefaults } from "./planner-defaults";
import { clearPlannerSession, readPlannerSession } from "./planner-session";
import { normalizeJourneyPreferences } from "./journey-mode";
import { preferenceSearchTypes, canonicalEvidenceSupportCounts } from "./journey-preferences";
import { scoreScenicRoute } from "./scenic-score";
import { selectRouteCandidate } from "./route-selection";
import {
  selectJourneyDiscoveries,
  buildDiscoveryNarration,
  type JourneyTimelineEvent,
} from "./journey-timeline";

const common = {
  onboardingVersion: 1,
  onboardingCompletedAt: null,
  preferredExtraTime: 30,
};
const profiles = [
  onboardingPreferencesSchema.parse({
    ...common,
    preferredMoods: ["Peaceful"],
    preferredThemes: ["Forest"],
    drivingPriorities: ["beautiful_scenery"],
    detourPriorities: ["hidden_place", "peace_and_quiet"],
    journeyOccasions: ["weekend_drives"],
    travelCompanions: ["partner"],
  }),
  onboardingPreferencesSchema.parse({
    ...common,
    preferredExtraTime: 60,
    preferredMoods: ["Adventurous"],
    preferredThemes: ["Coastal"],
    drivingPriorities: ["great_driving_roads"],
    detourPriorities: ["incredible_view"],
    journeyOccasions: ["everyday_journeys"],
    travelCompanions: ["just_me"],
  }),
];
const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const evidence = {
  natural: 3,
  historic: 1,
  cultural: 0,
  coastal: 1,
  viewpoint: 2,
  wildlife: 0,
  food: 0,
  otherPoi: 0,
};
const timeline: JourneyTimelineEvent[] = [
  "Forest",
  "Coastal",
  "Historic",
  "Viewpoint",
  "Park",
  "Museum",
].map((category, i) => ({
  identity: `fixture-${i}`,
  atSeconds: 300 + i * 400,
  name: `Verified fixture ${i}`,
  hasVerifiedDisplayName: true,
  category,
  description: "Synthetic verified evidence",
  distanceToRouteMeters: 100,
}));
function layers(preferences: { mood: string; theme: string; extraMinutes: number }) {
  const intent = {
    moods: preferences.mood.split(",").filter(Boolean),
    themes: preferences.theme.split(",").filter(Boolean),
  };
  const scoreInput = {
    start: { lat: 51, lng: 0 },
    end: { lat: 51.1, lng: 0 },
    ...preferences,
    stopCount: 0,
    evidence,
  };
  const candidates = [0, 1].map((originalIndex) => {
    const directions = {
      encodedPolyline: `fixture-${originalIndex}`,
      distance: "",
      duration: "",
      distanceMeters: 12000 + originalIndex * 5000,
      durationSeconds: 1200 + originalIndex * 900,
      steps: [],
    };
    const scoreResult = scoreScenicRoute({ ...scoreInput, directions });
    return { originalIndex, directions, scoreResult, score: scoreResult.total, evidence };
  });
  const discoveries = selectJourneyDiscoveries(timeline, 3600, 30000, intent);
  return {
    request: preferences,
    search: preferenceSearchTypes(intent),
    scoreInputs: scoreInput,
    scores: candidates.map((c) => c.scoreResult),
    ranking: selectRouteCandidate(candidates, preferences.extraMinutes),
    discoveries,
    narration: buildDiscoveryNarration(discoveries, 3600),
  };
}

describe("onboarding personalisation handoff and retained audit contracts", () => {
  test("contrasting owner-bound persisted drafts now seed distinct fresh planner requests", async () => {
    clearPlannerSession();
    const requests = [];
    for (const [index, preferences] of profiles.entries()) {
      const values = new Map<string, string>();
      const storage = {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => {
          values.set(k, v);
        },
        removeItem: (k: string) => {
          values.delete(k);
        },
      };
      expect(savePreAuthOnboardingDraft(storage, preferences)).toBe(true);
      const ownerId = `${index + 1}1111111-1111-4111-8111-111111111111`;
      const persisted: unknown[] = [];
      expect(
        await handoffPreAuthOnboardingDraft({
          storage,
          authenticatedUserId: ownerId,
          existing: null,
          persist: async (record) => {
            persisted.push(record.preferences);
          },
        }),
      ).toBe("applied");
      expect(persisted).toEqual([preferences]);
      const session = readPlannerSession(ownerId);
      expect(session).toBeNull();
      const defaults = initialPlannerDefaults({
        ownerId,
        session: session?.planner,
        account: { ownerId, defaults: onboardingPlannerDefaults(persisted[0]) },
      });
      requests.push(
        normalizeJourneyPreferences({
          mood: defaults.moods.join(", "),
          theme: defaults.themes.join(", "),
          extraMinutes: defaults.requestedExtraMinutes,
        }),
      );
    }
    // These expressions mirror the actual PlanPage defaults; assert the source boundary too.
    const planner = source("../routes/_authenticated/plan.tsx");
    expect(planner).toContain("initialDefaults.moods");
    expect(planner).toContain("initialDefaults.themes");
    expect(planner).toContain("initialDefaults.requestedExtraMinutes");
    expect(planner).toContain("readAccount: () => getMyPlannerDefaults()");
    expect(planner).not.toContain("getMyJourneyPreferences");
    for (const file of ["./routes.functions.ts", "./scenic-journey-engine.server.ts"]) {
      expect(source(file)).not.toContain('from("journey_preferences")');
    }
    expect(requests[0]).not.toEqual(requests[1]);
    expect(layers(requests[0]).request).not.toEqual(layers(requests[1]).request);
  });

  test("onboarding effects are summary/demo; manual planner preferences have real evidence/score effects", () => {
    expect(demoDefaultsFromPreferences(profiles[0])).not.toEqual(
      demoDefaultsFromPreferences(profiles[1]),
    );
    expect(drivingStyleCopy(profiles[0])).not.toEqual(drivingStyleCopy(profiles[1]));
    const intents = profiles.map((p) => ({ moods: p.preferredMoods, themes: p.preferredThemes }));
    expect(preferenceSearchTypes(intents[0])).not.toEqual(preferenceSearchTypes(intents[1]));
    expect(canonicalEvidenceSupportCounts({ evidence, ...intents[0] })).not.toEqual(
      canonicalEvidenceSupportCounts({ evidence, ...intents[1] }),
    );
    const results = profiles.map((p) => layers(demoDefaultsFromPreferences(p)));
    expect(results[0].scores).not.toEqual(results[1].scores);
    // This explicit application is a control experiment, not a claimed production handoff.
    const onboarding = source("../components/onboarding/OnboardingExperience.tsx");
    expect(onboarding).not.toContain("planScenicRoute");
    expect(onboarding).toContain("illustrativeJourney(preferences)");
    expect(onboarding).not.toContain("Woodland & Heritage Escape");
    expect(source("./routes.functions.ts")).toContain("return { themes: [] as string[] };");
  });

  test("profile-only answers do not enter current demo defaults or generation/narration inputs", () => {
    const changed = {
      ...profiles[0],
      detourPriorities: profiles[1].detourPriorities,
      journeyOccasions: profiles[1].journeyOccasions,
      travelCompanions: profiles[1].travelCompanions,
    };
    expect(demoDefaultsFromPreferences(changed)).toEqual(demoDefaultsFromPreferences(profiles[0]));
    expect(drivingStyleCopy(changed)).toEqual(drivingStyleCopy(profiles[0]));
    for (const field of [
      "drivingPriorities",
      "detourPriorities",
      "journeyOccasions",
      "travelCompanions",
    ]) {
      for (const file of ["./routes.functions.ts", "./scenic-journey-engine.server.ts"]) {
        expect(source(file)).not.toContain(field);
      }
      expect(source("./premium-speech.functions.ts")).not.toContain(field);
    }
  });
});
