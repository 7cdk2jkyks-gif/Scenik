import { canonicalPreferenceModel } from "./journey-preferences";
import { normalizeJourneyExtraMinutes } from "./journey-mode";

const MAX_STOPS = 8;

export type CachedPlannerState = Readonly<{
  start: string;
  startLabel?: string;
  end: string;
  stops: string[];
  moods: string[];
  themes: string[];
  discover?: string | null;
  foodSubtype?: string | null;
  requestedExtraMinutes: number;
}>;

type ValidatedLastPlanPresentation = Readonly<{
  start?: { address?: unknown };
  end?: { address?: unknown };
  mood?: unknown;
  theme?: unknown;
  extra_minutes?: unknown;
  measuredExtraTimeSeconds?: unknown;
  plannerState?: Partial<CachedPlannerState>;
}>;

function normalizedLocation(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function selections(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" ? value.split(",") : [];
}

function normalizedStops(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const stops: string[] = [];
  for (const candidate of value) {
    const stop = normalizedLocation(candidate);
    const identity = stop.toLocaleLowerCase();
    if (stop.length < 2 || seen.has(identity)) continue;
    seen.add(identity);
    stops.push(stop);
    if (stops.length === MAX_STOPS) break;
  }
  return stops;
}

export function cachedPlannerState(input: {
  start: unknown;
  startLabel?: unknown;
  end: unknown;
  stops: unknown;
  moods: unknown;
  themes: unknown;
  discover?: unknown;
  foodSubtype?: unknown;
  requestedExtraMinutes: unknown;
}): CachedPlannerState {
  return {
    start: normalizedLocation(input.start),
    ...(typeof input.startLabel === "string"
      ? { startLabel: normalizedLocation(input.startLabel) }
      : {}),
    end: normalizedLocation(input.end),
    stops: normalizedStops(input.stops),
    ...canonicalPreferenceModel({
      moods: selections(input.moods),
      themes: selections(input.themes),
      discover: input.discover,
      foodSubtype: input.foodSubtype,
    }),
    requestedExtraMinutes: normalizeJourneyExtraMinutes(input.requestedExtraMinutes),
  };
}

/**
 * Derives planner controls only from the already validated protected-cache result.
 * Existing V1 caches fall back to their allow-listed route presentation fields.
 */
export function restoredPlannerState(result: ValidatedLastPlanPresentation): CachedPlannerState {
  const stored = result.plannerState;
  return cachedPlannerState({
    discover: stored?.discover,
    foodSubtype: stored?.foodSubtype,
    start: stored?.start ?? result.start?.address,
    end: stored?.end ?? result.end?.address,
    stops: stored?.stops ?? [],
    moods: stored?.moods ?? result.mood,
    themes: stored?.themes ?? result.theme,
    requestedExtraMinutes: stored?.requestedExtraMinutes ?? result.extra_minutes,
  });
}
