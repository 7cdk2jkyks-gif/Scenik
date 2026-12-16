/** Measured session elapsed time is never substituted with planned route duration. */
export function completedJourneyMetrics(score: number, startedAt: number | null, now = Date.now()) {
  return {
    completedScenicScore:
      Number.isFinite(score) && score >= 0 && score <= 100 ? Math.round(score) : null,
    measuredNavigationSeconds:
      startedAt === null ? null : Math.max(0, Math.round((now - startedAt) / 1000)),
  };
}
