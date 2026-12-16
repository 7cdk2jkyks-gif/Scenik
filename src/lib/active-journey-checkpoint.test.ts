import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeActiveJourney } from "./active-journey-initialization";
import {
  createActiveJourneyMemory,
  parseCheckpoint,
  checkpointSchema,
  CHECKPOINT_MAX_BYTES,
  type MemoryReply,
} from "./active-journey-checkpoint";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
export function fixture() {
  return checkpointSchema.parse({
    version: 1,
    owner,
    expiresAt: Date.now() + 60_000,
    rerouteLastAt: Date.now() - 10_000,
    recoveryDirections: null,
    result: {
      title: "Fixture",
      narrative: "",
      scenic_score: 50,
      mood: "",
      theme: "",
      extra_minutes: 0,
      journey_history_id: "33333333-3333-4333-8333-333333333333",
      start: { address: "Start", lat: 0, lng: 0 },
      end: { address: "End", lat: 1, lng: 1 },
      directions: {
        encodedPolyline: "??_ibE_ibE",
        distance: "1km",
        duration: "2m",
        distanceMeters: 1000,
        durationSeconds: 120,
        steps: [],
      },
    },
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const flush = () => new Promise<void>((r) => setImmediate(r));
function harness() {
  let value: string | null = null,
    gen = 1;
  const calls: Record<string, unknown>[] = [];
  let hold: ReturnType<typeof deferred<MemoryReply>> | null = null;
  const memory = createActiveJourneyMemory(async (request) => {
    calls.push(request);
    if (request.action === "boot") return { document: 1 };
    if (request.action === "bind") return { generation: gen, revision: 0 };
    if (request.action === "clear") {
      value = null;
      return { generation: ++gen };
    }
    if (request.action === "read") return { value };
    if (request.action === "write") {
      value = request.value as string;
      return hold ? hold.promise : { revision: request.revision as number };
    }
    return {};
  });
  return {
    memory,
    calls,
    block() {
      hold = deferred<MemoryReply>();
      return hold;
    },
    value: () => value,
  };
}

test("schema preserves only journey data, rejects wrong owner/version/expiry/size and invalid cooldown", () => {
  const checkpoint = fixture();
  assert.equal(
    parseCheckpoint(JSON.stringify(checkpoint), owner).result.journey_history_id,
    checkpoint.result.journey_history_id,
  );
  assert.throws(() => parseCheckpoint(JSON.stringify(checkpoint), other));
  for (const change of [{ version: 2 }, { expiresAt: 1 }, { rerouteLastAt: Date.now() + 100000 }]) {
    assert.throws(() => parseCheckpoint(JSON.stringify({ ...checkpoint, ...change }), owner));
  }
  assert.throws(() => parseCheckpoint("x".repeat(CHECKPOINT_MAX_BYTES + 1), owner));
  const stripped = checkpointSchema.parse({
    ...checkpoint,
    result: { ...checkpoint.result, secret: "not retained" },
  });
  assert.ok(!("secret" in stripped.result));
});

test("writes are acknowledged and serialized; clear fences queued and in-flight writes", async () => {
  const h = harness();
  await h.memory.bind(owner);
  const hold = h.block();
  const first = h.memory.write(fixture(), "start").catch((e) => e.message);
  await flush();
  const second = h.memory.write(fixture(), "replacement").catch((e) => e.message);
  const clear = h.memory.clear();
  await flush();
  assert.equal(h.calls.filter((c) => c.action === "write").length, 1);
  hold.resolve({ revision: 1 });
  assert.equal(await first, "CHECKPOINT_STALE");
  assert.equal(await second, "CHECKPOINT_STALE");
  await clear;
  assert.equal(h.value(), null);
  assert.equal(await h.memory.read(owner), null);
});

test("owner switch invalidates pending replies and cannot expose previous owner's route", async () => {
  const h = harness();
  await h.memory.bind(owner);
  const hold = h.block();
  const write = h.memory.write(fixture(), "start").catch((e) => e.message);
  await flush();
  const switched = h.memory.bind(other);
  hold.resolve({ revision: 1 });
  assert.equal(await write, "CHECKPOINT_STALE");
  await switched;
  assert.equal(await h.memory.read(owner), null);
  assert.equal(await h.memory.read(other), null); // mismatched envelope is cleared
});

test("clear while owner bind is awaiting acknowledgement still clears native state", async () => {
  const bind = deferred<MemoryReply>();
  let clears = 0;
  const memory = createActiveJourneyMemory(async (r) => {
    if (r.action === "boot") return { document: 1 };
    if (r.action === "bind") return bind.promise;
    if (r.action === "clear") {
      clears++;
      return { generation: 3 };
    }
    return {};
  });
  const activation = memory.bind(owner);
  await flush();
  const clear = memory.clear();
  bind.resolve({ generation: 2, revision: 8 });
  await activation;
  await clear;
  assert.equal(clears, 1);
  assert.ok(memory.current(memory.token(), owner));
});

test("start, attempted reroute and committed replacement retain cooldown through a read", async () => {
  const h = harness();
  await h.memory.bind(owner);
  const checkpoint = fixture();
  await h.memory.write(checkpoint, "start");
  checkpoint.rerouteLastAt = Date.now();
  await h.memory.write(checkpoint, "reroute_attempt");
  checkpoint.recoveryDirections = { ...checkpoint.result.directions, durationSeconds: 180 };
  await h.memory.write(checkpoint, "replacement");
  const restored = await h.memory.read(owner);
  assert.equal(restored?.rerouteLastAt, checkpoint.rerouteLastAt);
  assert.equal(restored?.recoveryDirections?.durationSeconds, 180);
  assert.deepEqual(
    h.calls.filter((c) => c.action === "write").map((c) => c.revision),
    [1, 2, 3],
  );
});

test("back-to-back clears preserve the current lease for a later journey", async () => {
  const h = harness();
  await h.memory.bind(owner);
  await h.memory.write(fixture(), "start");
  const first = h.memory.clear(),
    second = h.memory.clear();
  await first;
  await second;
  await h.memory.write(fixture(), "start");
  assert.ok(await h.memory.read(owner));
  const writes = h.calls.filter((c) => c.action === "write");
  assert.equal(writes.at(-1)?.generation, 3);
});

test("owner changes during boot recovery bind only the latest owner before acknowledged writes", async () => {
  const boot = deferred<MemoryReply>();
  const calls: Record<string, unknown>[] = [];
  let boots = 0;
  const bridge = async (r: Record<string, unknown>): Promise<MemoryReply> => {
    calls.push(r);
    if (r.action === "boot") {
      if (++boots === 1) throw new Error("Temporary transport failure");
      return boot.promise;
    }
    if (r.action === "bind") return { generation: 1, revision: 0 };
    if (r.action === "write") return { revision: r.revision as number };
    return {};
  };
  const memory = createActiveJourneyMemory((r) =>
    r.action === "boot"
      ? initializeActiveJourney(bridge, { deadline: 1000, drain: 1000, backoff: [1, 2] })
      : bridge(r),
  );
  const first = memory.bind(owner);
  const stale = memory.write(fixture(), "start").catch((e) => e.message);
  const switched = memory.bind(other);
  const latest = memory.bind(owner); // ABA must not revive the first bind/write.
  boot.resolve({ document: 2 });
  await Promise.all([first, switched, latest]);
  assert.equal(await stale, "CHECKPOINT_STALE");
  assert.deepEqual(
    calls.filter((r) => r.action === "bind"),
    [{ action: "bind", document: 2, owner }],
  );
  await memory.write(fixture(), "start");
  assert.equal(calls.filter((r) => r.action === "write").length, 1);
  assert.ok(memory.current(memory.token(), owner));
});

test("failed boot never dispatches an owner bind with a missing lease", async () => {
  const calls: string[] = [];
  const memory = createActiveJourneyMemory(async (r) => {
    calls.push(r.action as string);
    throw new Error("UNIMPLEMENTED");
  });
  await assert.rejects(memory.bind(owner));
  await assert.rejects(memory.bind(other));
  assert.deepEqual(calls, ["boot"]);
  assert.equal(memory.current(memory.token(), other), false);
});
