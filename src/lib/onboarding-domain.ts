import { z } from "zod";

import { SCENIK_MOODS, SCENIK_THEMES, SCENIK_DISCOVER, FOOD_SUBTYPES } from "./journey-preferences";

export const ONBOARDING_VERSION = 1 as const;
export const PRE_AUTH_ONBOARDING_KEY = "scenik:onboarding:draft:v1";
export const PRE_AUTH_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

export const ONBOARDING_SCREENS = [
  "welcome",
  "idea",
  "priorities",
  "themes",
  "moods",
  "discover",
  "extra_time",
  "detours",
  "occasions",
  "companions",
  "profile_building",
  "driving_style",
  "demo",
  "journey_sketch",
  "demo_result",
  "narration_preview",
  "account",
  "ready",
  "unlock_preview",
] as const;

export const DRIVING_PRIORITY_OPTIONS = [
  { key: "beautiful_scenery", label: "Beautiful scenery" },
  { key: "great_driving_roads", label: "Great driving roads" },
  { key: "peace_and_quiet", label: "Peace and quiet" },
  { key: "places_worth_discovering", label: "Places worth discovering" },
  { key: "something_unexpected", label: "Something unexpected" },
] as const;

export const ONBOARDING_THEME_OPTIONS = SCENIK_THEMES.map((key) => ({ key, label: key }));
export const ONBOARDING_MOOD_OPTIONS = SCENIK_MOODS.map((key) => ({ key, label: key }));
export const EXTRA_TIME_OPTIONS = [10, 20, 30, 45, 60] as const;
export const JOURNEY_OCCASION_OPTIONS = [
  { key: "weekend_drives", label: "Weekend drives" },
  { key: "road_trips", label: "Road trips" },
  { key: "date_nights", label: "Date nights" },
  { key: "everyday_journeys", label: "Everyday journeys" },
  { key: "just_driving", label: "Just going for a drive" },
] as const;
export const TRAVEL_COMPANION_OPTIONS = [
  { key: "just_me", label: "Just me" },
  { key: "partner", label: "Partner" },
  { key: "friends", label: "Friends" },
  { key: "family", label: "Family" },
] as const;
export const DETOUR_PRIORITY_OPTIONS = [
  { key: "incredible_view", label: "Incredible view" },
  { key: "beautiful_road", label: "Beautiful road" },
  { key: "worth_stopping", label: "Somewhere worth stopping" },
  { key: "hidden_place", label: "Hidden place" },
  { key: "peace_and_quiet", label: "Peace and quiet" },
] as const;

const keys = <T extends readonly { key: string }[]>(values: T) =>
  values.map((value) => value.key) as [T[number]["key"], ...T[number]["key"][]];
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const boundedUniqueArray = <T extends [string, ...string[]]>(values: T, maximum: number) =>
  z.array(z.enum(values)).max(maximum).refine(unique, "Duplicate selections are not allowed");

export const onboardingPreferencesSchema = z
  .object({
    onboardingVersion: z.literal(ONBOARDING_VERSION),
    onboardingCompletedAt: z.string().datetime({ offset: true }).nullable(),
    drivingPriorities: boundedUniqueArray(keys(DRIVING_PRIORITY_OPTIONS), 5),
    preferredThemes: boundedUniqueArray(
      SCENIK_THEMES as unknown as [
        (typeof SCENIK_THEMES)[number],
        ...(typeof SCENIK_THEMES)[number][],
      ],
      2,
    ),
    preferredMoods: boundedUniqueArray(
      SCENIK_MOODS as unknown as [
        (typeof SCENIK_MOODS)[number],
        ...(typeof SCENIK_MOODS)[number][],
      ],
      2,
    ),
    preferredDiscover: z.enum(SCENIK_DISCOVER).nullable().optional(),
    foodSubtype: z.enum(FOOD_SUBTYPES).nullable().optional(),
    preferredExtraTime: z.union([
      z.literal(10),
      z.literal(20),
      z.literal(30),
      z.literal(45),
      z.literal(60),
    ]),
    journeyOccasions: boundedUniqueArray(keys(JOURNEY_OCCASION_OPTIONS), 5),
    travelCompanions: boundedUniqueArray(keys(TRAVEL_COMPANION_OPTIONS), 4),
    detourPriorities: boundedUniqueArray(keys(DETOUR_PRIORITY_OPTIONS), 5),
  })
  .strict();

export type OnboardingPreferences = z.infer<typeof onboardingPreferencesSchema>;

const onboardingProgressSchema = z
  .object({
    screen: z.enum(ONBOARDING_SCREENS),
    furthestScreenIndex: z.number().int().min(0).max(30),
    extraTimeSelected: z.boolean().optional(),
  })
  .strict();

const preAuthDraftEnvelopeSchema = z
  .object({
    version: z.literal(ONBOARDING_VERSION),
    createdAt: z.number().int().nonnegative(),
    preferences: onboardingPreferencesSchema,
    progress: onboardingProgressSchema.optional(),
  })
  .strict();

