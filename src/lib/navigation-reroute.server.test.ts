import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { executeRouteGenerationOrchestration } from "./route-generation-orchestration.server";

test("recovery uses unchanged authenticated metering with one provider request after both gates", async () => {
  const calls: string[] = [];
  await executeRouteGenerationOrchestration({
    verifiedUserId: "test-owner",
    internalTester: false,
    readPremium: async () => true,
    dependencies: {
      rateLimit: async () => {
        calls.push("rate");
      },
      reserve: async () => {
        calls.push("reserve");
      },
      generateRoute: async () => {
        calls.push("one Routes request");
        return {};
      },
    },
  });
  expect(calls).toEqual(["rate", "reserve", "one Routes request"]);
  for (const deniedAt of ["subscription", "rate", "reserve"]) {
    let provider = 0;
    try {
      await executeRouteGenerationOrchestration({
        verifiedUserId: "test-owner",
        internalTester: false,
        readPremium: async () => deniedAt !== "subscription",
        dependencies: {
          rateLimit: async () => {
            if (deniedAt === "rate") throw Error("rate");
          },
          reserve: async () => {
            if (deniedAt === "reserve") throw Error("quota");
          },
          generateRoute: async () => {
            provider++;
          },
        },
      });
    } catch {
      // Each denied boundary may reject; the assertion below verifies no provider call.
    }
    expect(provider).toBe(0);
  }
  const source = readFileSync(
    new URL("./navigation-reroute.functions.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain(".middleware([requireSupabaseAuth])");
  expect(source.match(/return computeDirections\(/g)?.length).toBe(1);
  expect(source).toContain("waypoints: []");
  expect(source).toContain("alternatives: false");
  expect(source).not.toMatch(/searchNearby|geocodeAddress|planScenicRoute/);
});
