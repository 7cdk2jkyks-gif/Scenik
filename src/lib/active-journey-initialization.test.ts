import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeActiveJourney } from "./active-journey-initialization";

const timing = { deadline: 20, drain: 200, backoff: [1, 2] };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("late boot is drained without overlap and its lease is discarded", async () => {
  let calls = 0;
  let resolve!: (reply: { document: number }) => void;
  const first = new Promise<{ document: number }>((r) => (resolve = r));
  const result = initializeActiveJourney(async () => {
    calls++;
    return calls === 1 ? first : { document: 2 };
  }, timing);
  await wait(40);
  assert.equal(calls, 1);
  resolve({ document: 1 });
  assert.deepEqual(await result, { document: 2 });
  assert.equal(calls, 2);
});

test("transient rejected boot recovers with bounded retries", async () => {
  let calls = 0;
  const result = await initializeActiveJourney(async () => {
    if (++calls < 3) throw new Error("Temporary bridge transport failure");
    return { document: 3 };
  }, timing);
  assert.equal(result.document, 3);
  assert.equal(calls, 3);
});

test("exhaustion is bounded and never retries indefinitely", async () => {
  let calls = 0;
  await assert.rejects(
    initializeActiveJourney(async () => {
      calls++;
      throw new Error("Temporary bridge transport failure");
    }, timing),
  );
  assert.equal(calls, 3);
});

test("unsettled boot fails closed; a late reply cannot launch another attempt", async () => {
  let calls = 0;
  let resolve!: (reply: { document: number }) => void;
  await assert.rejects(
    initializeActiveJourney(
      () => {
        calls++;
        return new Promise((r) => (resolve = r));
      },
      { ...timing, drain: 20 },
    ),
  );
  resolve({ document: 1 });
  await wait(10);
  assert.equal(calls, 1);
});

test("invalid configuration, authorization and malformed replies are never retried", async () => {
  for (const failure of [
    "Permission denied",
    new Error("ACTIVE_JOURNEY_REJECTED"),
    new Error("Invalid configuration"),
    new Error("Permission denied"),
    Object.assign(new Error("Bridge failure"), { code: "UNIMPLEMENTED" }),
    Object.assign(new Error("Bridge failure"), { code: "UNAUTHORIZED" }),
    { document: 0 },
    { document: "1" },
  ]) {
    let calls = 0;
    await assert.rejects(
      initializeActiveJourney(async () => {
        calls++;
        if (failure instanceof Error || typeof failure === "string") throw failure;
        return failure as { document: number };
      }, timing),
    );
    assert.equal(calls, 1);
  }
});
