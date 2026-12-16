import { afterEach, describe, expect, test } from "bun:test";
import {
  savePlannerContinuation,
  readPlannerContinuation,
  armPlannerContinuation,
  consumePlannerContinuation,
  postponePlannerContinuation,
  clearPlannerContinuation,
} from "./planner-continuation";
import { clearPlannerSession } from "./planner-session";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const draft = {
  start: "Oxford",
  end: "Bath",
  stops: ["Blenheim Palace"],
  moods: ["Romantic"],
  themes: ["Historic"],
  requestedExtraMinutes: 45,
  discover: "Food & drink",
  foodSubtype: "Country pub",
};
afterEach(() => clearPlannerContinuation());
describe("checkout planner intent", () => {
  test("denial and Not now retain every configuration field without arming generation", () => {
    savePlannerContinuation(A, draft);
    expect(readPlannerContinuation(A)?.planner).toEqual(draft);
    expect(consumePlannerContinuation(A)).toBeNull();
    armPlannerContinuation(A);
    postponePlannerContinuation(A);
    expect(consumePlannerContinuation(A)).toBeNull();
    expect(readPlannerContinuation(A)?.planner).toEqual(draft);
  });
  test("activation can be consumed exactly once, including duplicate return effects", () => {
    savePlannerContinuation(A, draft);
    expect(armPlannerContinuation(A)).toBe(true);
    expect(consumePlannerContinuation(A)).toEqual(draft);
    expect(consumePlannerContinuation(A)).toBeNull();
    expect(armPlannerContinuation(A)).toBe(false);
  });
  test("switching owners deletes A's intent and cannot arm or replay it for B", () => {
    savePlannerContinuation(A, draft);
    armPlannerContinuation(A);
    expect(readPlannerContinuation(B)).toBeNull();
    expect(consumePlannerContinuation(A)).toBeNull();
    expect(armPlannerContinuation(B)).toBe(false);
  });
  test("logout clears continuation along with session state", () => {
    savePlannerContinuation(A, draft);
    clearPlannerSession();
    expect(readPlannerContinuation(A)).toBeNull();
  });
  test("expired drafts do not restore or generate", () => {
    const now = Date.now;
    savePlannerContinuation(A, draft);
    try {
      Date.now = () => now() + 3_600_001;
      expect(readPlannerContinuation(A)).toBeNull();
    } finally {
      Date.now = now;
    }
  });
  test("invalid owner never acquires an intent", () => {
    savePlannerContinuation("untrusted", draft);
    expect(readPlannerContinuation("untrusted")).toBeNull();
  });
});

test("tab draft survives checkout reload and consumed intent is removed from storage", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  try {
    clearPlannerContinuation();
    savePlannerContinuation(A, draft);
    const persisted = [...values.entries()];
    clearPlannerContinuation(); // simulate losing the module's in-memory copy
    for (const [key, value] of persisted) values.set(key, value);
    expect(readPlannerContinuation(A)?.planner).toEqual(draft);
    armPlannerContinuation(A);
    expect(consumePlannerContinuation(A)).toEqual(draft);
    expect(values.size).toBe(0);
    values.set("scenik:planner-checkout:v1", '{"planner":{}}');
    expect(readPlannerContinuation(A)).toBeNull();
  } finally {
    clearPlannerContinuation();
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
