/** Aggregate stage occurrences across recovery invocations, not unique roads or
 * places. Early success/work-limit exits leave later opportunities unexamined. */
export const THROUGH_ROAD_COUNT_KEYS = [
  "invocations",
  "inputRejected",
  "missingSeeds",
  "alternativesConsidered",
  "invalidAlternatives",
  "comparisonLimitExits",
  "missingReconnections",
  "nonForwardReconnections",
  "forwardSections",
  "supportedPlacePairs",
  "pairSupportRejected",
  "durationEnvelopeRejected",
  "forwardOrderRejected",
  "metadataRejected",
  "duplicateConstructions",
  "constructionsProduced",
] as const;
export type ThroughRoadRecoveryCounts = Record<(typeof THROUGH_ROAD_COUNT_KEYS)[number], number>;
export function createThroughRoadRecoveryCounts(): ThroughRoadRecoveryCounts {
  return Object.fromEntries(
    THROUGH_ROAD_COUNT_KEYS.map((key) => [key, 0]),
  ) as ThroughRoadRecoveryCounts;
}
/** Explicit numeric allowlist: never serialize geometry, place IDs or signatures. */
export function sanitizeThroughRoadRecoveryCounts(
  value: unknown,
): ThroughRoadRecoveryCounts | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const result = createThroughRoadRecoveryCounts();
  for (const key of THROUGH_ROAD_COUNT_KEYS) {
    const count = source[key];
    result[key] =
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : 0;
  }
  return result;
}
