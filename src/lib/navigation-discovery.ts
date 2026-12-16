import { haversineMeters, snapToPath } from "./navigation-geometry";
import { decodePolyline } from "./polyline";
import type { JourneyTimelineEvent } from "./journey-timeline";

export type PositionedDiscovery = {
  event: JourneyTimelineEvent;
  fraction: number;
  passMargin: number;
};
/** Reuse verified place coordinates; reject ambiguous repeated-road associations. */
export function positionedDiscoveries(
  events: readonly JourneyTimelineEvent[],
  polyline: string,
): PositionedDiscovery[] {
  let path: { lat: number; lng: number }[];
  try {
    path = decodePolyline(polyline);
  } catch {
    return [];
  }
  if (path.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < path.length; i++)
    cum.push(cum[i - 1] + haversineMeters(path[i - 1], path[i]));
  const total = cum.at(-1)!;
  if (!(total > 0)) return [];
  return events
    .flatMap((event) => {
      const p = event.location;
      if (
        !event.hasVerifiedDisplayName ||
        !p ||
        !Number.isFinite(p.lat) ||
        !Number.isFinite(p.lng) ||
        Math.abs(p.lat) > 90 ||
        Math.abs(p.lng) > 180 ||
        !Number.isFinite(event.atSeconds) ||
        event.atSeconds < 0 ||
        !Number.isFinite(event.distanceToRouteMeters) ||
        event.distanceToRouteMeters! > 750 ||
        event.distanceToRouteMeters! < 0
      )
        return [];
      const snap = snapToPath(p, path, cum);
      if (snap.distanceMeters > 750) return [];
      const matches: number[] = [];
      for (let i = 0; i < path.length - 1; i++) {
        const candidate = snapToPath(p, [path[i], path[i + 1]], [0, cum[i + 1] - cum[i]]);
        if (candidate.distanceMeters <= snap.distanceMeters + 5)
          matches.push(cum[i] + candidate.traveledMeters);
      }
      if (Math.max(...matches) - Math.min(...matches) > 100) return [];
      return [
        { event, fraction: snap.traveledMeters / total, passMargin: Math.min(0.002, 20 / total) },
      ];
    })
    .sort((a, b) => a.fraction - b.fraction);
}
export type DiscoveryDisplayState = {
  highWater: number;
  lastTimestamp: number;
  index: number;
  phase: "preview" | "next" | "approaching";
  until: number;
  approached: number;
};
export function initialDiscoveryDisplay(now: number): DiscoveryDisplayState {
  return {
    highWater: 0,
    lastTimestamp: -Infinity,
    index: 0,
    phase: "preview",
    until: now + 8000,
    approached: -1,
  };
}
export function advanceDiscoveryDisplay(
  state: DiscoveryDisplayState,
  events: readonly PositionedDiscovery[],
  progress: { onRoute: boolean; percent: number; timestamp?: number } | null,
  elapsedSeconds: number,
  now: number,
): DiscoveryDisplayState {
  if (
    !progress?.onRoute ||
    !Number.isFinite(progress.percent) ||
    progress.timestamp === undefined ||
    progress.timestamp <= state.lastTimestamp ||
    progress.timestamp > now ||
    now - progress.timestamp > 5000
  )
    return state;
  const highWater = Math.max(state.highWater, Math.max(0, Math.min(1, progress.percent / 100)));
  // A small pass margin avoids GPS jitter toggling the current discovery.
  const index = events.findIndex((item) => item.fraction + item.passMargin >= highWater);
  const next = { ...state, highWater, lastTimestamp: progress.timestamp, index };
  if (index < 0) return { ...next, until: 0 };
  if (index !== state.index) {
    next.phase = "next";
    next.until = now + 8000;
  }
  const lead = events[index].event.atSeconds - elapsedSeconds;
  if (Number.isFinite(lead) && lead >= 0 && lead <= 60 && state.approached !== index) {
    next.phase = "approaching";
    next.until = now + 8000;
    next.approached = index;
  }
  return next;
}
