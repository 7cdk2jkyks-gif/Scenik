/** One watch, renewed on foreground. Old watch/request callbacks are invalidated. */
export function startNavigationLocation(
  geo: Pick<Geolocation, "watchPosition" | "clearWatch" | "getCurrentPosition">,
  update: PositionCallback,
  error: PositionErrorCallback,
  target: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> = document,
  nativeTarget: Pick<Window, "addEventListener" | "removeEventListener"> = window,
  refreshing?: () => void,
  clock = { schedule: setTimeout, clear: clearTimeout },
) {
  let generation = 0;
  let watch: number | null = null;
  let destroyed = false;
  let retries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    generation++;
    if (retry !== undefined) clock.clear(retry);
    retry = undefined;
    if (watch !== null) geo.clearWatch(watch);
    watch = null;
  };
  const start = () => {
    if (destroyed || target.visibilityState === "hidden") return;
    stop();
    refreshing?.();
    const current = generation;
    const accept: PositionCallback = (p) => {
      if (!destroyed && current === generation) update(p);
    };
    const fail: PositionErrorCallback = (e) => {
      if (destroyed || current !== generation) return;
      error(e); // Invalidate guidance immediately; restart never manufactures a fix.
      if (
        !(e as GeolocationPositionError & { nativeWatchTerminated?: boolean }).nativeWatchTerminated
      )
        return;
      stop();
      if (retries >= 3 || target.visibilityState === "hidden") return;
      const delay = 1000 * 2 ** retries++;
      retry = clock.schedule(start, delay);
    };
    const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 };
    const id = geo.watchPosition(accept, fail, options);
    if (current === generation) watch = id;
    else geo.clearWatch(id);
    geo.getCurrentPosition(accept, () => {}, options);
  };
  const foreground = () => {
    retries = 0;
    start();
  };
  const visible = () => {
    if (target.visibilityState === "hidden") {
      stop();
      refreshing?.();
    } else foreground();
  };
  start();
  target.addEventListener("visibilitychange", visible);
  nativeTarget.addEventListener("scenik:foreground", foreground);
  return () => {
    destroyed = true;
    stop();
    target.removeEventListener("visibilitychange", visible);
    nativeTarget.removeEventListener("scenik:foreground", foreground);
  };
}
