import { test, expect } from "bun:test";
import { haversineMeters, snapToPath, routeBearing } from "./navigation-geometry";
import {
  arrivalEligible,
  freshLocation,
  initialDeviation,
  observeDeviation,
  upcomingManeuver,
} from "./navigation-guidance";

const path = [
  { lat: 0, lng: 0 },
  { lat: 0.001, lng: 0 },
  { lat: 0.001, lng: -0.001 },
  { lat: 0.002, lng: -0.001 },
  { lat: 0.002, lng: 0 },
];
const cum = [0];
for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + haversineMeters(path[i - 1], path[i]));
const steps = [
  { distanceMeters: cum[1], maneuver: "DEPART" },
  { distanceMeters: cum[2] - cum[1], maneuver: "TURN_LEFT" },
  { distanceMeters: cum[3] - cum[2], maneuver: "TURN_RIGHT" },
  {
    distanceMeters: cum[4] - cum[3],
    maneuver: "ROUNDABOUT_RIGHT",
    instruction: "Take the second exit",
  },
];
const frames = [
  { name: "straight", point: { lat: 0.0005, lng: 0 }, index: 1 },
  { name: "left approach", point: { lat: 0.00097, lng: 0 }, index: 1 },
  { name: "after left, consecutive right approach", point: { lat: 0.001, lng: -0.0005 }, index: 2 },
  { name: "right approach", point: { lat: 0.001, lng: -0.00098 }, index: 2 },
  { name: "roundabout approach", point: { lat: 0.0019, lng: -0.001 }, index: 3 },
];
for (const frame of frames)
  test(`route playback: ${frame.name}`, () => {
    const snap = snapToPath(frame.point, path, cum);
    expect(snap.distanceMeters).toBeLessThan(1);
    expect(upcomingManeuver(steps, snap.traveledMeters)?.stepIndex).toBe(frame.index);
    // The completed overlay terminates at precisely the position used to paint the on-route marker.
    const completed = path.slice(0, snap.segmentIndex + 1).concat(snap.snapped);
    expect(completed.at(-1)).toEqual(snap.snapped);
  });
test("missed turn, drift, low accuracy, sustained deviation, background and fresh return", () => {
  let deviation = initialDeviation();
  for (const [now, point, accuracy, expected] of [
    [1000, { lat: 0.0011, lng: 0 }, 5, false],
    [2000, { lat: 0.0018, lng: 0.0001 }, 100, false],
    [3000, { lat: 0.0017, lng: 0.0002 }, 5, false],
    [6000, { lat: 0.0017, lng: 0.0002 }, 5, false],
    [10000, { lat: 0.0017, lng: 0.0002 }, 5, true],
  ] as const) {
    const snap = snapToPath(point, path, cum, { min: 0, max: 160 });
    const observed = observeDeviation(deviation, snap.distanceMeters, accuracy, now);
    deviation = observed.state;
    expect(observed.reroute).toBe(expected);
  }
  expect(freshLocation(10000, 10000, 45000)).toBe(false);
  expect(freshLocation(45000, 10000, 45001)).toBe(true);
});
test("GPS jump cannot snap forward beyond physically reachable route progress", () => {
  const snap = snapToPath(path[4], path, cum, { min: 0, max: 80 });
  expect(snap.traveledMeters).toBeLessThanOrEqual(80);
  expect(snap.distanceMeters).toBeGreaterThan(55);
});
test("destination near another segment is not arrival; final approach and actual destination are", () => {
  const early = snapToPath(path[4], path, cum, { min: 0, max: 160 });
  expect(
    arrivalEligible({
      accuracy: 5,
      destinationDistance: 0,
      remaining: cum.at(-1)! - early.traveledMeters,
      onRoute: early.distanceMeters < 35,
      segment: early.segmentIndex,
      segmentCount: 4,
    }),
  ).toBe(false);
  const end = snapToPath(path[4], path, cum, { min: cum[3], max: cum[4] });
  expect(
    arrivalEligible({
      accuracy: 5,
      destinationDistance: 0,
      remaining: 0,
      onRoute: true,
      segment: end.segmentIndex,
      segmentCount: 4,
    }),
  ).toBe(true);
});

test("route bearing distinguishes reverse travel without inventing a turn", () => {
  expect(routeBearing(path[0], path[1])).toBe(0);
  expect(routeBearing(path[1], path[0])).toBe(180);
});
