import { describe, expect, test } from "bun:test";
import { executeRouteGenerationOrchestration } from "./route-generation-orchestration.server";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function scenario(input?: {
  premium?: boolean;
  internalTester?: boolean;
  reserve?: boolean;
  limiter?: boolean;
}) {
  const calls: string[] = [];
  return {
    calls,
    execute: (verifiedUserId = USER_A) =>
      executeRouteGenerationOrchestration({
        verifiedUserId,
        internalTester: input?.internalTester ?? false,
        readPremium: async () => {
          calls.push("premium");
          return input?.premium ?? false;
        },
        dependencies: {
          rateLimit: async (userId) => {
            calls.push(`limit:${userId}`);
            if (input?.limiter === false)
              throw new Error("EXPENSIVE_OPERATION_RATE_LIMIT_UNAVAILABLE");
          },
          reserve: async ({ verifiedUserId: userId }) => {
            calls.push(`reserve:${userId}`);
            if (input?.reserve === false) throw new Error("FREE_LIMIT_REACHED:3");
          },
          generateRoute: async () => {
            calls.push("provider");
            return { ok: true };
          },
        },
      }),
  };
}

describe("atomic route-generation orchestration", () => {
  test("rate limits and reserves verified identity before provider work", async () => {
    const run = scenario();
    await run.execute();
    expect(run.calls).toEqual(["premium", `limit:${USER_A}`, `reserve:${USER_A}`, "provider"]);
  });

  test("failed reservation or limiter starts zero provider work", async () => {
    for (const run of [scenario({ reserve: false }), scenario({ limiter: false })]) {
      await expect(run.execute()).rejects.toBeTruthy();
      expect(run.calls).not.toContain("provider");
    }
  });

  test("direct invocation cannot substitute identity or bypass reservation", async () => {
    const run = scenario();
    await run.execute(USER_B);
    expect(run.calls).toContain(`reserve:${USER_B}`);
    expect(run.calls.join(" ")).not.toContain(USER_A);
  });

  test("successful reservation starts one generation for premium and free users", async () => {
    for (const run of [
      scenario(),
      scenario({ premium: true }),
      scenario({ internalTester: true }),
    ]) {
      await run.execute();
      expect(run.calls.filter((call) => call === "provider")).toHaveLength(1);
      expect(run.calls.filter((call) => call.startsWith("reserve:"))).toHaveLength(1);
    }
  });
});
