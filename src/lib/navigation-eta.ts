type TimedStep = { distanceMeters: number; durationSeconds?: number };

/** A route-data estimate, not a live traffic refresh. Call only for accepted GPS
 * progress; off-route projection cannot estimate the time needed to rejoin. */
export function remainingRouteSeconds(
  remainingMeters: number,
  routeMeters: number,
  routeSeconds: number,
  steps: readonly TimedStep[] | undefined,
  onRoute: boolean,
): number | null {
  if (
    !onRoute ||
    !Number.isFinite(remainingMeters) ||
    !Number.isFinite(routeMeters) ||
    !Number.isFinite(routeSeconds) ||
    routeMeters <= 0 ||
    routeSeconds <= 0
  )
    return null;
  const fraction = Math.max(0, Math.min(1, remainingMeters / routeMeters));
  // Legacy/incomplete routes retain their original estimate; missing durations
  // must never silently count as zero-time road segments.
  if (
    !steps?.length ||
    steps.some(
      (step) =>
        !Number.isFinite(step.distanceMeters) ||
        step.distanceMeters < 0 ||
        !Number.isFinite(step.durationSeconds) ||
        step.durationSeconds! < 0 ||
        (step.distanceMeters > 0 && step.durationSeconds === 0),
    )
  )
    return fraction * routeSeconds;
  const distance = steps.reduce((sum, step) => sum + step.distanceMeters, 0);
  const duration = steps.reduce((sum, step) => sum + step.durationSeconds!, 0);
  if (distance <= 0 || duration <= 0) return fraction * routeSeconds;
  const travelled = (1 - fraction) * distance;
  let start = 0;
  let remaining = 0;
  for (const step of steps) {
    const end = start + step.distanceMeters;
    const untravelled =
      step.distanceMeters > 0
        ? Math.max(0, Math.min(1, (end - travelled) / step.distanceMeters))
        : travelled <= start && fraction > 0
          ? 1
          : 0;
    remaining += step.durationSeconds! * untravelled;
    start = end;
  }
  // Steps are staticDuration; retain the fetched traffic-aware route total.
  return remaining * (routeSeconds / duration);
}
