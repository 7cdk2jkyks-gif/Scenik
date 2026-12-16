import { describe, expect, test } from "bun:test";
import { executeNativeGoogleExchangeBoundary } from "./native-google.server";

function boundary(input?: { networkFails?: boolean; replayFailsAfter?: number }) {
  const calls: string[] = [];
  let replayCount = 0;
  return {
    calls,
    run: (token = "opaque-token") =>
      executeNativeGoogleExchangeBoundary({
        idToken: token,
        limitNetwork: async () => {
          calls.push("network");
          if (input?.networkFails) throw new Error("ABUSE_LIMIT_UNAVAILABLE");
        },
        limitReplay: async () => {
          calls.push("replay");
          replayCount += 1;
          if (replayCount > (input?.replayFailsAfter ?? Number.POSITIVE_INFINITY))
            throw new Error("ABUSE_RATE_LIMITED");
        },
        exchange: async () => {
          calls.push("google");
          return "ok";
        },
      }),
  };
}

describe("native Google exchange abuse boundary", () => {
  test("repeated identical tokens are bounded before Google", async () => {
    const run = boundary({ replayFailsAfter: 3 });
    const results = await Promise.all(
      Array.from({ length: 100 }, () => run.run().catch((error: Error) => error.message)),
    );
    expect(results.filter((result) => result === "ok")).toHaveLength(3);
    expect(run.calls.filter((call) => call === "google")).toHaveLength(3);
  });

  test("rotating tokens remain bounded by the network limiter", async () => {
    const run = boundary({ networkFails: true });
    await expect(run.run("rotating-invalid-token")).rejects.toThrow("ABUSE_LIMIT_UNAVAILABLE");
    expect(run.calls).toEqual(["network"]);
  });

  test("a legitimate retry can succeed within the bounded replay allowance", async () => {
    const run = boundary({ replayFailsAfter: 3 });
    await expect(run.run()).resolves.toBe("ok");
    await expect(run.run()).resolves.toBe("ok");
    expect(run.calls.filter((call) => call === "google")).toHaveLength(2);
  });
});
