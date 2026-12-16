import { canonicalMoods, canonicalThemes, canonicalPreferenceModel } from "./journey-preferences";
import type { CachedPlannerState } from "./last-plan-presentation";

export type PlannerDefaults = Pick<
  CachedPlannerState,
  "moods" | "themes" | "requestedExtraMinutes" | "discover" | "foodSubtype"
>;
export type AccountPlannerDefaults = { ownerId: string; defaults: PlannerDefaults | null };

/** Account preference projection only; never reads a pre-auth draft or measured route time. */
export function onboardingPlannerDefaults(input: unknown): PlannerDefaults {
  const row = input && typeof input === "object" ? input : {};
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const moods = "preferredMoods" in row ? row.preferredMoods : undefined;
  const themes = "preferredThemes" in row ? row.preferredThemes : undefined;
  const allowance = "preferredExtraTime" in row ? row.preferredExtraTime : undefined;
  return {
    ...canonicalPreferenceModel({
      moods: strings(moods),
      themes: strings(themes),
      discover: "preferredDiscover" in row ? row.preferredDiscover : null,
      foodSubtype: "foodSubtype" in row ? row.foodSubtype : null,
    }),
    requestedExtraMinutes:
      typeof allowance === "number" && [10, 20, 30, 45, 60].includes(allowance) ? allowance : 30,
  };
}

export function initialPlannerDefaults(input: {
  ownerId: string;
  session?: PlannerDefaults | null;
  account?: AccountPlannerDefaults | null;
}): PlannerDefaults {
  if (input.session) return input.session;
  if (input.ownerId && input.account?.ownerId === input.ownerId && input.account.defaults) {
    return onboardingPlannerDefaults({
      preferredDiscover: input.account.defaults.discover,
      foodSubtype: input.account.defaults.foodSubtype,
      preferredMoods: input.account.defaults.moods,
      preferredThemes: input.account.defaults.themes,
      preferredExtraTime: input.account.defaults.requestedExtraMinutes,
    });
  }
  return onboardingPlannerDefaults(null);
}

/** Awaited by the route loader, before interactive controls mount. No provider/generation API. */
export async function loadPlannerDefaults(input: {
  ownerId: string;
  hasSession: boolean;
  signal: AbortSignal;
  readAccount: () => Promise<AccountPlannerDefaults>;
}): Promise<AccountPlannerDefaults | null> {
  if (!input.ownerId || input.hasSession || input.signal.aborted) return null;
  try {
    const account = await input.readAccount();
    return !input.signal.aborted && account.ownerId === input.ownerId ? account : null;
  } catch {
    return null;
  }
}
