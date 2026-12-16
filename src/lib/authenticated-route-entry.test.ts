import { describe, expect, test } from "bun:test";
import { prepareAuthenticatedRouteEntry } from "./authenticated-route-entry";

const USER = "11111111-1111-4111-8111-111111111111";

describe("authenticated route entry", () => {
  test("sessionless users redirect without activating protected storage", async () => {
    let activations = 0;
    const result = await prepareAuthenticatedRouteEntry({
      sessionOutcome: "missing",
      userId: null,
      activateOwner: async () => {
        activations += 1;
        return "activated";
      },
    });
    expect(result).toEqual({ kind: "session_missing" });
    expect(activations).toBe(0);
  });

  for (const ownerActivation of ["activated", "failed", "timed_out"] as const) {
    test(`authenticated navigation proceeds when owner activation is ${ownerActivation}`, async () => {
      const result = await prepareAuthenticatedRouteEntry({
        sessionOutcome: "authenticated",
        userId: USER,
        activateOwner: async () => ownerActivation,
      });
      expect(result).toEqual({ kind: "authenticated", ownerActivation });
    });
  }

  test("an unexpected activation rejection cannot block authenticated navigation", async () => {
    const result = await prepareAuthenticatedRouteEntry({
      sessionOutcome: "authenticated",
      userId: USER,
      activateOwner: async () => {
        throw new Error("private native detail");
      },
    });
    expect(result).toEqual({ kind: "authenticated", ownerActivation: "failed" });
  });
});
