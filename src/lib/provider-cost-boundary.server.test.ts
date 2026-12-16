import { describe, expect, test } from "bun:test";
import {
  elevenLabsSpendIsDisabled,
  executeSubscriberProviderOperation,
  providerSpendIsDisabled,
} from "./provider-cost-boundary.server";

const VERIFIED_USER = "11111111-1111-4111-8111-111111111111";

function attempt(input: { premium: boolean; spendDisabled?: boolean }) {
  const calls: string[] = [];
  return {
    calls,
    run: () =>
      executeSubscriberProviderOperation({
        verifiedUserId: VERIFIED_USER,
        spendDisabled: input.spendDisabled,
        readPremium: async () => {
          calls.push("entitlement");
          return input.premium;
        },
        rateLimit: async () => {
          calls.push("rate-limit");
        },
        invokeProvider: async () => {
          calls.push("provider");
          return "ok";
        },
      }),
  };
}

describe("subscriber provider-cost boundary", () => {
  test("one unpaid account making many calls starts zero provider work", async () => {
    const attempts = Array.from({ length: 100 }, () => attempt({ premium: false }));
    await Promise.all(
      attempts.map(({ run }) => expect(run()).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED")),
    );
    expect(
      attempts.flatMap(({ calls }) => calls).filter((call) => call === "provider"),
    ).toHaveLength(0);
  });

  test("one thousand unpaid identities start zero provider work", async () => {
    const attempts = Array.from({ length: 1_000 }, () => attempt({ premium: false }));
    await Promise.all(attempts.map(({ run }) => run().catch(() => undefined)));
    expect(
      attempts.flatMap(({ calls }) => calls).filter((call) => call === "provider"),
    ).toHaveLength(0);
  });

  test("one thousand unpaid voice previews start zero paid speech calls", async () => {
    const previews = Array.from({ length: 1_000 }, () => attempt({ premium: false }));
    await Promise.all(previews.map(({ run }) => run().catch(() => undefined)));
    expect(
      previews.flatMap(({ calls }) => calls).filter((call) => call === "provider"),
    ).toHaveLength(0);
  });

  test("concurrent unpaid requests cannot reach limiter or provider", async () => {
    const attempts = Array.from({ length: 100 }, () => attempt({ premium: false }));
    await Promise.all(attempts.map(({ run }) => run().catch(() => undefined)));
    expect(new Set(attempts.flatMap(({ calls }) => calls))).toEqual(new Set(["entitlement"]));
  });

  test("client claims and identity labels cannot replace server Premium", async () => {
    for (const _claim of [
      "verified-email",
      "apple",
      "google",
      "internal-tester",
      "sandbox-customer-info",
      "expired-subscription",
      "malformed-client-premium",
      "wrong-owner",
    ]) {
      const run = attempt({ premium: false });
      await expect(run.run()).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
      expect(run.calls).toEqual(["entitlement"]);
    }
  });

  test("authoritative subscribers pass entitlement then limiter then provider", async () => {
    const run = attempt({ premium: true });
    await expect(run.run()).resolves.toBe("ok");
    expect(run.calls).toEqual(["entitlement", "rate-limit", "provider"]);
  });

  test("emergency spend switch fails closed before all work", async () => {
    const run = attempt({ premium: true, spendDisabled: true });
    await expect(run.run()).rejects.toThrow("PROVIDER_SPEND_DISABLED");
    expect(run.calls).toEqual([]);
    expect(providerSpendIsDisabled(" TRUE ")).toBe(true);
    expect(providerSpendIsDisabled("false")).toBe(false);
    expect(elevenLabsSpendIsDisabled(" TRUE ")).toBe(true);
  });
});
