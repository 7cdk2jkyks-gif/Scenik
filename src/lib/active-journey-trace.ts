const stages = [
  "adapter_missing",
  "adapter_disabled",
  "boot_request",
  "boot_reply",
  "boot_failed",
  "boot_retry",
  "boot_drain_failed",
  "boot_invalid",
  "bind_request",
  "bind_reply",
  "bind_failed",
  "write_request",
  "write_reply",
  "write_failed",
] as const;
type Stage = (typeof stages)[number];
const reasons = ["timeout", "native_rejected", "unsupported", "other"] as const;
type Reason = (typeof reasons)[number];
type Entry = {
  stage: Stage;
  elapsedMs: number;
  attempt?: number;
  reason?: Reason;
  hidden: boolean;
};

export function checkpointFailureReason(error: unknown): Reason {
  const value = error as { message?: unknown; code?: unknown } | null;
  if (value?.message === "NAVIGATION_REQUEST_EXPIRED") return "timeout";
  if (value?.message === "ACTIVE_JOURNEY_REJECTED") return "native_rejected";
  if (value?.code === "UNIMPLEMENTED" || value?.code === "UNAVAILABLE") return "unsupported";
  return "other"; // Never copy arbitrary bridge/provider errors.
}

export function createCheckpointTrace() {
  const entries: Entry[] = [];
  return {
    record(stage: Stage, elapsedMs = 0, attempt?: number, reason?: Reason) {
      if (!stages.includes(stage) || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
      const entry: Entry = {
        stage,
        elapsedMs: Math.round(elapsedMs),
        hidden: typeof document !== "undefined" && document.hidden === true,
      };
      if (Number.isInteger(attempt) && attempt! >= 1 && attempt! <= 3) entry.attempt = attempt;
      if (reason && reasons.includes(reason)) entry.reason = reason;
      entries.push(entry);
      if (entries.length > 40) entries.shift();
    },
    read: () => entries.map((entry) => ({ ...entry })),
  };
}
const trace = createCheckpointTrace();
export function traceCheckpoint(...args: Parameters<typeof trace.record>) {
  try {
    trace.record(...args);
    if (typeof window !== "undefined")
      Object.defineProperty(window, "__scenikCheckpointTrace", {
        value: trace.read,
        configurable: true,
      });
  } catch {
    /* Inspection must never affect initialization. */
  }
}
