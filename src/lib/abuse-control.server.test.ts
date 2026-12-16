import { describe, expect, test } from "bun:test";
import { consumeAbuseLimit, hashAbuseSignal } from "./abuse-control.server";

const SECRET = "test-only-secret-with-at-least-thirty-two-characters";

function client(result: { data: boolean | null; error: unknown } = { data: true, error: null }) {
  const calls: unknown[] = [];
  return {
    calls,
    rpc: async (_name: "consume_abuse_operation", args: unknown) => {
      calls.push(args);
      return result;
    },
  };
}

describe("cross-account abuse control", () => {
  test("uses deterministic non-reversible typed signals", () => {
    const network = hashAbuseSignal({ kind: "network", value: "203.0.113.1", secret: SECRET });
    expect(network).toHaveLength(64);
    expect(network).toBe(
      hashAbuseSignal({ kind: "network", value: "203.0.113.1", secret: SECRET }),
    );
    expect(network).not.toBe(
      hashAbuseSignal({ kind: "account", value: "203.0.113.1", secret: SECRET }),
    );
    expect(network).not.toContain("203.0.113.1");
  });

  test("fails closed for missing secret, storage failure and denial", async () => {
    expect(hashAbuseSignal({ kind: "network", value: "x", secret: "short" })).toBeNull();
    await expect(
      consumeAbuseLimit({ client: client(), operation: "community_read", signalHash: null }),
    ).rejects.toThrow("ABUSE_LIMIT_UNAVAILABLE");
    await expect(
      consumeAbuseLimit({
        client: client({ data: null, error: "unavailable" }),
        operation: "community_read",
        signalHash: "a".repeat(64),
      }),
    ).rejects.toThrow("ABUSE_LIMIT_UNAVAILABLE");
    await expect(
      consumeAbuseLimit({
        client: client({ data: false, error: null }),
        operation: "community_read",
        signalHash: "a".repeat(64),
      }),
    ).rejects.toThrow("ABUSE_RATE_LIMITED");
  });

  test("passes only bounded server-owned policy values to the atomic RPC", async () => {
    const db = client();
    await consumeAbuseLimit({
      client: db,
      operation: "native_google_replay",
      signalHash: "b".repeat(64),
    });
    expect(db.calls).toEqual([
      {
        p_signal_hash: "b".repeat(64),
        p_operation: "native_google_replay",
        p_limit: 3,
        p_window_seconds: 600,
      },
    ]);
  });
});
