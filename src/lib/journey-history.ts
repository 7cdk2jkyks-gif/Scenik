import type { canonicalPreferenceModel } from "./journey-preferences";
export type JourneyHistoryMode = "planner" | "surprise" | "community";
export type JourneyHistoryTransition = "started" | "completed" | "saved";

export type GeneratedJourneyHistory = {
  id: string;
  mode: JourneyHistoryMode;
  preferences?: ReturnType<typeof canonicalPreferenceModel>;
  mood: string;
  theme: string;
  requestedExtraMinutes: number | null;
  requestedDriveMinutes: number | null;
  plannedDistanceM: number;
  plannedDurationS: number;
  measuredExtraSeconds: number;
  destinationPlaceId: string | null;
  destinationRegionCode: string | null;
  discoveryCountPresented: number;
  discoveryCountEncountered: number | null;
  communitySourceRouteId: string | null;
};

/**
 * Generates first and records only a successful result. The database record uses
 * the caller-provided UUID as its idempotency key, so replaying the same request
 * cannot create a second journey.
 */
export async function generateAndRecordJourney<T>(input: {
  generate(): Promise<T>;
  record(result: T): Promise<void>;
}): Promise<T> {
  const result = await input.generate();
  await input.record(result);
  return result;
}

export async function persistJourneyTransitionWithRetry(input: {
  id: string;
  transition: JourneyHistoryTransition;
  discoveryCountEncountered?: number | null;
  plannedDistanceM?: number | null;
  plannedDurationS?: number | null;
  measuredExtraSeconds?: number | null;
  discoveryCountPresented?: number | null;
  completedScenicScore?: number | null;
  measuredNavigationSeconds?: number | null;
  persist(input: {
    id: string;
    transition: JourneyHistoryTransition;
    discoveryCountEncountered: number | null;
    plannedDistanceM: number | null;
    plannedDurationS: number | null;
    measuredExtraSeconds: number | null;
    discoveryCountPresented: number | null;
    completedScenicScore?: number | null;
    measuredNavigationSeconds?: number | null;
  }): Promise<unknown>;
  attempts?: number;
}): Promise<void> {
  const attempts = Math.max(1, Math.min(3, input.attempts ?? 3));
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await input.persist({
        id: input.id,
        transition: input.transition,
        discoveryCountEncountered: input.discoveryCountEncountered ?? null,
        plannedDistanceM: input.plannedDistanceM ?? null,
        plannedDurationS: input.plannedDurationS ?? null,
        measuredExtraSeconds: input.measuredExtraSeconds ?? null,
        discoveryCountPresented: input.discoveryCountPresented ?? null,
        ...(input.transition === "completed"
          ? {
              completedScenicScore: input.completedScenicScore ?? null,
              measuredNavigationSeconds: input.measuredNavigationSeconds ?? null,
            }
          : {}),
      });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
