import assert from "node:assert/strict";
import { test } from "node:test";
import { createNavigationCuePlayback } from "./navigation-cue-playback";
import { createNavigationTimingRecorder } from "./navigation-timing";
import { maneuverLabel, maneuverText } from "./navigation-guidance";

test("failed/cancelled cues retry only on a later current fresh fix, at most twice", () => {
  let now = 10000;
  const playback = createNavigationCuePlayback(() => now);
  const cue = { step: 2, threshold: 200, fixAt: now };
  playback.observe(cue);
  const first = playback.request(cue)!;
  first.onPlayback("started");
  assert.equal(playback.request(cue), null);
  playback.observe(null);
  first.onPlayback("cancelled");
  assert.equal(first.isCurrent(), false);
  assert.equal(playback.request(cue), null);
  now += 1000;
  playback.observe({ ...cue, fixAt: now });
  const second = playback.request({ ...cue, fixAt: now })!;
  assert.ok(second);
  first.onPlayback("completed"); // Late callback cannot complete the replacement attempt.
  second.onPlayback("failed");
  now += 1000;
  playback.observe({ ...cue, fixAt: now });
  assert.equal(playback.request({ ...cue, fixAt: now }), null);
});

test("completed cues, old distance zones, stale fixes and replaced sessions cannot replay", () => {
  let now = 10000;
  const playback = createNavigationCuePlayback(() => now);
  const cue = { step: 2, threshold: 20, fixAt: now };
  playback.observe(cue);
  const attempt = playback.request(cue)!;
  attempt.onPlayback("completed");
  now += 1000;
  playback.observe({ ...cue, fixAt: now });
  assert.equal(playback.request({ ...cue, fixAt: now }), null);
  playback.observe({ ...cue, threshold: 200, fixAt: now });
  assert.equal(playback.request({ ...cue, threshold: 200, fixAt: now }), null);
  playback.reset();
  assert.equal(attempt.isCurrent(), false);
  playback.observe({ ...cue, fixAt: now - 5001 });
  assert.equal(playback.request({ ...cue, fixAt: now - 5001 }), null);
  playback.observe({ ...cue, fixAt: now });
  const current = playback.request({ ...cue, fixAt: now })!;
  playback.observe({ step: 3, threshold: 200, fixAt: now });
  assert.equal(current.isCurrent(), false);
  assert.equal(playback.request({ ...cue, fixAt: now }), null); // A delayed React effect cannot replace the latest observed step.
  playback.observe(null);
  assert.equal(current.isCurrent(), false);
});

test("roundabout category is neutral; only verified provider text supplies exits", () => {
  for (const maneuver of ["ROUNDABOUT_LEFT", "ROUNDABOUT_RIGHT"]) {
    assert.equal(maneuverLabel(maneuver), "Roundabout");
    assert.equal(
      maneuverText({ distanceMeters: 10, maneuver, instruction: "Take the 3rd exit onto A1." }),
      "Take the 3rd exit onto A1.",
    );
    assert.equal(maneuverText({ distanceMeters: 10, maneuver }), "Follow the roundabout signs.");
  }
});

test("timing diagnostics are bounded and omit unknown text, coordinates and identifiers", () => {
  let output: object[] = [];
  const record = createNavigationTimingRecorder(
    (events) => {
      output = events;
    },
    () => 12345,
  );
  for (let i = 0; i < 310; i++)
    record({
      event: "gps",
      state: "accepted",
      fixAt: i,
      latitude: 50,
      text: "private road",
      id: "account",
    } as Parameters<typeof record>[0]);
  assert.equal(output.length, 300);
  assert.deepEqual(output[0], { at: 12345, event: "gps", state: "accepted", fixAt: 10 });
  const json = JSON.stringify(output);
  for (const forbidden of ["latitude", "private road", "account"])
    assert.ok(!json.includes(forbidden));
});
