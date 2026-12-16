import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  protectedJourneyStorage,
  setRawProtectedJourneyStorageForTests,
  setProtectedJourneyStorageForTests,
  wrapSecureJourneyPlugin,
  type NativeJourneySlot,
  type SecureJourneyPlugin,
} from "./native-journey-storage";

function capacitorStyleProxy() {
  const calls: string[] = [];
  const values = new Map<NativeJourneySlot, string>();
  const methods: SecureJourneyPlugin = {
    async setActiveOwner() {
      calls.push("setActiveOwner");
    },
    async clearActiveOwner() {
      calls.push("clearActiveOwner");
    },
    async set({ slot, value }) {
      calls.push("set");
      values.set(slot, value);
    },
    async get({ slot }) {
      calls.push("get");
      return { value: values.get(slot) ?? null };
    },
    async remove({ slot }) {
      calls.push("remove");
      values.delete(slot);
    },
  };
  const raw = new Proxy(methods, {
    get(target, property, receiver) {
      if (property === "then") {
        return (resolve: (value: string) => void) => {
          calls.push("syntheticThen");
          resolve("assimilated");
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return { raw, calls };
}

afterEach(() => {
  setProtectedJourneyStorageForTests(undefined);
});

describe("native secure-storage plugin interop", () => {
  test("wraps a Capacitor thenable proxy before it crosses Promise resolution", async () => {
    const { raw, calls } = capacitorStyleProxy();

    const assimilated: unknown = await Promise.resolve(raw);
    expect(assimilated).toBe("assimilated");
    expect(calls).toEqual(["syntheticThen"]);

    calls.length = 0;
    const wrapped = wrapSecureJourneyPlugin(raw);
    expect("then" in wrapped).toBe(false);
    expect((wrapped as SecureJourneyPlugin & { then?: unknown }).then).toBeUndefined();
    expect(await Promise.resolve(wrapped)).toBe(wrapped);

    await wrapped.setActiveOwner({ owner: "11111111-1111-4111-8111-111111111111" });
    await wrapped.set({ slot: "last-plan", value: "protected" });
    expect(await wrapped.get({ slot: "last-plan" })).toEqual({ value: "protected" });
    await wrapped.remove({ slot: "last-plan" });
    await wrapped.clearActiveOwner();
    expect(calls).toEqual(["setActiveOwner", "set", "get", "remove", "clearActiveOwner"]);
  });

  test("public lookup safely resolves and caches concurrent raw-proxy callers", async () => {
    const { raw, calls } = capacitorStyleProxy();
    setRawProtectedJourneyStorageForTests(raw);

    const [first, second, third] = await Promise.all([
      protectedJourneyStorage(),
      protectedJourneyStorage(),
      protectedJourneyStorage(),
    ]);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect((first as SecureJourneyPlugin & { then?: unknown }).then).toBeUndefined();
    expect(calls).not.toContain("syntheticThen");
    await first?.setActiveOwner({ owner: "11111111-1111-4111-8111-111111111111" });
    expect(calls).toEqual(["setActiveOwner"]);
  });

  test("unavailable lookup remains fail-closed", async () => {
    setRawProtectedJourneyStorageForTests(null);
    expect(await protectedJourneyStorage()).toBeNull();
    expect(await protectedJourneyStorage()).toBeNull();
  });

  test("the native implementation exposes no synthetic then method", async () => {
    const source = await readFile(
      "packages/secure-journey-storage/ios/Sources/SecureJourneyStoragePlugin/SecureJourneyStoragePlugin.swift",
      "utf8",
    );
    expect(source).not.toContain('CAPPluginMethod(name: "then"');
  });
});
