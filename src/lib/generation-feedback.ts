export const GENERATION_FAILURE = "We couldn’t create your journey. Please try again.";
export function generationErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  // Transport adapters can reject with a plain error envelope.
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim()
  )
    return error.message;
  return GENERATION_FAILURE;
}

/** Bounds preparation AND generation. Aborting does not undo a server commit;
 * reservation/replay reconciliation remains server-owned. */
export async function boundedGeneration<T>(
  controller: AbortController,
  run: () => Promise<T>,
  timeoutMs = 90_000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aborted: () => void = () => {};
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        aborted = () => reject(new Error("Journey request interrupted. Please try again."));
        controller.signal.addEventListener("abort", aborted, { once: true });
        if (controller.signal.aborted) {
          aborted();
          return;
        }
        timer = setTimeout(() => {
          reject(new Error("Route planning timed out. Please try again."));
          controller.abort();
        }, timeoutMs);
      }),
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return run();
      }),
    ]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", aborted);
  }
}
