/** Settles even if transport ignores abort; late results can never resume the caller. */
export async function withNavigationDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  milliseconds: number,
  parent?: AbortSignal,
  clock = {
    now: Date.now,
    // WebKit timers require the global receiver, not the injected clock object.
    schedule: (callback: () => void, delay: number) => globalThis.setTimeout(callback, delay),
    clear: (timer: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(timer),
  },
): Promise<T> {
  const controller = new AbortController();
  const expires = clock.now() + milliseconds;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectDeadline: (reason: Error) => void = () => {};
  const abort = () => {
    controller.abort();
    rejectDeadline(new Error("NAVIGATION_REQUEST_EXPIRED"));
  };
  const deadline = new Promise<never>((_, reject) => {
    rejectDeadline = reject;
    timer = clock.schedule(abort, milliseconds);
  });
  parent?.addEventListener("abort", abort, { once: true });
  if (parent?.aborted) abort();
  try {
    return await Promise.race([
      deadline,
      Promise.resolve().then(async () => {
        controller.signal.throwIfAborted();
        const result = await operation(controller.signal);
        if (clock.now() >= expires) abort();
        controller.signal.throwIfAborted();
        return result;
      }),
    ]);
  } finally {
    if (timer !== undefined) clock.clear(timer);
    parent?.removeEventListener("abort", abort);
  }
}
