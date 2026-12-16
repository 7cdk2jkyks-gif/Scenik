import assert from "node:assert/strict";
import { test } from "node:test";
import { remainingRouteSeconds } from "./navigation-eta";
import { directions } from "./offline-cache";

const steps = [
  { distanceMeters: 9000, durationSeconds: 600 },
  { distanceMeters: 1000, durationSeconds: 900 },
];
test("short slow final roads retain their time instead of the route average", () => {
  assert.equal(remainingRouteSeconds(1000, 10000, 1500, steps, true), 900);
  assert.equal(remainingRouteSeconds(900, 10000, 1500, steps, true), 810);
  assert.equal(remainingRouteSeconds(900, 10000, 1500, steps, true), 810);
  assert.equal(remainingRouteSeconds(0, 10000, 1500, steps, true), 0);
});
test("traffic-aware total is retained without treating static steps as live traffic", () => {
  assert.equal(remainingRouteSeconds(10000, 10000, 1800, steps, true), 1800);
  assert.equal(remainingRouteSeconds(1000, 10000, 1800, steps, true), 1080);
});
test("off-route positions have no ETA; replacement route uses its own durations", () => {
  assert.equal(remainingRouteSeconds(100, 10000, 1500, steps, false), null);
  assert.equal(
    remainingRouteSeconds(1000, 2000, 600, [{ distanceMeters: 2000, durationSeconds: 600 }], true),
    300,
  );
});
test("legacy or incomplete timing falls back without dropping unknown steps", () => {
  for (const incomplete of [
    undefined,
    [],
    [{ distanceMeters: 1000 }],
    [{ distanceMeters: 1000, durationSeconds: 0 }],
  ])
    assert.equal(remainingRouteSeconds(1000, 10000, 1500, incomplete, true), 150);
});
test("checkpoint route schema retains timing for recovery without stored ETA history", () => {
  const restored = directions.parse(
    JSON.parse(
      JSON.stringify({
        encodedPolyline: "???gE",
        distance: "10 km",
        duration: "25 min",
        distanceMeters: 10000,
        durationSeconds: 1500,
        steps: steps.map((step) => ({
          ...step,
          instruction: "Continue",
          distance: "",
          duration: "",
        })),
      }),
    ),
  );
  assert.equal(
    remainingRouteSeconds(
      1000,
      restored.distanceMeters,
      restored.durationSeconds,
      restored.steps,
      true,
    ),
    900,
  );
});
