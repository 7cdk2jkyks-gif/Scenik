import { test } from "node:test";
import assert from "node:assert/strict";
import {
  verifiedManeuverPositions,
  positionedManeuver,
  maneuverText,
  navigationCue,
} from "./navigation-guidance";
import { boundedGeneration, generationErrorMessage } from "./generation-feedback";
const path = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 0.001 },
  { lat: 0, lng: 0.002 },
];
const cum = [0, 111.19492664455875, 222.3898532891175];
const steps = [
  { distanceMeters: 900, maneuver: "DEPART", startLat: 0, startLng: 0 },
  { distanceMeters: 900, maneuver: "TURN_LEFT", startLat: 0, startLng: 0.001 },
  {
    distanceMeters: 0,
    maneuver: "ROUNDABOUT_RIGHT",
    startLat: 0,
    startLng: 0.002,
    instruction: "Take exit 11 toward Town Centre",
  },
];
test("provider positions override distorted distances and reveal the first turn in advance", () => {
  const positions = verifiedManeuverPositions(steps, path, cum);
  assert.ok(positions);
  assert.equal(positionedManeuver(steps, positions, 0)?.stepIndex, 1);
  assert.ok(
    Math.abs(positionedManeuver(steps, positions, 0)!.distanceToManeuverMeters - 111.195) < 0.01,
  );
  assert.equal(positionedManeuver(steps, positions, 121)?.stepIndex, 2);
  assert.equal(maneuverText(steps[2]), steps[2].instruction);
});
test("missing, reversed, off-path and repeated-road positions fail closed", () => {
  assert.equal(verifiedManeuverPositions([{ distanceMeters: 1 }], path, cum), null);
  assert.equal(verifiedManeuverPositions([steps[2], steps[1]], path, cum), null);
  assert.equal(verifiedManeuverPositions([{ ...steps[1], startLat: 0.01 }], path, cum), null);
  assert.equal(
    verifiedManeuverPositions([steps[1]], [...path, path[0]], [...cum, cum[2] * 2]),
    null,
  );
  assert.equal(positionedManeuver(steps, null, 0), null);
  assert.equal(positionedManeuver([{ distanceMeters: 1 }], [0], 0), null);
});
test("cue distances describe current distance, without invented exits or lanes", () => {
  assert.equal(navigationCue(75, "km")?.prefix, "In about 80 metres, ");
  assert.equal(navigationCue(75, "mi")?.prefix, "In about 80 yards, ");
  assert.equal(navigationCue(10, "km")?.prefix, "");
  assert.equal(navigationCue(NaN, "km"), null);
  assert.equal(
    maneuverText({ distanceMeters: 1, maneuver: "ROUNDABOUT_LEFT" }),
    "Follow the roundabout signs.",
  );
});
test("deadline includes stuck preparation and aborts without running generation", async () => {
  const controller = new AbortController();
  let generated = false;
  await assert.rejects(
    boundedGeneration(
      controller,
      async () => {
        await new Promise(() => {});
        generated = true;
      },
      5,
    ),
    /timed out/,
  );
  assert.equal(controller.signal.aborted, true);
  assert.equal(generated, false);
});
test("success and server denials survive, cancellation and arbitrary errors remain visible", async () => {
  assert.equal(await boundedGeneration(new AbortController(), async () => 42, 50), 42);
  await assert.rejects(
    boundedGeneration(new AbortController(), async () => {
      throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
    }),
    /SCENIK_SUBSCRIPTION_REQUIRED/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    boundedGeneration(controller, async () => 42),
    /interrupted/,
  );
  for (const error of [undefined, null, "", {}, new Error("")])
    assert.ok(generationErrorMessage(error).length);
  assert.equal(
    generationErrorMessage({ message: "INTRODUCTORY_IOS_REQUIRED" }),
    "INTRODUCTORY_IOS_REQUIRED",
  );
});

test("late preparation cannot start generation after the deadline", async () => {
  const controller = new AbortController();
  let release!: () => void;
  let generated = false;
  const preparation = new Promise<void>((resolve) => {
    release = resolve;
  });
  await assert.rejects(
    boundedGeneration(
      controller,
      async () => {
        await preparation;
        controller.signal.throwIfAborted();
        generated = true;
      },
      5,
    ),
    /timed out/,
  );
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(generated, false);
});
