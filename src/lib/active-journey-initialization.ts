import type { MemoryBridge, MemoryReply } from "./active-journey-checkpoint";
import { withNavigationDeadline } from "./navigation-deadline";
import { traceCheckpoint, checkpointFailureReason } from "./active-journey-trace";

const transient = (error: unknown) => {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  // Native lease/input rejection and unsupported/denied bridges are not transport retries.
  if (
    /ACTIVE_JOURNEY_REJECTED|invalid|configuration|unauthor|forbidden|denied|permission|unsupported|unimplemented|not implemented|unavailable/i.test(
      typeof error === "string" ? error : (message ?? ""),
    )
  )
    return false;
  return code === undefined || ["TIMEOUT", "NETWORK_ERROR", "TRANSPORT_ERROR"].includes(code);
};

/** Never overlap native boot calls: boot mutates the native document lease.
 * A timed-out call must settle before retry; its result is never published. */
export async function initializeActiveJourney(
  bridge: MemoryBridge,
  timing = { deadline: 1500, drain: 4500, backoff: [250, 500] },
): Promise<MemoryReply> {
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    traceCheckpoint("boot_request", 0, attempt + 1);
    const pending = Promise.resolve().then(() => bridge({ action: "boot" }));
    const settled = pending.then(
      () => {
        traceCheckpoint("boot_reply", Date.now() - started, attempt + 1);
        return { error: undefined as unknown };
      },
      (error: unknown) => ({ error }),
    );
    let reply: MemoryReply;
    try {
      reply = await withNavigationDeadline(() => pending, timing.deadline);
    } catch (error) {
      traceCheckpoint(
        "boot_failed",
        Date.now() - started,
        attempt + 1,
        checkpointFailureReason(error),
      );
      if (attempt >= timing.backoff.length || !transient(error)) throw error;
      // A transport timeout is not cancellation. If it never settles, fail closed.
      const outcome = await withNavigationDeadline(() => settled, timing.drain).catch((error) => {
        traceCheckpoint(
          "boot_drain_failed",
          Date.now() - started,
          attempt + 1,
          checkpointFailureReason(error),
        );
        throw error;
      });
      if (outcome.error !== undefined && !transient(outcome.error)) throw outcome.error;
      await new Promise((resolve) => setTimeout(resolve, timing.backoff[attempt]));
      traceCheckpoint("boot_retry", Date.now() - started, attempt + 1);
      continue;
    }
    if (!Number.isSafeInteger(reply.document) || reply.document! <= 0) {
      traceCheckpoint("boot_invalid", Date.now() - started, attempt + 1);
      throw new Error("CHECKPOINT_INVALID_BOOT");
    }
    return reply;
  }
}
