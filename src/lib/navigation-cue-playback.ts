import type { SpeechPlaybackState } from "./local-speech";
import { recordNavigationTiming, type NavigationTimingReason } from "./navigation-timing";

type Cue = { step: number; threshold: number; fixAt: number };
/** Retries require a later accepted fix, the same current cue and a bounded attempt count. */
export function createNavigationCuePlayback(now = Date.now) {
  let current: Cue | null = null;
  let epoch = 0;
  const entries = new Map<
    string,
    { attempts: number; at: number; fixAt: number; state: SpeechPlaybackState | "requested" }
  >();
  const nearest = new Map<number, number>();
  return {
    observe(cue: Cue | null) {
      current = cue;
    },
    reset() {
      epoch++;
      current = null;
      entries.clear();
      nearest.clear();
    },
    request(cue: Cue) {
      const valid = () =>
        current?.step === cue.step &&
        current?.threshold === cue.threshold &&
        current.fixAt >= cue.fixAt &&
        now() >= current.fixAt &&
        now() - current.fixAt <= 5000;
      const suppress = (reason: NavigationTimingReason) => {
        recordNavigationTiming({ event: "speech", state: "suppressed", reason, ...cue });
        return null;
      };
      if (!valid() || current?.fixAt !== cue.fixAt) return suppress("stale");
      if (cue.threshold > (nearest.get(cue.step) ?? Infinity)) return suppress("older_zone");
      const key = `${cue.step}:${cue.threshold}`;
      const previous = entries.get(key);
      if (previous) {
        if (previous.state === "requested" || previous.state === "started")
          return suppress("pending");
        if (previous.state === "completed") return suppress("completed");
        if (previous.attempts >= 2) return suppress("retry_limit");
        if (cue.fixAt <= previous.fixAt || now() - previous.at < 1000)
          return suppress("awaiting_fix");
      }
      nearest.set(cue.step, cue.threshold);
      const entry = {
        attempts: (previous?.attempts ?? 0) + 1,
        at: now(),
        fixAt: cue.fixAt,
        state: "requested" as SpeechPlaybackState | "requested",
      };
      entries.set(key, entry);
      const generation = epoch;
      recordNavigationTiming({ event: "speech", state: "requested", ...cue });
      return {
        isCurrent: () => generation === epoch && entries.get(key) === entry && valid(),
        onPlayback(state: SpeechPlaybackState) {
          if (
            generation !== epoch ||
            entries.get(key) !== entry ||
            ["completed", "cancelled", "failed"].includes(entry.state)
          )
            return;
          entry.state = state;
          recordNavigationTiming({ event: "speech", state, ...cue });
        },
      };
    },
  };
}
