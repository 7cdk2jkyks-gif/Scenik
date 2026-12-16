/** Only accepted positions renew guidance; sensor callbacks alone are not evidence. */
export function createGuidanceValidity(
  invalidate: () => void,
  clock = {
    now: () => Date.now(),
    schedule: (callback: () => void, delay: number) => setTimeout(callback, delay),
    clear: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
  },
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const clear = () => {
    generation++;
    if (timer !== undefined) clock.clear(timer);
    timer = undefined;
  };
  return {
    reject() {
      clear();
      invalidate();
    },
    accept(timestamp: number) {
      clear();
      const current = generation;
      timer = clock.schedule(
        () => {
          if (current !== generation) return;
          timer = undefined;
          invalidate();
        },
        Math.max(0, timestamp + 5000 - clock.now()),
      );
    },
    dispose: clear,
  };
}
