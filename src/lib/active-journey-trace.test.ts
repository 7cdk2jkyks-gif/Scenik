import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCheckpointTrace,
  checkpointFailureReason,
  traceCheckpoint,
} from "./active-journey-trace";
import { initializeActiveJourney } from "./active-journey-initialization";

test("trace is bounded, allowlisted and returns copies without error contents", () => {
  const trace = createCheckpointTrace();
  for (let i = 0; i < 60; i++) trace.record("boot_request", i, 1);
  assert.equal(trace.read().length, 40);
  assert.deepEqual(Object.keys(trace.read()[0]).sort(), [
    "attempt",
    "elapsedMs",
    "hidden",
    "stage",
  ]);
  trace.read()[0].elapsedMs = 9999;
  assert.equal(trace.read()[0].elapsedMs, 20);
  trace.record("private route/account" as never);
  trace.record("boot_failed", NaN);
  assert.equal(trace.read().length, 40);
  assert.equal(checkpointFailureReason(new Error("private route/account/token")), "other");
  assert.equal(checkpointFailureReason(new Error("NAVIGATION_REQUEST_EXPIRED")), "timeout");
  assert.equal(checkpointFailureReason(new Error("ACTIVE_JOURNEY_REJECTED")), "native_rejected");
});

test("unpaused delayed boot trace separates timeout, late reply and retry", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const browser: { __scenikCheckpointTrace?: () => Array<{ stage: string; reason?: string }> } = {};
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  try {
    let calls = 0;
    const result = await initializeActiveJourney(
      async () => {
        if (++calls === 1) await new Promise((resolve) => setTimeout(resolve, 40));
        return { document: calls };
      },
      { deadline: 20, drain: 200, backoff: [1, 2] },
    );
    assert.equal(result.document, 2);
    const events = browser.__scenikCheckpointTrace!();
    assert.deepEqual(
      events.map((e) => e.stage),
      ["boot_request", "boot_failed", "boot_reply", "boot_retry", "boot_request", "boot_reply"],
    );
    assert.equal(events[1].reason, "timeout");
    Object.freeze(browser);
    assert.doesNotThrow(() => traceCheckpoint("bind_request"));
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
