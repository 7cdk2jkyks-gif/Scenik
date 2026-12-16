import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  normalizeHeading,
  shortestAngle,
  interpolateHeading,
  reliableCourse,
  markerMode,
  screenHeading,
  createPositionPresenter,
  positionIcon,
} from "./navigation-position";

const fix = { heading: 359, speed: 10, accuracy: 5, timestamp: 1000 };
test("camera bearing follows accepted samples at a bounded cadence, never animation or camera events", () => {
  let now = 10000;
  let frame: (() => void) | undefined;
  const bearings: number[] = [];
  const p = createPositionPresenter(
    () => {},
    0,
    () => 0,
    {
      now: () => now,
      frame: (cb) => {
        frame = cb;
        return 1;
      },
      cancelFrame: () => {
        frame = undefined;
      },
      timer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      cancelTimer() {},
    },
    (bearing) => {
      bearings.push(bearing);
    },
  );
  p.setNavigation(true);
  p.update({ ...fix, heading: 0, timestamp: now });
  now += 100;
  p.update({ ...fix, heading: 90, timestamp: now });
  now += 90;
  frame?.();
  p.cameraChanged();
  expect(bearings).toEqual([0]);
  now += 110;
  p.update({ ...fix, heading: 90, timestamp: now });
  expect(bearings).toEqual([0, 90]);
  now += 300;
  p.update({ ...fix, heading: 180, speed: 0, timestamp: now });
  p.cameraChanged();
  expect(bearings).toEqual([0, 90]);
  p.destroy();
});
describe("navigation position presentation", () => {
  test("normalizes finite angles and rejects invalid numbers", () => {
    expect(normalizeHeading(-1)).toBe(359);
    expect(normalizeHeading(721)).toBe(1);
    expect(normalizeHeading(NaN)).toBeNull();
    expect(normalizeHeading(Infinity)).toBeNull();
  });
  test("takes the short arc across north in both directions", () => {
    expect(shortestAngle(359, 0)).toBe(1);
    expect(shortestAngle(0, 359)).toBe(-1);
    expect(interpolateHeading(359, 0, 0.5)).toBe(359.5);
    expect(interpolateHeading(0, 359, 0.5)).toBe(359.5);
    expect(interpolateHeading(350, 10, 0.5)).toBe(0);
  });
  test("only fresh moving accurate GPS course is reliable", () => {
    expect(reliableCourse(fix, 1000)?.heading).toBe(359);
    for (const heading of [null, NaN, Infinity, -1, 360])
      expect(reliableCourse({ ...fix, heading }, 1000)).toBeNull();
    for (const speed of [null, NaN, 0, 1])
      expect(reliableCourse({ ...fix, speed }, 1000)).toBeNull();
    for (const accuracy of [NaN, -1, 41])
      expect(reliableCourse({ ...fix, accuracy }, 1000)).toBeNull();
    expect(reliableCourse(fix, 4000)).toBeNull();
    expect(reliableCourse(fix, 500)).toBeNull();
  });
  test("navigation shows a visible neutral position without accepted heading", () => {
    expect(markerMode(false, fix, 1000, true)).toBe("planning");
    expect(markerMode(true, null, 1000, false)).toBe("neutral");
    expect(markerMode(true, fix, 1000, true)).toBe("directional");
    expect(markerMode(true, fix, 2000, false)).toBe("neutral");
    expect(markerMode(true, fix, 4000, false)).toBe("neutral");
    expect(positionIcon("neutral", 20, 0).fillOpacity).toBe(1);
    expect(positionIcon("neutral", 20, 0).path).toBe(0);
  });
  test("north-up, heading-up and manual camera rotation apply bearing once", () => {
    expect(screenHeading(90, 0)).toBe(90);
    expect(screenHeading(90, 90)).toBe(0);
    expect(screenHeading(0, 90)).toBe(270);
    expect(screenHeading(359, 1)).toBe(358);
  });
  test("presenter animates without React, expires without new fixes and cleans up", () => {
    let now = 1000;
    let frame: (() => void) | null = null;
    let timer: (() => void) | null = null;
    let camera = 0;
    const paints: Array<ReturnType<typeof positionIcon>> = [];
    const p = createPositionPresenter(
      (icon) => paints.push(icon),
      0,
      () => camera,
      {
        now: () => now,
        frame: (cb) => {
          frame = cb;
          return 1;
        },
        cancelFrame: () => {
          frame = null;
        },
        timer: (cb) => {
          timer = cb;
          return 1 as unknown as ReturnType<typeof setTimeout>;
        },
        cancelTimer: () => {
          timer = null;
        },
      },
    );
    p.setNavigation(true);
    p.update(fix);
    p.update({ ...fix, heading: 10 });
    now += 90;
    (frame as unknown as () => void)();
    expect(paints.at(-1)?.rotation).toBeCloseTo(4.5);
    camera = 90;
    p.cameraChanged();
    expect(paints.at(-1)?.rotation).toBeCloseTo(274.5);
    p.update({ ...fix, heading: 180, speed: 0 });
    expect(paints.at(-1)?.fillOpacity).toBe(1);
    expect(paints.at(-1)?.path).toBe(0);
    now = 4000;
    (timer as unknown as () => void)();
    expect(paints.at(-1)?.path).toBe(0);
    p.update({ ...fix, heading: 180, timestamp: now });
    expect(paints.at(-1)?.rotation).toBe(90);
    p.setNavigation(false);
    expect(paints.at(-1)?.fillColor).toBe("#1a73e8");
    p.destroy();
    expect(frame).toBeNull();
    expect(timer).toBeNull();
  });
  test("sensor presentation has no routing or provider dependencies", () => {
    const source = readFileSync(new URL("./navigation-position.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(
      /fetch\(|createServerFn|supabase|computeRoutes|encodedPolyline|snapToPath|setCenter|watchPosition/,
    );
  });
});

test("device heading gives an arrow before motion; course takes priority and camera follows once", () => {
  let now = 10000;
  let camera = 0;
  let icon = positionIcon("neutral", 0, 0);
  let following = true;
  const p = createPositionPresenter(
    (i) => {
      icon = i;
    },
    0,
    () => camera,
    {
      now: () => now,
      frame: (cb) => {
        cb();
        return 1;
      },
      cancelFrame() {},
      timer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      cancelTimer() {},
    },
    (bearing) => {
      if (following) camera = bearing;
    },
  );
  p.setNavigation(true);
  p.deviceHeading(90, 5, now);
  expect(typeof icon.path).toBe("string");
  expect(camera).toBe(90);
  expect(icon.rotation).toBe(0);
  following = false;
  camera = 45;
  p.cameraChanged();
  expect(icon.rotation).toBe(45);
  following = true;
  p.resumeFollowing();
  expect(camera).toBe(90);
  expect(icon.rotation).toBe(0);
  now += 4000;
  p.update({ heading: 180, speed: 10, accuracy: 5, timestamp: now });
  expect(camera).toBe(180);
  p.deviceHeading(270, 5, now);
  expect(camera).toBe(180);
  p.destroy();
});

test("course-less location updates retain independently accepted true heading until stale", () => {
  let now = 10000;
  let icon = positionIcon("neutral", 0, 0);
  const p = createPositionPresenter(
    (value) => {
      icon = value;
    },
    0,
    () => 0,
    {
      now: () => now,
      frame: () => 1,
      cancelFrame() {},
      timer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      cancelTimer() {},
    },
  );
  p.setNavigation(true);
  p.deviceHeading(90, 5, now);
  p.update({ heading: null, speed: 0, accuracy: 5, timestamp: now });
  expect(typeof icon.path).toBe("string");
  expect(icon.rotation).toBe(90);
  now += 2600;
  p.update({ heading: null, speed: 0, accuracy: 5, timestamp: now });
  expect(icon.path).toBe(0);
  p.deviceHeading(-1, 5, now);
  expect(icon.path).toBe(0);
  p.update({ heading: 180, speed: 10, accuracy: 5, timestamp: now });
  expect(typeof icon.path).toBe("string");
  p.destroy();
});
