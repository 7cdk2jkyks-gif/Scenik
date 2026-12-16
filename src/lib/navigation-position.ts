import type { MarkerDiagnostic, MarkerReason } from "./marker-diagnostics";
/** Presentation only: GPS course is never inferred from the planned route. */
export type CourseFix = {
  heading: number | null;
  speed: number | null;
  accuracy: number;
  timestamp: number;
};
export type ReliableCourse = { heading: number; timestamp: number } | null;
export const COURSE_HOLD_MS = 3000;
export const ROTATION_MS = 180;

export function normalizeHeading(degrees: number): number | null {
  return Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : null;
}

export function shortestAngle(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

export function interpolateHeading(from: number, to: number, progress: number): number {
  return normalizeHeading(from + shortestAngle(from, to) * Math.max(0, Math.min(1, progress)))!;
}

export function reliableCourse(fix: CourseFix, now: number): ReliableCourse {
  if (
    fix.heading == null ||
    !Number.isFinite(fix.heading) ||
    fix.heading < 0 ||
    fix.heading >= 360 ||
    fix.speed == null ||
    !Number.isFinite(fix.speed) ||
    fix.speed < 1.5 ||
    !Number.isFinite(fix.accuracy) ||
    fix.accuracy < 0 ||
    fix.accuracy > 40 ||
    !Number.isFinite(fix.timestamp) ||
    now < fix.timestamp ||
    now - fix.timestamp > 2500
  )
    return null;
  return { heading: fix.heading, timestamp: fix.timestamp };
}

export function markerMode(nav: boolean, last: ReliableCourse, now: number, reliable: boolean) {
  if (!nav) return "planning";
  if (!last || !reliable || now < last.timestamp || now - last.timestamp >= COURSE_HOLD_MS)
    return "neutral";
  return "directional";
}

// Marker symbols are screen-oriented. Subtract the camera bearing exactly once.
export function screenHeading(course: number, mapHeading: number): number {
  return normalizeHeading(course - (normalizeHeading(mapHeading) ?? 0))!;
}

export function positionIcon(
  mode: ReturnType<typeof markerMode>,
  rotation: number,
  circle: number,
) {
  const arrow = mode === "directional";
  return {
    path: arrow ? "M 0,-14 L 10,11 Q 10,13 8,12 L 0,7 L -8,12 Q -10,13 -10,11 Z" : circle,
    scale: arrow ? 1 : 8,
    rotation: arrow ? rotation : 0,
    fillColor: mode === "planning" ? "#1a73e8" : "#b6532b",
    fillOpacity: 1,
    strokeColor: "#ffffff",
    strokeWeight: 3,
  };
}

type Clock = {
  now(): number;
  frame(callback: () => void): number;
  cancelFrame(id: number): void;
  timer(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  cancelTimer(id: ReturnType<typeof setTimeout>): void;
};
const clock: Clock = {
  now: () => Date.now(),
  frame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
  timer: (cb, ms) => setTimeout(cb, ms),
  cancelTimer: (id) => clearTimeout(id),
};

/** Mutates only the marker icon/title; no React state, GPS watcher or map camera updates. */
export function createPositionPresenter(
  paint: (icon: ReturnType<typeof positionIcon>, title: string) => void,
  circle: number,
  cameraHeading: () => number,
  time: Clock = clock,
  followBearing?: (heading: number) => void,
  diagnose?: (diagnostic: MarkerDiagnostic) => void,
) {
  let nav = false;
  let reason: MarkerReason = "NO_FIX";
  let last: ReliableCourse = null;
  let reliable = false;
  let displayed = 0;
  let lastCourseAt = -Infinity;
  let device: ReliableCourse = null;
  let latestFix: CourseFix | null = null;
  let frame: number | null = null;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  let lastCameraAt = -Infinity;
  let lastCameraBearing: number | null = null;
  const follow = () => {
    if (!nav || !reliable || !last || markerMode(nav, last, time.now(), reliable) !== "directional")
      return;
    if (
      time.now() - lastCameraAt < 250 ||
      (lastCameraBearing !== null && Math.abs(shortestAngle(lastCameraBearing, last.heading)) < 2)
    )
      return;
    lastCameraAt = time.now();
    lastCameraBearing = last.heading;
    followBearing?.(last.heading);
  };
  const render = () => {
    const mode = markerMode(nav, last, time.now(), reliable);
    diagnose?.({ marker: mode, reason: nav ? reason : "PLANNING" });
    paint(
      positionIcon(mode, screenHeading(displayed, cameraHeading()), circle),
      mode === "directional"
        ? "Your position and heading"
        : mode === "neutral"
          ? "Direction unavailable — wait before setting off"
          : "Your location",
    );
  };
  const cancel = () => {
    if (frame !== null) time.cancelFrame(frame);
    frame = null;
  };
  const expire = () => {
    if (expiry !== null) time.cancelTimer(expiry);
    expiry = last
      ? time.timer(
          () => {
            expiry = null;
            reliable = false;
            reason = "HEADING_EXPIRED";
            cancel();
            render();
          },
          Math.max(0, last.timestamp + COURSE_HOLD_MS - time.now()),
        )
      : null;
  };
  const presenter = {
    update(fix: CourseFix | null, rejection?: MarkerReason) {
      latestFix = fix;
      const course = fix ? reliableCourse(fix, time.now()) : null;
      const compass =
        device && time.now() >= device.timestamp && time.now() - device.timestamp < 2500
          ? device
          : null;
      const next = course ?? compass;
      reliable = next !== null;
      reason = next
        ? "HEADING_ACCEPTED"
        : !fix
          ? (rejection ?? "NO_FIX")
          : fix.heading == null ||
              !Number.isFinite(fix.heading) ||
              fix.heading < 0 ||
              fix.heading >= 360
            ? "INVALID_HEADING"
            : !Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > 40
              ? "LOW_ACCURACY"
              : fix.speed == null || !Number.isFinite(fix.speed) || fix.speed < 1.5
                ? "NOT_MOVING"
                : "STALE_FIX";
      if (next) {
        if (course) lastCourseAt = course.timestamp;
        const fresh = !last || time.now() - last.timestamp >= COURSE_HOLD_MS;
        const from = displayed;
        last = next;
        cancel();
        if (fresh || !nav) displayed = next.heading;
        else if (Math.abs(shortestAngle(from, next.heading)) >= 2) {
          const start = time.now();
          const animate = () => {
            const progress = Math.min(1, (time.now() - start) / ROTATION_MS);
            displayed = interpolateHeading(from, next.heading, progress);
            render();
            frame = progress < 1 ? time.frame(animate) : null;
          };
          frame = time.frame(animate);
        }
      } else cancel();
      expire();
      follow();
      render();
    },
    deviceHeading(heading: number, accuracy: number, timestamp: number) {
      if (
        time.now() - lastCourseAt < 2500 ||
        accuracy < 0 ||
        accuracy > 20 ||
        !Number.isFinite(accuracy)
      ) {
        diagnose?.({
          marker: markerMode(nav, last, time.now(), reliable),
          reason: "DEVICE_HEADING_REJECTED",
        });
        return;
      }
      if (
        !Number.isFinite(heading) ||
        heading < 0 ||
        heading >= 360 ||
        !Number.isFinite(timestamp) ||
        timestamp > time.now() ||
        time.now() - timestamp > 2500
      )
        return;
      device = { heading, timestamp };
      presenter.update(latestFix);
    },
    setNavigation(active: boolean) {
      nav = active;
      if (!nav) cancel();
      follow();
      render();
    },
    cameraChanged: render,
    resumeFollowing() {
      lastCameraAt = -Infinity;
      lastCameraBearing = null;
      follow();
      render();
    },
    destroy() {
      cancel();
      if (expiry !== null) time.cancelTimer(expiry);
      expiry = null;
    },
  };
  return presenter;
}
