import { describe, expect, test } from "bun:test";

import {
  decideProductEntry,
  handoffPreAuthOnboardingDraft,
  onboardingPreferencesSchema,
  PRE_AUTH_ONBOARDING_KEY,
  readPreAuthOnboardingExperienceDraft,
  readPreAuthOnboardingDraft,
  savePreAuthOnboardingDraft,
  type OnboardingPreferences,
} from "./onboarding-domain";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function preferences(): OnboardingPreferences {
  return {
    onboardingVersion: 1,
    onboardingCompletedAt: "2026-09-06T10:00:00.000Z",
    drivingPriorities: ["beautiful_scenery"],
    preferredThemes: ["Forest", "Historic"],
    preferredMoods: ["Peaceful"],
    preferredExtraTime: 30,
    journeyOccasions: ["weekend_drives"],
    travelCompanions: ["partner"],
    detourPriorities: ["beautiful_road"],
  };
}

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

describe("onboarding architecture", () => {
  test("validates canonical preferences and rejects unknown fields, enums, duplicates and bounds", () => {
    expect(onboardingPreferencesSchema.safeParse(preferences()).success).toBe(true);
    expect(
      onboardingPreferencesSchema.safeParse({ ...preferences(), preferredThemes: ["Volcano"] })
        .success,
    ).toBe(false);
    expect(
      onboardingPreferencesSchema.safeParse({
        ...preferences(),
        preferredMoods: ["Peaceful", "Peaceful"],
      }).success,
    ).toBe(false);
    expect(
      onboardingPreferencesSchema.safeParse({ ...preferences(), preferredExtraTime: 31 }).success,
    ).toBe(false);
    expect(onboardingPreferencesSchema.safeParse({ ...preferences(), age: 34 }).success).toBe(
      false,
    );
  });

  test("round-trips a versioned pre-auth draft without auth material", () => {
    const storage = memoryStorage();
    expect(savePreAuthOnboardingDraft(storage, preferences(), 1_000)).toBe(true);
    expect(storage.getItem(PRE_AUTH_ONBOARDING_KEY)).not.toContain("token");
    expect(readPreAuthOnboardingDraft(storage, 2_000)).toEqual(preferences());
  });

  test("round-trips bounded screen progress and rejects unknown screens", () => {
    const storage = memoryStorage();
    expect(
      savePreAuthOnboardingDraft(storage, preferences(), 1_000, {
        screen: "detours",
        furthestScreenIndex: 6,
      }),
    ).toBe(true);
    expect(readPreAuthOnboardingExperienceDraft(storage, 2_000)).toEqual({
      preferences: preferences(),
      progress: { screen: "detours", furthestScreenIndex: 6 },
    });
    expect(
      savePreAuthOnboardingDraft(storage, preferences(), 1_000, {
        screen: "not-a-real-screen",
        furthestScreenIndex: 1,
      } as never),
    ).toBe(false);
  });

  test("fails closed when browser storage is unavailable", () => {
    const storage = {
      getItem: () => {
        throw new Error("unavailable");
      },
      setItem: () => {
        throw new Error("unavailable");
      },
      removeItem: () => {
        throw new Error("unavailable");
      },
    };
    expect(savePreAuthOnboardingDraft(storage, preferences())).toBe(false);
    expect(readPreAuthOnboardingDraft(storage)).toBeNull();
  });

  test("hands an OAuth-surviving draft to the canonical account then clears it", async () => {
    const storage = memoryStorage();
    savePreAuthOnboardingDraft(storage, preferences(), Date.parse("2026-09-06T09:00:00Z"));
    const persisted: unknown[] = [];
    const result = await handoffPreAuthOnboardingDraft({
      storage,
      authenticatedUserId: A,
      existing: null,
      persist: async (record) => {
        persisted.push(record);
      },
      now: new Date("2026-09-06T10:00:00Z"),
    });
    expect(result).toBe("applied");
    expect(persisted).toEqual([
      expect.objectContaining({ ownerId: A, preferences: preferences() }),
    ]);
    expect(storage.getItem(PRE_AUTH_ONBOARDING_KEY)).toBeNull();
  });

  test("retains the draft when account-bound persistence fails", async () => {
    const storage = memoryStorage();
    savePreAuthOnboardingDraft(storage, preferences());
    await expect(
      handoffPreAuthOnboardingDraft({
        storage,
        authenticatedUserId: A,
        existing: null,
        persist: async () => {
          throw new Error("PREFERENCES_SAVE_FAILED");
        },
      }),
    ).rejects.toThrow("PREFERENCES_SAVE_FAILED");
    expect(readPreAuthOnboardingDraft(storage)).toEqual(preferences());
  });

  test("cleans malformed drafts and never overwrites newer account preferences", async () => {
    const malformed = memoryStorage();
    malformed.setItem(PRE_AUTH_ONBOARDING_KEY, "not-json");
    expect(readPreAuthOnboardingDraft(malformed)).toBeNull();
    expect(malformed.getItem(PRE_AUTH_ONBOARDING_KEY)).toBeNull();

    const storage = memoryStorage();
    savePreAuthOnboardingDraft(storage, preferences());
    let writes = 0;
    expect(
      await handoffPreAuthOnboardingDraft({
        storage,
        authenticatedUserId: A,
        existing: { ownerId: A, updatedAt: new Date().toISOString(), preferences: preferences() },
        persist: async () => void writes++,
      }),
    ).toBe("kept_existing");
    expect(writes).toBe(0);
  });

  test("cleared A draft cannot leak into B and invalid owners cannot claim it", async () => {
    const storage = memoryStorage();
    savePreAuthOnboardingDraft(storage, preferences());
    const owners: string[] = [];
    const persist = async ({ ownerId }: { ownerId: string }) => {
      owners.push(ownerId);
    };
    expect(
      await handoffPreAuthOnboardingDraft({
        storage,
        authenticatedUserId: A,
        existing: null,
        persist,
      }),
    ).toBe("applied");
    expect(
      await handoffPreAuthOnboardingDraft({
        storage,
        authenticatedUserId: B,
        existing: null,
        persist,
      }),
    ).toBe("no_draft");
    expect(owners).toEqual([A]);
  });

  test("rejects an account-store ownership mismatch without consuming the draft", async () => {
    const storage = memoryStorage();
    savePreAuthOnboardingDraft(storage, preferences());
    expect(
      await handoffPreAuthOnboardingDraft({
        storage,
        authenticatedUserId: B,
        existing: { ownerId: A, updatedAt: new Date().toISOString(), preferences: preferences() },
        persist: async () => undefined,
      }),
    ).toBe("owner_mismatch");
    expect(readPreAuthOnboardingDraft(storage)).toEqual(preferences());
  });

  test("models dormant returning-user decisions without changing live routing", () => {
    expect(
      decideProductEntry({
        authenticated: false,
        onboardingCompleted: false,
        hasPreferences: false,
        premiumAuthorized: false,
        returningExistingUser: false,
        futureLaunchModelEnabled: false,
      }),
    ).toBe("show_full_intro");
    expect(
      decideProductEntry({
        authenticated: true,
        onboardingCompleted: false,
        hasPreferences: false,
        premiumAuthorized: false,
        returningExistingUser: true,
        futureLaunchModelEnabled: false,
      }),
    ).toBe("show_preference_setup");
    expect(
      decideProductEntry({
        authenticated: true,
        onboardingCompleted: true,
        hasPreferences: true,
        premiumAuthorized: true,
        returningExistingUser: true,
        futureLaunchModelEnabled: true,
      }),
    ).toBe("enter_premium_app");
    expect(
      decideProductEntry({
        authenticated: true,
        onboardingCompleted: true,
        hasPreferences: true,
        premiumAuthorized: false,
        returningExistingUser: true,
        futureLaunchModelEnabled: true,
      }),
    ).toBe("show_paywall");
  });
});
