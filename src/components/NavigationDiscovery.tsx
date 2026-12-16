import { useEffect, useRef, useState } from "react";
import {
  advanceDiscoveryDisplay,
  initialDiscoveryDisplay,
  type PositionedDiscovery,
} from "@/lib/navigation-discovery";
import type { RouteProgress } from "./ScenicMap";

/** Visual-only display. Never speaks, records visits or mutates route progress. */
export function NavigationDiscovery({
  events,
  progress,
  elapsedSeconds,
  manoeuvreImminent,
}: {
  events: readonly PositionedDiscovery[];
  progress: RouteProgress | null;
  elapsedSeconds: number;
  manoeuvreImminent: boolean;
}) {
  const state = useRef(initialDiscoveryDisplay(Date.now()));
  const [display, setDisplay] = useState(state.current);
  const [manual, setManual] = useState(false);
  const [, tick] = useState(0);
  const shownWindow = useRef<number | null>(null);
  const [visibleUntil, setVisibleUntil] = useState(0);
  useEffect(() => {
    const next = advanceDiscoveryDisplay(
      state.current,
      events,
      progress,
      elapsedSeconds,
      Date.now(),
    );
    if (next.index !== state.current.index) setManual(false);
    state.current = next;
    setDisplay(next);
  }, [events, progress, elapsedSeconds]);
  const current = events[display.index];
  const certain =
    progress?.onRoute &&
    progress.timestamp !== undefined &&
    Date.now() >= progress.timestamp &&
    Date.now() - progress.timestamp <= 5000;
  const preview = display.phase === "preview" && display.lastTimestamp === -Infinity && !progress;
  const eligible = !manoeuvreImminent && !!(certain || preview);
  // A hidden manoeuvre-priority window has not been shown. Start its bounded
  // lifetime on presentation, not creation; never replay an expired shown window.
  useEffect(() => {
    if (
      current &&
      eligible &&
      display.until > 0 &&
      shownWindow.current !== display.until &&
      (display.phase !== "approaching" || elapsedSeconds <= current.event.atSeconds)
    ) {
      shownWindow.current = display.until;
      setVisibleUntil(Date.now() + 8000);
    }
  }, [current, eligible, display.until, display.phase, elapsedSeconds]);
  useEffect(() => {
    if (!visibleUntil) return;
    const timer = globalThis.setTimeout(
      () => tick((n) => n + 1),
      Math.max(0, visibleUntil - Date.now()),
    );
    return () => globalThis.clearTimeout(timer);
  }, [visibleUntil]);
  if (!current) return null;
  const expanded = manual || (eligible && display.until > 0 && Date.now() < visibleUntil);
  return (
    <div className="rounded-xl border border-border bg-background/95 p-2 shadow-paper">
      <button
        type="button"
        className="min-h-11 w-full break-words rounded-lg px-2 text-left text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        aria-expanded={expanded}
        onClick={() => {
          setManual(!expanded);
          if (expanded) {
            state.current = { ...state.current, until: 0 };
            setDisplay(state.current);
          }
        }}
      >
        {expanded ? "Hide discovery details" : "Discovery details"}
      </button>
      {expanded && (
        <div className="px-2 pb-2">
          <p className="text-xs text-muted-foreground">
            {certain && display.phase === "approaching"
              ? "Approaching on this route"
              : "Along this route"}
          </p>
          <p className="break-words font-serif text-base font-semibold">{current.event.name}</p>
          <p className="mt-1 break-words text-sm">{current.event.description}</p>
        </div>
      )}
    </div>
  );
}
