import assert from "node:assert/strict";
import { test } from "node:test";
import { withNavigationDeadline } from "./navigation-deadline";
import { initializeActiveJourney } from "./active-journey-initialization";

test("browser timer receivers permit boot acknowledgement and retain deadline cleanup", async () => {
  const schedule = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  const live = new Set<ReturnType<typeof setTimeout>>();
  globalThis.setTimeout = function (this: unknown, callback: () => void, delay?: number) {
    assert.equal(this, globalThis, "browser timers require the global receiver");
    const id = schedule(callback, delay);
    live.add(id);
    return id;
  } as typeof setTimeout;
  globalThis.clearTimeout = function (this: unknown, id: ReturnType<typeof setTimeout>) {
    assert.equal(this, globalThis, "timer cleanup requires the global receiver");
    live.delete(id);
    clear(id);
  } as typeof clearTimeout;
  try {
    assert.deepEqual(await initializeActiveJourney(async () => ({ document: 1 })), {
      document: 1,
    });
    assert.equal(live.size, 0);
    let signal!: AbortSignal;
    await assert.rejects(
      withNavigationDeadline((s) => {
        signal = s;
        return new Promise(() => {});
      }, 5),
      /NAVIGATION_REQUEST_EXPIRED/,
    );
    assert.equal(signal.aborted, true);
    assert.equal(live.size, 0);
  } finally {
    globalThis.setTimeout = schedule;
    globalThis.clearTimeout = clear;
    for (const id of live) clear(id);
  }
});
