export const MARKER_REASONS = [
  "PLANNING",
  "NO_FIX",
  "HEADING_ACCEPTED",
  "HEADING_EXPIRED",
  "INVALID_HEADING",
  "NOT_MOVING",
  "LOW_ACCURACY",
  "STALE_FIX",
  "DEVICE_HEADING_REJECTED",
  "POSITION_REJECTED_ACCURACY",
  "POSITION_REJECTED_JUMP",
  "PERMISSION_DENIED",
  "LOCATION_UNAVAILABLE",
] as const;
export type MarkerReason = (typeof MARKER_REASONS)[number];
export type MarkerDiagnostic = {
  marker: "planning" | "neutral" | "directional";
  reason: MarkerReason;
};
/** Dedupe repeated frames; bound retained metadata; never accept a fix or provider error object. */
export function createMarkerDiagnosticRecorder(write: (value: MarkerDiagnostic) => void) {
  let previous = "";
  return (input: MarkerDiagnostic) => {
    if (
      !["planning", "neutral", "directional"].includes(input.marker) ||
      !MARKER_REASONS.includes(input.reason)
    )
      return;
    const safe: MarkerDiagnostic = { marker: input.marker, reason: input.reason };
    const key = `${safe.marker}:${safe.reason}`;
    if (key === previous) return;
    previous = key;
    write(safe);
  };
}
export const recordMarkerDiagnostic = createMarkerDiagnosticRecorder((value) => {
  console.info("[navigation-marker]", value);
  try {
    const key = "scenik.markerDiagnostics.v1";
    const old: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    const safe: MarkerDiagnostic[] = [];
    const append = createMarkerDiagnosticRecorder((d) => safe.push(d));
    if (Array.isArray(old))
      old.slice(-19).forEach((d) => {
        if (d && typeof d === "object") append(d);
      });
    safe.push(value);
    sessionStorage.setItem(key, JSON.stringify(safe));
  } catch {
    /* Diagnostics never affect navigation. */
  }
});
