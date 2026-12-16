import { describe, expect, test } from "bun:test";
import { nextRetakeScreen, retakePreferenceColumns } from "./retake-preferences";
import { nextOnboardingScreen } from "./onboarding-experience";
import { initialPlannerDefaults, onboardingPlannerDefaults } from "./planner-defaults";
import { showFirstLaunchAtHome } from "./onboarding-welcome";
import type { OnboardingPreferences } from "./onboarding-domain";
const preferences: OnboardingPreferences = {
  onboardingVersion: 1,
  onboardingCompletedAt: null,
  drivingPriorities: [],
  preferredThemes: ["Forest"],
  preferredMoods: ["Peaceful"],
  preferredExtraTime: 45,
  journeyOccasions: [],
  travelCompanions: [],
  detourPriorities: [],
};
const read = (path: string) => Bun.file(`${process.cwd()}/${path}`).text();
describe("authenticated preference retake boundaries", () => {
  test("existing accounts retain ordinary Home launch", () => {
    expect(showFirstLaunchAtHome(true, false)).toBe(false);
  });
  test("retake skips authentication but normal first launch retains it", () => {
    expect(nextRetakeScreen("narration_preview")).toBe("ready");
    expect(nextOnboardingScreen("ready")).toBe("account");
    expect(nextRetakeScreen("ready")).toBe("unlock_preview");
  });
  test("validated write contains only the preference columns", () => {
    const columns = retakePreferenceColumns({
      expectedOwnerId: "A",
      verifiedOwnerId: "A",
      preferences,
    });
    expect(Object.keys(columns).sort()).toEqual([
      "detour_priorities",
      "driving_priorities",
      "food_subtype",
      "journey_occasions",
      "preferred_discover",
      "preferred_extra_time",
      "preferred_moods",
      "preferred_themes",
      "travel_companions",
    ]);
    expect(columns.preferred_extra_time).toBe(45);
    expect(() =>
      retakePreferenceColumns({
        expectedOwnerId: "A",
        verifiedOwnerId: "A",
        preferences: {
          ...preferences,
          preferredExtraTime: 999,
        } as unknown as OnboardingPreferences,
      }),
    ).toThrow();
  });
  test("A draft cannot be submitted under B or a missing owner", () => {
    for (const expectedOwnerId of ["A", ""])
      expect(() =>
        retakePreferenceColumns({
          expectedOwnerId,
          verifiedOwnerId: "B",
          preferences,
        }),
      ).toThrow("PREFERENCE_OWNER_CHANGED");
  });
  test("updated account defaults affect fresh plans, never active edits or another owner", () => {
    const account = {
      ownerId: "A",
      defaults: onboardingPlannerDefaults(preferences),
    };
    expect(initialPlannerDefaults({ ownerId: "A", account }).requestedExtraMinutes).toBe(45);
    const session = {
      moods: ["Joyful"],
      themes: ["Coastal"],
      requestedExtraMinutes: 10,
    };
    expect(initialPlannerDefaults({ ownerId: "A", account, session })).toBe(session);
    expect(initialPlannerDefaults({ ownerId: "B", account }).moods).toEqual([]);
  });
  test("entry is protected, owner keyed, and cancellation returns to Settings", async () => {
    const settings = await read("src/routes/_authenticated/settings.tsx");
    const route = await read("src/routes/_authenticated/retake-preferences.tsx");
    expect(settings).toContain('to="/retake-preferences"');
    expect(settings).toContain("Retake preferences");
    expect(route).toContain('createFileRoute("/_authenticated/retake-preferences")');
    expect(route).toContain("key={user.id}");
    expect(route).toContain('cancel: () => void navigate({ to: "/settings" })');
    expect(route).not.toMatch(
      /clearPlanner|signOut|purchase|restorePurchases|resetPassword|\bfetch\(/,
    );
  });
  test("server preserves first-launch metadata and writes through authenticated owner", async () => {
    const source = (await read("src/lib/onboarding.functions.ts")).split(
      "export const saveRetakenJourneyPreferences",
    )[1];
    expect(source).toContain(".middleware([requireSupabaseAuth])");
    expect(source).toContain("verifiedOwnerId: context.userId");
    expect(source).toContain('.eq("user_id", context.userId)');
    expect(source.indexOf("retakePreferenceColumns")).toBeLessThan(source.indexOf(".update("));
    const update = source.split(".update(")[1].split(".eq(")[0];
    expect(update).not.toMatch(/onboarding_version|onboarding_completed_at/);
    expect(source).not.toMatch(/subscription|entitlement|auth\.|service_role/);
  });
});

test("mounted replay prefill, cancel, complete, duplicate-submit and side-effect isolation", async () => {
  const { spawnSync } = await import("node:child_process");
  const result = spawnSync(
    process.execPath,
    ["run", `${process.cwd()}/src/lib/retake-preferences.fixture.tsx`],
    { cwd: process.cwd(), encoding: "utf8", timeout: 20000 },
  );
  expect(result.stdout + result.stderr).toContain("Mounted retake acceptance PASS");
  expect(result.status).toBe(0);
});
