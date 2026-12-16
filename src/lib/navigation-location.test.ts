import { test, expect } from "bun:test";
import { startNavigationLocation } from "./navigation-location";
test("foreground replaces one watch, requests fresh fix, ignores old callbacks and destroys both listeners", () => {
  let id = 0;
  const watches = new Map<number, PositionCallback>();
  const all: PositionCallback[] = [];
  let requests = 0;
  const seen: number[] = [];
  const geo = {
    watchPosition: (cb: PositionCallback) => {
      watches.set(++id, cb);
      all.push(cb);
      return id;
    },
    clearWatch: (key: number) => {
      watches.delete(key);
    },
    getCurrentPosition: () => {
      requests++;
    },
  };
  const doc = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  doc.visibilityState = "visible";
  const win = new EventTarget();
  const stop = startNavigationLocation(
    geo,
    (p) => seen.push(p.timestamp),
    () => {},
    doc as Document,
    win as Window,
  );
  expect(watches.size).toBe(1);
  expect(requests).toBe(1);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(watches.size).toBe(0);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(watches.size).toBe(1);
  expect(requests).toBe(2);
  all[0]({ timestamp: 1 } as GeolocationPosition);
  all[1]({ timestamp: 2 } as GeolocationPosition);
  expect(seen).toEqual([2]);
  win.dispatchEvent(new Event("scenik:foreground"));
  expect(watches.size).toBe(1);
  stop();
  expect(watches.size).toBe(0);
  win.dispatchEvent(new Event("scenik:foreground"));
  expect(watches.size).toBe(0);
});
