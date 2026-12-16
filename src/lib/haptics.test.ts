import { afterAll, expect, mock, test } from "bun:test";
let native = false;
let fail = false;
const impacts: unknown[] = [];
let vibrations = 0;
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    vibrate() {
      vibrations++;
    },
  },
});
mock.module("./native", () => ({ isNativePlatform: () => native }));
mock.module("@capacitor/haptics", () => ({
  Haptics: {
    impact: async (value: unknown) => {
      if (fail) throw new Error("Unavailable");
      impacts.push(value);
    },
    notification: async () => {},
    selectionChanged: async () => {},
  },
  ImpactStyle: { Light: "LIGHT" },
  NotificationType: { Success: "SUCCESS" },
}));
afterAll(() => {
  mock.restore();
  if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  else Reflect.deleteProperty(globalThis, "navigator");
});
test("major action haptic is light on native, a no-op on web, and failures never block", async () => {
  const { playHaptic } = await import("./haptics");
  await playHaptic("start");
  expect(impacts).toHaveLength(0);
  expect(vibrations).toBe(0);
  native = true;
  await playHaptic("start");
  expect(impacts).toEqual([{ style: "LIGHT" }]);
  fail = true;
  await expect(playHaptic("start")).resolves.toBeUndefined();
});
