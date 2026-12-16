import { beforeEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  resetPaddlePriceResolverForTests,
  resolveCanonicalPaddlePrice,
  trustedPaddleEnvironment,
} from "./paddle-price-resolver.server";

describe("public Paddle price resolver security boundary", () => {
  beforeEach(resetPaddlePriceResolverForTests);

  test.each([
    ["scenik_premium_monthly_v2", "pri_monthly"],
    ["scenik_premium_annual_v2", "pri_annual"],
  ])("resolves canonical alias %s", async (alias, providerId) => {
    let calls = 0;
    await expect(
      resolveCanonicalPaddlePrice({
        alias,
        environment: "live",
        fetchPrice: async () => {
          calls += 1;
          return { data: [{ id: providerId }] };
        },
      }),
    ).resolves.toBe(providerId);
    expect(calls).toBe(1);
  });

  test.each(["arbitrary", "pro_real123", "pri_direct", "", " monthly ", null, {}])(
    "rejects hostile alias %p before provider work",
    async (alias) => {
      let calls = 0;
      await expect(
        resolveCanonicalPaddlePrice({
          alias,
          environment: "live",
          fetchPrice: async () => {
            calls += 1;
            return { data: [{ id: "pri_should_not_run" }] };
          },
        }),
      ).rejects.toThrow("PADDLE_PRICE_NOT_FOUND");
      expect(calls).toBe(0);
    },
  );

  test("derives Production environment server-side and rejects malformed trusted config", () => {
    expect(
      trustedPaddleEnvironment({ NODE_ENV: "production", SCENIK_PADDLE_ENVIRONMENT: "sandbox" }),
    ).toBe("live");
    expect(trustedPaddleEnvironment({ VERCEL_ENV: "production" })).toBe("live");
    expect(trustedPaddleEnvironment({ SCENIK_PADDLE_ENVIRONMENT: "sandbox" })).toBe("sandbox");
    expect(() => trustedPaddleEnvironment({ SCENIK_PADDLE_ENVIRONMENT: "hostile" })).toThrow(
      "PADDLE_PRICE_UNAVAILABLE",
    );
  });

  test("single-flights concurrent requests and serves repeated requests from bounded cache", async () => {
    let calls = 0;
    const resolve = () =>
      resolveCanonicalPaddlePrice({
        alias: "scenik_premium_monthly_v2",
        environment: "live",
        nowMs: 1_000,
        fetchPrice: async () => {
          calls += 1;
          return { data: [{ id: "pri_monthly" }] };
        },
      });
    expect(await Promise.all([resolve(), resolve(), resolve()])).toEqual([
      "pri_monthly",
      "pri_monthly",
      "pri_monthly",
    ]);
    expect(await resolve()).toBe("pri_monthly");
    expect(calls).toBe(1);
  });

  test("provider failure is sanitized and temporarily throttles retries without poisoning cache", async () => {
    let calls = 0;
    const resolve = (nowMs: number, succeeds: boolean) =>
      resolveCanonicalPaddlePrice({
        alias: "scenik_premium_annual_v2",
        environment: "live",
        nowMs,
        fetchPrice: async () => {
          calls += 1;
          if (!succeeds) throw new Error("private Paddle payload and credential");
          return { data: [{ id: "pri_annual" }] };
        },
      });
    await expect(resolve(1_000, false)).rejects.toThrow("PADDLE_PRICE_UNAVAILABLE");
    await expect(resolve(1_001, true)).rejects.toThrow("PADDLE_PRICE_UNAVAILABLE");
    expect(calls).toBe(1);
    await expect(resolve(6_001, true)).resolves.toBe("pri_annual");
    expect(calls).toBe(2);
  });

  test("serves a last-known allowlisted price during a bounded provider outage", async () => {
    let calls = 0;
    const resolve = (nowMs: number, succeeds: boolean) =>
      resolveCanonicalPaddlePrice({
        alias: "scenik_premium_monthly_v2",
        environment: "live",
        nowMs,
        fetchPrice: async () => {
          calls += 1;
          if (!succeeds) throw new Error("provider unavailable");
          return { data: [{ id: "pri_monthly" }] };
        },
      });
    await expect(resolve(1_000, true)).resolves.toBe("pri_monthly");
    await expect(resolve(60 * 60_000 + 1_001, false)).resolves.toBe("pri_monthly");
    expect(calls).toBe(2);
  });

  test("public caller cannot send environment and retains anonymous pricing access", async () => {
    const server = await readFile("src/lib/payments.functions.ts", "utf8");
    const client = await readFile("src/lib/paddle.ts", "utf8");
    expect(server).toContain("z.object({ priceId: z.string() }).strict()");
    expect(server).toContain("trustedPaddleEnvironment()");
    expect(client).toContain("resolvePaddlePrice({ data: { priceId } })");
    expect(client).not.toContain("resolvePaddlePrice({ data: { priceId, environment }");
  });
});
