export type ArrivalProgress = {
  onRoute: boolean;
  percent: number;
  remainingMeters: number;
  arrivalEligible?: boolean;
  timestamp?: number;
};

export type ArrivalState = {
  routeIdentity: string;
  lowestPercent: number;
  highestPercent: number;
  arrivalSamples: number;
  lastTimestamp: number | null;
  completed: boolean;
};

export function beginArrivalTracking(routeIdentity: string): ArrivalState {
  return {
    routeIdentity,
    lowestPercent: 100,
    highestPercent: 0,
    arrivalSamples: 0,
    lastTimestamp: null,
    completed: false,
  };
}

/**
 * Arrival is deliberately session-scoped. A route must be observed away from its
 * destination and then produce two consecutive, on-route arrival samples. This
 * prevents a restored/replaced route or one noisy GPS fix from completing itself.
 */
export function observeArrival(
  state: ArrivalState,
  routeIdentity: string,
  progress: ArrivalProgress | null,
): ArrivalState {
  if (state.routeIdentity !== routeIdentity) return beginArrivalTracking(routeIdentity);
  if (state.completed) return state;
  if (!progress) return { ...state, arrivalSamples: 0 };
  // React may revisit the same progress during unrelated renders. It is not a
  // second GPS confirmation; older fixes must not extend a pending arrival.
  if (progress.timestamp != null) {
    if (
      !Number.isFinite(progress.timestamp) ||
      (state.lastTimestamp != null && progress.timestamp < state.lastTimestamp)
    )
      return { ...state, arrivalSamples: 0 };
    if (progress.timestamp === state.lastTimestamp) return state;
  }
  if (
    !Number.isFinite(progress.percent) ||
    !Number.isFinite(progress.remainingMeters) ||
    progress.remainingMeters < 0
  )
    return { ...state, arrivalSamples: 0 };

  const percent = Math.max(0, Math.min(100, progress.percent));
  const lowestPercent = progress.onRoute
    ? Math.min(state.lowestPercent, percent)
    : state.lowestPercent;
  const highestPercent = progress.onRoute
    ? Math.max(state.highestPercent, percent)
    : state.highestPercent;
  const journeyObserved = lowestPercent <= 95 && highestPercent - lowestPercent >= 1;
  const atDestination = progress.onRoute && progress.arrivalEligible === true;
  const arrivalSamples = atDestination && journeyObserved ? state.arrivalSamples + 1 : 0;

  return {
    ...state,
    lowestPercent,
    highestPercent,
    lastTimestamp: progress.timestamp ?? state.lastTimestamp,
    arrivalSamples,
    completed: arrivalSamples >= 2,
  };
}
