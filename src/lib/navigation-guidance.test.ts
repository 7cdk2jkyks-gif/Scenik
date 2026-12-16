import { describe, test, expect } from "bun:test";
import {
  maneuverText,
  upcomingManeuver,
  navigationCue,
  initialDeviation,
  observeDeviation,
  freshLocation,
  arrivalEligible,
} from "./navigation-guidance";
import { beginArrivalTracking, observeArrival } from "./journey-completion";

describe("authoritative guidance playback", () => {
  const steps = [
    { distanceMeters: 100, maneuver: "DEPART" },
    { distanceMeters: 150, maneuver: "TURN_LEFT", instruction: "Turn right (contradictory text)" },
    { distanceMeters: 200, maneuver: "TURN_RIGHT" },
    { distanceMeters: 80, maneuver: "ROUNDABOUT_LEFT", instruction: "Take the second exit" },
  ];
  test("provider directions control identical visible and spoken wording", () => {
    expect(maneuverText(steps[1])).toBe("Turn left.");
    expect(maneuverText(steps[2])).toBe("Turn right.");
    expect(maneuverText(steps[3])).toBe("Take the second exit");
  });
  test("consecutive maneuvers apply at step starts, never step ends", () => {
    const frames = [
      { at: 0, index: 0, distance: 0 },
      { at: 20, index: 1, distance: 80 },
      { at: 95, index: 1, distance: 5 },
      { at: 111, index: 2, distance: 139 },
      { at: 245, index: 2, distance: 5 },
      { at: 265, index: 3, distance: 185 },
      { at: 460, index: null, distance: null },
    ];
    for (const f of frames) {
      const state = upcomingManeuver(steps, f.at);
      expect(state?.stepIndex ?? null).toBe(f.index);
      expect(state?.distanceToManeuverMeters ?? null).toBe(f.distance);
    }
  });
  test("jumping into turn-now emits only nearest cue", () => {
    expect(navigationCue(8, "km")).toEqual({ threshold: 20, prefix: "" });
    expect(navigationCue(250, "km")?.threshold).toBe(500);
  });
  test("off-route requires sustained accurate deviation and holds a 60-second budget cooldown", () => {
    let state = initialDeviation();
    for (const now of [1000, 4000]) {
      const r = observeDeviation(state, 100, 5, now);
      state = r.state;
      expect(r.reroute).toBe(false);
    }
    const r = observeDeviation(state, 100, 5, 7000);
    expect(r.reroute).toBe(true);
    expect(observeDeviation(r.state, 100, 5, 8000).reroute).toBe(false);
    expect(observeDeviation(r.state, 100, 100, 70000).reroute).toBe(false);
    expect(observeDeviation(r.state, 5, 5, 70000).state.samples).toBe(0);
  });
  test("background stale, duplicate and future fixes rejected; fresh resume accepted", () => {
    expect(freshLocation(1000, 900, 10000)).toBe(false);
    expect(freshLocation(10000, 10000, 10001)).toBe(false);
    expect(freshLocation(20000, 900, 10000)).toBe(false);
    expect(freshLocation(10000, 900, 10001)).toBe(true);
  });
  test("passing nearby on another route segment or poor accuracy never arrives", () => {
    const good = {
      accuracy: 5,
      destinationDistance: 8,
      remaining: 10,
      onRoute: true,
      segment: 9,
      segmentCount: 10,
    };
    expect(arrivalEligible(good)).toBe(true);
    for (const diff of [
      { segment: 1 },
      { accuracy: 70 },
      { onRoute: false },
      { remaining: 90 },
      { destinationDistance: 60 },
    ])
      expect(arrivalEligible({ ...good, ...diff })).toBe(false);
  });
  test("99 percent remains incomplete without physical arrival evidence", () => {
    let state = beginArrivalTracking("a");
    state = observeArrival(state, "a", { onRoute: true, percent: 10, remainingMeters: 1000 });
    for (let i = 0; i < 4; i++)
      state = observeArrival(state, "a", {
        onRoute: true,
        percent: 99,
        remainingMeters: 0,
        arrivalEligible: false,
      });
    expect(state.completed).toBe(false);
    for (let i = 0; i < 2; i++)
      state = observeArrival(state, "a", {
        onRoute: true,
        percent: 99,
        remainingMeters: 10,
        arrivalEligible: true,
      });
    expect(state.completed).toBe(true);
  });
});
