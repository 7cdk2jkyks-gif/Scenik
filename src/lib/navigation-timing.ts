const reasons = [
  "expired",
  "stale",
  "invalid",
  "accuracy",
  "jump",
  "location_error",
  "foreground_reset",
  "off_route",
  "unverified_steps",
  "missing_steps",
  "muted",
  "inactive",
  "pending",
  "completed",
  "retry_limit",
  "awaiting_fix",
  "older_zone",
] as const;
export type NavigationTimingReason = (typeof reasons)[number];
export type NavigationTiming = {
  event: "gps" | "step" | "speech" | "camera";
  state:
    | "accepted"
    | "invalidated"
    | "selected"
    | "unavailable"
    | "requested"
    | "started"
    | "completed"
    | "cancelled"
    | "failed"
    | "center"
    | "bearing"
    | "suppressed";
  reason?: NavigationTimingReason;
  step?: number;
  threshold?: number;
  fixAt?: number;
};
/** Bounded session-only metadata. Never retain text, coordinates, bearings or IDs. */
export function createNavigationTimingRecorder(write: (events: object[]) => void, now = Date.now) {
  const events: object[] = [];
  return (input: NavigationTiming) => {
    if (
      !["gps", "step", "speech", "camera"].includes(input.event) ||
      ![
        "accepted",
        "invalidated",
        "selected",
        "unavailable",
        "requested",
        "started",
        "completed",
        "cancelled",
        "failed",
        "center",
        "bearing",
        "suppressed",
      ].includes(input.state)
    )
      return;
    const safe: Record<string, string | number> = {
      at: now(),
      event: input.event,
      state: input.state,
    };
    for (const key of ["step", "threshold", "fixAt"] as const) {
      const value = input[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) safe[key] = value;
    }
    if (input.reason && reasons.includes(input.reason)) safe.reason = input.reason;
    events.push(safe);
    if (events.length > 300) events.shift();
    try {
      write([...events]);
    } catch {
      /* Diagnostics never affect guidance. */
    }
  };
}
export const recordNavigationTiming = createNavigationTimingRecorder((events) => {
  if (typeof sessionStorage !== "undefined")
    sessionStorage.setItem("scenik.navigationTiming.v1", JSON.stringify(events));
});
