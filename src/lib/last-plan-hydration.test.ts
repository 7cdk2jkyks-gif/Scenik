import { describe, expect, test } from "bun:test";
import { LastPlanHydrationGate, type EntitlementResolution } from "./last-plan-hydration";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function attempt(
  gate: LastPlanHydrationGate,
  entitlement: EntitlementResolution,
  read: () => void,
  ownerId = A,
  ownerActivated = true,
) {
  const decision = gate.decide({ ownerId, ownerActivated, entitlement });
  if (decision === "hydrate") read();
  return decision;
}

describe("Production last-plan hydration lifecycle", () => {
  test("unresolved entitlement does not consume the one-shot decision", () => {
    const gate = new LastPlanHydrationGate();
    expect(attempt(gate, "unresolved", () => undefined)).toBe("wait");
    expect(attempt(gate, "premium", () => undefined)).toBe("hydrate");
  });

  test("unresolved to Premium reads exactly once across rerenders", () => {
    const gate = new LastPlanHydrationGate();
    let reads = 0;
    attempt(gate, "unresolved", () => reads++);
    attempt(gate, "premium", () => reads++);
    attempt(gate, "premium", () => reads++);
    expect(reads).toBe(1);
  });

  test("resolved Free never reads Premium journey state", () => {
    const gate = new LastPlanHydrationGate();
    let reads = 0;
    attempt(gate, "unresolved", () => reads++);
    expect(attempt(gate, "free", () => reads++)).toBe("skip");
    expect(attempt(gate, "free", () => reads++)).toBe("skip");
    expect(reads).toBe(0);
  });

  test("owner activation must precede the native read", () => {
    const gate = new LastPlanHydrationGate();
    let reads = 0;
    expect(attempt(gate, "premium", () => reads++, A, false)).toBe("wait");
    expect(attempt(gate, "premium", () => reads++, A, true)).toBe("hydrate");
    expect(reads).toBe(1);
  });

  test("an A-to-B transition receives a fresh decision without reusing A state", () => {
    const gate = new LastPlanHydrationGate();
    const reads: string[] = [];
    attempt(gate, "premium", () => reads.push("A"), A);
    attempt(gate, "premium", () => reads.push("A-again"), A);
    attempt(gate, "premium", () => reads.push("B"), B);
    expect(reads).toEqual(["A", "B"]);
  });
});