export type OnboardingDraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type OnboardingDraftProgress = z.infer<typeof onboardingProgressSchema>;

function removePreAuthDraft(storage: OnboardingDraftStorage): void {
  try {
    storage.removeItem(PRE_AUTH_ONBOARDING_KEY);
  } catch {
    // Storage is optional; failure must not affect authentication or routing.
  }
}

export function clearPreAuthOnboardingDraft(storage: OnboardingDraftStorage): void {
  removePreAuthDraft(storage);
}

export function savePreAuthOnboardingDraft(
  storage: OnboardingDraftStorage,
  preferences: OnboardingPreferences,
  nowMs = Date.now(),
  progress?: OnboardingDraftProgress,
): boolean {
  const parsed = onboardingPreferencesSchema.safeParse(preferences);
  if (!parsed.success) return false;
  const parsedProgress = progress ? onboardingProgressSchema.safeParse(progress) : null;
  if (parsedProgress && !parsedProgress.success) return false;
  try {
    storage.setItem(
      PRE_AUTH_ONBOARDING_KEY,
      JSON.stringify({
        version: ONBOARDING_VERSION,
        createdAt: nowMs,
        preferences: parsed.data,
        ...(parsedProgress?.success ? { progress: parsedProgress.data } : {}),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function readPreAuthOnboardingExperienceDraft(
  storage: OnboardingDraftStorage,
  nowMs = Date.now(),
): { preferences: OnboardingPreferences; progress?: OnboardingDraftProgress } | null {
  const preferences = readPreAuthOnboardingDraft(storage, nowMs);
  if (!preferences) return null;
  try {
    const raw = storage.getItem(PRE_AUTH_ONBOARDING_KEY);
    if (!raw) return { preferences };
    const parsed = preAuthDraftEnvelopeSchema.safeParse(JSON.parse(raw));
    return parsed.success
      ? { preferences, ...(parsed.data.progress ? { progress: parsed.data.progress } : {}) }
      : { preferences };
  } catch {
    return { preferences };
  }
}

export function readPreAuthOnboardingDraft(
  storage: OnboardingDraftStorage,
  nowMs = Date.now(),
): OnboardingPreferences | null {
  try {
    const raw = storage.getItem(PRE_AUTH_ONBOARDING_KEY);
    if (!raw) return null;
    const parsed = preAuthDraftEnvelopeSchema.safeParse(JSON.parse(raw));
    if (
      !parsed.success ||
      parsed.data.createdAt > nowMs + 5 * 60 * 1_000 ||
      nowMs - parsed.data.createdAt > PRE_AUTH_DRAFT_MAX_AGE_MS
    ) {
      removePreAuthDraft(storage);
      return null;
    }
    return parsed.data.preferences;
  } catch {
    removePreAuthDraft(storage);
    return null;
  }
}

const CANONICAL_USER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AccountOnboardingPreferences = {
  ownerId: string;
  updatedAt: string;
  preferences: OnboardingPreferences;
};

export async function handoffPreAuthOnboardingDraft(input: {
  storage: OnboardingDraftStorage;
  authenticatedUserId: string;
  existing: AccountOnboardingPreferences | null;
  persist: (record: AccountOnboardingPreferences) => Promise<void>;
  now?: Date;
}): Promise<"applied" | "no_draft" | "kept_existing" | "invalid_owner" | "owner_mismatch"> {
  const ownerId = input.authenticatedUserId.trim().toLowerCase();
  if (!CANONICAL_USER_ID.test(ownerId)) return "invalid_owner";
  const now = input.now ?? new Date();
  const draft = readPreAuthOnboardingDraft(input.storage, now.getTime());
  if (!draft) return "no_draft";
  if (input.existing) {
    if (input.existing.ownerId.trim().toLowerCase() !== ownerId) return "owner_mismatch";
    removePreAuthDraft(input.storage);
    return "kept_existing";
  }
  await input.persist({ ownerId, updatedAt: now.toISOString(), preferences: draft });
  removePreAuthDraft(input.storage);
  return "applied";
}

export type ProductEntry =
  | "show_full_intro"
  | "show_preference_setup"
  | "show_account_creation"
  | "show_paywall"
  | "enter_premium_app"
  | "enter_non_subscriber_browse";

export function decideProductEntry(input: {
  authenticated: boolean;
  onboardingCompleted: boolean;
  hasPreferences: boolean;
  premiumAuthorized: boolean;
  returningExistingUser: boolean;
  futureLaunchModelEnabled: boolean;
}): ProductEntry {
  if (input.authenticated && input.premiumAuthorized) return "enter_premium_app";
  if (!input.authenticated)
    return input.onboardingCompleted ? "show_account_creation" : "show_full_intro";
  if (!input.onboardingCompleted)
    return input.returningExistingUser ? "show_preference_setup" : "show_full_intro";
  if (!input.hasPreferences) return "show_preference_setup";
  return input.futureLaunchModelEnabled ? "show_paywall" : "enter_non_subscriber_browse";
}
