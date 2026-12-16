import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { requestIntroductoryDeviceEvidence } from "./devicecheck";
const original = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else Reflect.deleteProperty(globalThis, "window");
});
function native(supported = true) {
  const calls: Record<string, unknown>[] = [];
  const fake = Object.assign(new EventTarget(), {
    Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
    webkit: {
      messageHandlers: {
        scenikDeviceCheck: {
          postMessage: (message: Record<string, unknown>) => {
            calls.push(message);
            queueMicrotask(() => {
              const detail =
                message.action === "get"
                  ? {
                      id: message.id,
                      supported,
                      token: "native-token",
                      receipt: "old-signed-receipt",
                    }
                  : { id: message.id, saved: true };
              fake.dispatchEvent(Object.assign(new Event("scenik:devicecheck"), { detail }));
            });
          },
        },
      },
    },
  });
  Object.defineProperty(globalThis, "window", { value: fake, configurable: true });
  return calls;
}
test("web does not call Apple preparation or obtain free proof", async () => {
  Reflect.deleteProperty(globalThis, "window");
  let requests = 0;
  expect(
    await requestIntroductoryDeviceEvidence("account", "request", async () => {
      requests++;
      return null;
    }),
  ).toBeUndefined();
  expect(requests).toBe(0);
});
test("unsupported native hardware does not submit a platform assertion", async () => {
  native(false);
  let requests = 0;
  expect(
    await requestIntroductoryDeviceEvidence("account", "request", async () => {
      requests++;
      return null;
    }),
  ).toBeUndefined();
  expect(requests).toBe(0);
});
test("native token/receipt go to authenticated preparation; new receipt goes only to native storage", async () => {
  const calls = native();
  expect(
    await requestIntroductoryDeviceEvidence("account", "request", async (data) => {
      expect(data).toEqual({
        requestId: "request",
        token: "native-token",
        receipt: "old-signed-receipt",
      });
      return { proof: "request-bound-proof", receipt: "new-signed-receipt" };
    }),
  ).toBe("request-bound-proof");
  expect(calls.map((x) => x.action)).toEqual(["get", "store"]);
  expect(calls[1].receipt).toBe("new-signed-receipt");
  expect(calls.every((x) => x.account === "account")).toBe(true);
});
test("unavailable preparation never forwards raw errors or fabricated evidence", async () => {
  const calls = native();
  expect(
    await requestIntroductoryDeviceEvidence("account", "request", async () => {
      throw Error("sensitive-response");
    }),
  ).toBe("verification-unavailable");
  expect(calls.length).toBe(1);
});
test("server-ineligible/subscriber preflight produces no generation proof or receipt write", async () => {
  const calls = native();
  expect(
    await requestIntroductoryDeviceEvidence("account", "request", async () => null),
  ).toBeUndefined();
  expect(calls.length).toBe(1);
});
test("native security wiring restricts main frame/origin and uses non-synchronizing device-only Keychain", () => {
  const swift = readFileSync("ios/App/App/AppDelegate.swift", "utf8");
  const bridge = swift.slice(
    swift.indexOf("private final class ScenikDeviceCheckBridge"),
    swift.indexOf("@UIApplicationMain"),
  );
  expect(bridge).toContain("message.frameInfo.isMainFrame");
  expect(bridge).toContain("canonical(message.frameInfo.request.url), canonical(webView?.url)");
  expect(bridge).toContain('url?.host == "www.goscenik.com"');
  expect(bridge).toContain("self.canonical(self.webView?.url)");
  expect(bridge).toContain("DCDevice.current.isSupported");
  expect(bridge).toContain("DCDevice.current.generateToken");
  expect(bridge).toContain("kSecAttrSynchronizable as String:false");
  expect(bridge).toContain("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly");
  expect(bridge).not.toMatch(/print\(|NSLog\(|UserDefaults/);
  expect(swift).toContain('add(bridge,name:"scenikDeviceCheck")');
});
test("both generation handlers strip device evidence before hashing/routing", () => {
  for (const path of ["src/lib/routes.functions.ts", "src/lib/surprise.functions.ts"]) {
    const source = readFileSync(path, "utf8");
    expect(source).toContain("const { device_evidence, ...data } = payload;");
    expect(source).toContain("request: data,");
    expect(source).toContain("createIntroductoryDeviceCheck(");
  }
});
