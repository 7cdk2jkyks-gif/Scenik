import assert from "node:assert/strict";
import { test } from "node:test";
import {
  positionedDiscoveries,
  initialDiscoveryDisplay,
  advanceDiscoveryDisplay,
} from "./navigation-discovery";
import type { JourneyTimelineEvent } from "./journey-timeline";
const event = (name: string, lng: number, atSeconds: number): JourneyTimelineEvent => ({
  name,
  category: "Park",
  description: "Verified park along the route",
  atSeconds,
  hasVerifiedDisplayName: true,
  distanceToRouteMeters: 0,
  location: { lat: 0, lng },
});
const events = positionedDiscoveries(
  [event("First", 0.0002, 20), event("Second", 0.0008, 80)],
  "???gE",
);
test("only unambiguous verified stored locations produce contextual cards", () => {
  assert.equal(events.length, 2);
  assert.ok(Math.abs(events[0].fraction - 0.2) < 0.001);
  assert.deepEqual(
    positionedDiscoveries([{ ...event("Missing", 0.0002, 20), location: undefined }], "???gE"),
    [],
  );
  assert.deepEqual(
    positionedDiscoveries(
      [{ ...event("Unverified", 0.0002, 20), hasVerifiedDisplayName: false }],
      "???gE",
    ),
    [],
  );
  assert.deepEqual(positionedDiscoveries([event("Loop", 0.0002, 20)], "???gE?fE"), []);
});
test("start preview and approach windows are bounded, passing advances without visits", () => {
  const start = initialDiscoveryDisplay(10000);
  assert.equal(start.until, 18000);
  const near = advanceDiscoveryDisplay(
    start,
    events,
    { onRoute: true, percent: 10, timestamp: 11000 },
    10,
    11000,
  );
  assert.equal(near.phase, "approaching");
  const repeated = advanceDiscoveryDisplay(
    near,
    events,
    { onRoute: true, percent: 11, timestamp: 12000 },
    11,
    12000,
  );
  assert.equal(repeated.until, near.until);
  const passed = advanceDiscoveryDisplay(
    repeated,
    events,
    { onRoute: true, percent: 30, timestamp: 13000 },
    30,
    13000,
  );
  assert.equal(passed.index, 1);
  const back = advanceDiscoveryDisplay(
    passed,
    events,
    { onRoute: true, percent: 10, timestamp: 14000 },
    10,
    14000,
  );
  assert.equal(back.index, 1);
  const done = advanceDiscoveryDisplay(
    back,
    events,
    { onRoute: true, percent: 90, timestamp: 15000 },
    90,
    15000,
  );
  assert.equal(done.index, -1);
  assert.equal(done.until, 0);
});
test("off-route, stale, duplicate, future and absent GPS never advance discovery state", () => {
  const state = initialDiscoveryDisplay(10000);
  for (const progress of [
    null,
    { onRoute: false, percent: 90, timestamp: 10000 },
    { onRoute: true, percent: 90, timestamp: 1 },
    { onRoute: true, percent: 90, timestamp: 20000 },
  ])
    assert.equal(advanceDiscoveryDisplay(state, events, progress, 90, 10000), state);
  const accepted = advanceDiscoveryDisplay(
    state,
    events,
    { onRoute: true, percent: 10, timestamp: 10000 },
    10,
    10000,
  );
  assert.equal(
    advanceDiscoveryDisplay(
      accepted,
      events,
      { onRoute: true, percent: 90, timestamp: 10000 },
      90,
      10000,
    ),
    accepted,
  );
  assert.deepEqual(positionedDiscoveries([], "???gE"), []);
});
