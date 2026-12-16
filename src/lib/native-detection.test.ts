import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

// Separate runtimes avoid leaking Capacitor's global singleton into other tests.
function detect(setup: string) {
  const moduleUrl = new URL("./native.ts", import.meta.url).href;
  const script = `${setup}; const m = await import(${JSON.stringify(moduleUrl)}); console.log(JSON.stringify([m.isNativePlatform(),m.getPlatform(),m.isIOS(),m.isAndroid()]));`;
  const result = spawnSync(process.execPath, ["--eval", script], {
    cwd: "/private/tmp",
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout.trim());
}

test("iOS bridge is recognized before any plugin or Capacitor facade was imported", () => {
  expect(
    detect(
      "globalThis.window=globalThis; globalThis.webkit={messageHandlers:{bridge:{postMessage(){}}}}",
    ),
  ).toEqual([true, "ios", true, false]);
});
test("stale web facade is replaced by bridge-aware official runtime", () => {
  expect(
    detect(
      'globalThis.window=globalThis; globalThis.Capacitor={isNativePlatform:()=>false,getPlatform:()=>"web"}; globalThis.webkit={messageHandlers:{bridge:{postMessage(){}}}}',
    ),
  ).toEqual([true, "ios", true, false]);
});
test("Android bridge remains supported", () => {
  expect(
    detect("globalThis.window=globalThis; globalThis.androidBridge={postMessage(){}}"),
  ).toEqual([true, "android", false, true]);
});
test("ordinary web, iPhone user agent, canonical URL and unrelated webkit handler stay web", () => {
  expect(
    detect(
      'globalThis.window=globalThis; globalThis.navigator={userAgent:"iPhone"}; globalThis.location={origin:"https://www.goscenik.com"}; globalThis.webkit={messageHandlers:{other:{}}}',
    ),
  ).toEqual([false, "web", false, false]);
});
test("SSR remains web", () => {
  expect(detect("")).toEqual([false, "web", false, false]);
});
test("custom platform names cannot authorize a native branch", () => {
  expect(
    detect('globalThis.window=globalThis; globalThis.CapacitorCustomPlatform={name:"custom"}'),
  ).toEqual([false, "web", false, false]);
});
