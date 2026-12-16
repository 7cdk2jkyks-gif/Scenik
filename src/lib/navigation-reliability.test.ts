import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeLocationAuthority } from "./location-authority";
import { startNavigationLocation } from "./navigation-location";
import { withNavigationDeadline } from "./navigation-deadline";
import type { GeolocationPlugin } from "@capacitor/geolocation";

function clockFixture() {
  let now = 10000;
  let id = 0;
  const jobs = new Map<number, { at: number; run: () => void }>();
  return {
    jobs,
    now: () => now,
    schedule: ((run: () => void, delay: number) => {
      jobs.set(++id, { at: now + delay, run });
      return id;
    }) as unknown as typeof setTimeout,
    clear: ((id: number) => jobs.delete(id)) as unknown as typeof clearTimeout,
    tick(ms: number) {
      now += ms;
      for (const [id, job] of [...jobs])
        if (job.at <= now) {
          jobs.delete(id);
          job.run();
        }
    },
  };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("native timeout invalidates immediately and renews serially with three bounded backoffs", async () => {
  const clock = clockFixture();
  const live = new Map<string, (p: unknown, e?: { code: string }) => void>();
  const callbacks: Array<(p: unknown, e?: { code: string }) => void> = [];
  let id = 0,
    maxLive = 0,
    errors = 0,
    fixes = 0;
  const plugin = {
    checkPermissions: async () => ({ location: "granted" }),
    watchPosition: async (_: unknown, cb: (p: unknown, e?: { code: string }) => void) => {
      const key = String(++id);
      live.set(key, cb);
      callbacks.push(cb);
      maxLive = Math.max(maxLive, live.size);
      return key;
    },
    clearWatch: async ({ id }: { id: string }) => {
      live.delete(id);
    },
    getCurrentPosition: () => new Promise(() => {}),
  } as unknown as GeolocationPlugin;
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = new EventTarget();
  const stop = startNavigationLocation(
    nativeLocationAuthority(plugin),
    () => fixes++,
    () => errors++,
    doc as Document,
    win as Window,
    undefined,
    clock,
  );
  await flush();
  for (const delay of [1000, 2000, 4000]) {
    const old = callbacks.at(-1)!;
    old(null, { code: "OS-PLUG-GLOC-0010" });
    assert.equal(fixes, 0);
    await flush();
    assert.equal(live.size, 0);
    clock.tick(delay - 1);
    await flush();
    assert.equal(live.size, 0);
    clock.tick(1);
    await flush();
    assert.equal(live.size, 1);
    old({ timestamp: 10000, coords: {} }); // retired watch cannot renew guidance
    assert.equal(fixes, 0);
  }
  callbacks.at(-1)!(null, { code: "OS-PLUG-GLOC-0010" });
  await flush();
  assert.equal(errors, 4);
  assert.equal(clock.jobs.size, 0);
  assert.equal(live.size, 0);
  win.dispatchEvent(new Event("scenik:foreground"));
  await flush();
  assert.equal(live.size, 1);
  callbacks.at(-1)!({ timestamp: 20000, coords: {} });
  assert.equal(fixes, 1);
  callbacks.at(-1)!(null, { code: "OS-PLUG-GLOC-0010" });
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  clock.tick(10000);
  await flush();
  assert.equal(live.size, 0);
  stop();
  assert.equal(clock.jobs.size, 0);
  assert.equal(maxLive, 1);
});

test("permission denial never restarts; late registration is cleared before a replacement", async () => {
  const clock = clockFixture();
  let granted = false,
    registrations = 0,
    cleared = 0;
  let resolveId!: (id: string) => void;
  const plugin = {
    checkPermissions: async () => ({ location: granted ? "granted" : "denied" }),
    getCurrentPosition: () => new Promise(() => {}),
    watchPosition: () => {
      registrations++;
      return new Promise<string>((resolve) => {
        resolveId = resolve;
      });
    },
    clearWatch: async () => {
      cleared++;
    },
  } as unknown as GeolocationPlugin;
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const stop = startNavigationLocation(
    nativeLocationAuthority(plugin),
    () => {},
    () => {},
    doc as Document,
    win as Window,
    undefined,
    clock,
  );
  await flush();
  assert.equal(registrations, 0);
  assert.equal(clock.jobs.size, 0);
  granted = true;
  win.dispatchEvent(new Event("scenik:foreground"));
  await flush();
  win.dispatchEvent(new Event("scenik:foreground"));
  await flush();
  assert.equal(registrations, 1);
  resolveId("old");
  await flush();
  assert.equal(cleared, 1);
  assert.equal(registrations, 2);
  stop();
  resolveId("new");
  await flush();
  assert.equal(cleared, 2);
});

test("deadline includes stalled body, aborts transport, ignores late success and clears timers", async () => {
  const clock = clockFixture();
  let signal!: AbortSignal, finish!: (value: string) => void;
  const request = withNavigationDeadline(
    async (s) => {
      signal = s;
      const response = {
        json: () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      };
      return response.json();
    },
    10000,
    undefined,
    clock,
  );
  await flush();
  const rejected = assert.rejects(request, /NAVIGATION_REQUEST_EXPIRED/);
  clock.tick(10000);
  await rejected;
  assert.equal(signal.aborted, true);
  assert.equal(clock.jobs.size, 0);
  finish("late");
  await flush();
  assert.equal(await withNavigationDeadline(async () => "fresh", 10000, undefined, clock), "fresh");
  assert.equal(clock.jobs.size, 0);
});

test("deadline rejects expired suspended work and parent abort without running new work", async () => {
  const clock = clockFixture();
  const parent = new AbortController();
  parent.abort();
  let calls = 0;
  await assert.rejects(
    withNavigationDeadline(
      async () => {
        calls++;
      },
      1000,
      parent.signal,
      clock,
    ),
  );
  assert.equal(calls, 0);
  assert.equal(clock.jobs.size, 0);
  await assert.rejects(
    withNavigationDeadline(
      async () => {
        clock.tick(2000);
        return "late";
      },
      1000,
      undefined,
      clock,
    ),
  );
});

test("failed native cleanup prevents overlapping registration", async () => {
  let registrations = 0;
  const plugin = {
    checkPermissions: async () => ({ location: "granted" }),
    watchPosition: async () => String(++registrations),
    clearWatch: async () => {
      throw Error("cleanup failed");
    },
  } as unknown as GeolocationPlugin;
  const authority = nativeLocationAuthority(plugin);
  const first = authority.watchPosition(() => {});
  await flush();
  authority.clearWatch(first);
  let errors = 0;
  authority.watchPosition(
    () => {},
    () => errors++,
  );
  await flush();
  assert.equal(registrations, 1);
  assert.equal(errors, 1);
});
