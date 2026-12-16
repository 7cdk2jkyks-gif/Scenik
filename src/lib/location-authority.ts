import { isNativePlatform } from "./native";
import type { GeolocationPlugin, Position } from "@capacitor/geolocation";

export type LocationAuthority = Pick<
  Geolocation,
  "watchPosition" | "clearWatch" | "getCurrentPosition"
>;
export type LocationFix = {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
  source: "native" | "web";
};

function locationError(code = 2): GeolocationPositionError {
  return {
    code,
    message: code === 1 ? "Location permission required" : "Location unavailable",
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  };
}
function browserPosition(p: Position): GeolocationPosition {
  return {
    ...p,
    toJSON: () => ({}),
    coords: {
      ...p.coords,
      altitudeAccuracy: p.coords.altitudeAccuracy ?? null,
      toJSON: () => ({}),
    },
  };
}
/** Native origin and navigation use the same Capacitor provider. Watches never request permission. */
export function nativeLocationAuthority(plugin: GeolocationPlugin): LocationAuthority {
  let nextId = 0;
  const watches = new Map<number, { cancelled: boolean; nativeId?: string }>();
  // Serialize registration/cleanup, including a native watch ID that resolves late.
  let mutations = Promise.resolve();
  let cleanupFailed = false;
  const enqueue = (operation: () => Promise<void>) => {
    mutations = mutations.then(operation).catch(() => {});
  };
  const granted = async () => (await plugin.checkPermissions()).location === "granted";
  return {
    getCurrentPosition(success, failure, options) {
      void (async () => {
        if (!(await granted())) {
          failure?.(locationError(1));
          return;
        }
        success(browserPosition(await plugin.getCurrentPosition(options ?? {})));
      })().catch(() => failure?.(locationError()));
    },
    watchPosition(success, failure, options) {
      const id = ++nextId;
      const state: { cancelled: boolean; nativeId?: string } = { cancelled: false };
      watches.set(id, state);
      enqueue(async () => {
        try {
          if (cleanupFailed) {
            if (!state.cancelled) failure?.(locationError());
            return;
          }
          if (!(await granted())) {
            if (!state.cancelled) failure?.(locationError(1));
            return;
          }
          if (state.cancelled) return;
          const nativeId = await plugin.watchPosition(options ?? {}, (position, error) => {
            if (state.cancelled) return;
            if (error || !position) {
              const terminated = error?.code === "OS-PLUG-GLOC-0010";
              failure?.(
                Object.assign(locationError(terminated ? 3 : 2), {
                  nativeWatchTerminated: terminated,
                }),
              );
            } else success(browserPosition(position));
          });
          state.nativeId = nativeId;
        } catch {
          if (!state.cancelled) failure?.(locationError());
        }
      });
      return id;
    },
    clearWatch(id) {
      const state = watches.get(id);
      if (!state) return;
      state.cancelled = true;
      watches.delete(id);
      enqueue(async () => {
        if (state.nativeId) {
          try {
            await plugin.clearWatch({ id: state.nativeId });
          } catch {
            // Unknown native cleanup state must never create overlapping watches.
            cleanupFailed = true;
          }
        }
      });
    },
  };
}
let nativeAuthority: LocationAuthority | undefined;
export async function getLocationAuthority(): Promise<LocationAuthority> {
  if (isNativePlatform()) {
    const { Geolocation } = await import("@capacitor/geolocation");
    return (nativeAuthority ??= nativeLocationAuthority(Geolocation));
  }
  if (typeof navigator === "undefined" || !navigator.geolocation) throw locationError();
  return navigator.geolocation;
}

export function safeLocationDiagnostic(fix: LocationFix) {
  return {
    source: fix.source === "native" ? "native" : "web",
    accuracyMeters:
      Number.isFinite(fix.accuracy) && fix.accuracy >= 0 ? Math.round(fix.accuracy) : null,
    timestamp:
      Number.isFinite(fix.timestamp) && fix.timestamp > 0 ? Math.round(fix.timestamp) : null,
  };
}
export function canPromoteOriginFix(
  previous: LocationFix,
  next: LocationFix,
  unchanged: boolean,
  generating: boolean,
  now = Date.now(),
) {
  return (
    unchanged &&
    !generating &&
    Number.isFinite(next.accuracy) &&
    next.accuracy >= 0 &&
    next.accuracy < previous.accuracy &&
    next.timestamp > previous.timestamp &&
    next.timestamp <= now + 1000 &&
    now - next.timestamp <= 30_000
  );
}

/** Bounded session-only diagnostics, deliberately excluding coordinate values. */
export function recordLocationDiagnostic(fix: LocationFix): void {
  const diagnostic = safeLocationDiagnostic(fix);
  console.info("[origin-location]", diagnostic);
  try {
    const key = "scenik.locationDiagnostics.v1";
    const previous: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    const safePrevious = Array.isArray(previous)
      ? previous.slice(-19).flatMap((item) =>
          item && (item.source === "native" || item.source === "web")
            ? [
                {
                  source: item.source,
                  accuracyMeters:
                    typeof item.accuracyMeters === "number" &&
                    Number.isFinite(item.accuracyMeters) &&
                    item.accuracyMeters >= 0
                      ? item.accuracyMeters
                      : null,
                  timestamp:
                    typeof item.timestamp === "number" &&
                    Number.isFinite(item.timestamp) &&
                    item.timestamp > 0
                      ? item.timestamp
                      : null,
                },
              ]
            : [],
        )
      : [];
    sessionStorage.setItem(key, JSON.stringify([...safePrevious, diagnostic]));
  } catch {
    /* Diagnostics must never affect location acquisition. */
  }
}
export async function nativeLocationGranted(): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    const { Geolocation } = await import("@capacitor/geolocation");
    return (await Geolocation.checkPermissions()).location === "granted";
  } catch {
    return false;
  }
}
