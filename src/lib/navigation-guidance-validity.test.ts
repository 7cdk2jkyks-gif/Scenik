import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuidanceValidity } from "./navigation-guidance-validity";
import { freshLocation, initialDeviation, observeDeviation } from "./navigation-guidance";

function fixture() {
  let now = 10000;
  let id = 0;
  const jobs = new Map<number, { at: number; run: () => void }>();
  let visible = false;
  let speaking = false;
  const validity = createGuidanceValidity(
    () => {
      visible = speaking = false;
    },
    {
      now: () => now,
      schedule: (run, delay) => {
        jobs.set(++id, { at: now + delay, run });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clear: (timer) => {
        jobs.delete(timer as unknown as number);
      },
    },
  );
  let last = -Infinity;
  return {
    validity,
    jobs,
    state: () => [visible, speaking],
    fix(timestamp = now) {
      if (!freshLocation(timestamp, last, now)) return validity.reject();
      last = timestamp;
      validity.accept(timestamp);
      visible = speaking = true;
    },
    tick(ms: number) {
      now += ms;
      for (const [key, job] of jobs)
        if (job.at <= now) {
          jobs.delete(key);
          job.run();
        }
    },
  };
}

test("rejected/lost fixes clear guidance and speech; only a newer accepted fix resumes", () => {
  const f = fixture();
  f.fix();
  assert.deepEqual(f.state(), [true, true]);
  f.validity.reject();
  assert.deepEqual(f.state(), [false, false]);
  assert.equal(f.jobs.size, 0);
  f.fix(); // repeated timestamp cannot resume
  assert.deepEqual(f.state(), [false, false]);
  f.tick(1000);
  f.fix();
  assert.deepEqual(f.state(), [true, true]);
});

test("silence expires at accepted fix age, not callback age, and cleanup invalidates late timers", () => {
  const f = fixture();
  f.fix(9000);
  const obsolete = [...f.jobs.values()][0].run;
  f.tick(3999);
  assert.deepEqual(f.state(), [true, true]);
  f.tick(1);
  assert.deepEqual(f.state(), [false, false]);
  f.fix();
  obsolete();
  assert.deepEqual(f.state(), [true, true]);
  f.validity.dispose();
  assert.equal(f.jobs.size, 0);
});

test("regular fresh fixes retain guidance while sustained off-route samples still trigger recovery", () => {
  const f = fixture();
  let deviation = initialDeviation();
  let reroute = false;
  for (const now of [10000, 13000, 16000]) {
    if (now > 10000) f.tick(3000);
    f.fix();
    const result = observeDeviation(deviation, 100, 5, now);
    deviation = result.state;
    reroute = result.reroute;
    assert.deepEqual(f.state(), [true, true]);
  }
  assert.equal(reroute, true);
});
