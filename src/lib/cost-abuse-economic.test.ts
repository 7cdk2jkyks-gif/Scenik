import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { consumeAbuseLimit, type AbuseOperation } from "./abuse-control.server";
import { requestEmailOtp, type EmailOtpAuth } from "./email-otp";
import { executeRouteGenerationOrchestration } from "./route-generation-orchestration.server";

function atomicClient() {
  const counts = new Map<string, number>();
  return {
    rpc: async (
      _name: "consume_abuse_operation",
      args: {
        p_signal_hash: string;
        p_operation: AbuseOperation;
        p_limit: number;
        p_window_seconds: number;
      },
    ) => {
      const key = `${args.p_signal_hash}:${args.p_operation}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { data: count <= args.p_limit, error: null };
    },
  };
}

async function allowedAttempts(operation: AbuseOperation, attempts: number): Promise<number> {
  const client = atomicClient();
  let allowed = 0;
  for (let index = 0; index < attempts; index += 1) {
    try {
      await consumeAbuseLimit({ client, operation, signalHash: "a".repeat(64) });
      allowed += 1;
    } catch {
      // Expected bounded denial.
    }
  }
  return allowed;
}

describe("cost-abuse economic simulations", () => {
  test("one thousand captcha-less or disposable signups send zero emails", async () => {
    let signupCalls = 0;
    const auth = {
      getSession: async () => ({ data: { session: null }, error: null }),
      signInWithOtp: async () => {
        signupCalls += 1;
        return { error: null };
      },
    } as unknown as EmailOtpAuth;
    for (let index = 0; index < 1_000; index += 1) {
      await requestEmailOtp({
        auth,
        email: `person-${index}@example.com`,
        captchaRequired: true,
      }).catch(() => undefined);
      await requestEmailOtp({
        auth,
        email: `person-${index}@mailinator.com`,
        captchaRequired: true,
      }).catch(() => undefined);
    }
    expect(signupCalls).toBe(0);
  });

  test("public scraping and authenticated spam are bounded before database work", async () => {
    expect(await allowedAttempts("community_read", 1_000)).toBe(120);
    expect(await allowedAttempts("comment_write", 1_000)).toBe(20);
    expect(await allowedAttempts("road_report_write", 1_000)).toBe(30);
    expect(await allowedAttempts("saved_search_write", 1_000)).toBe(30);
    expect(await allowedAttempts("copy_route_write", 1_000)).toBe(10);
  });

  test("one hundred legitimate subscribers retain one provider call each", async () => {
    let providers = 0;
    await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        executeRouteGenerationOrchestration({
          verifiedUserId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          internalTester: false,
          readPremium: async () => true,
          dependencies: {
            rateLimit: async () => undefined,
            reserve: async () => undefined,
            generateRoute: async () => {
              providers += 1;
              return true;
            },
          },
        }),
      ),
    );
    expect(providers).toBe(100);
  });

  test("direct endpoint wiring and absent email triggers remain explicit", async () => {
    const [community, searches, reports, nativeGoogle, authRoute] = await Promise.all([
      readFile("src/lib/community.functions.ts", "utf8"),
      readFile("src/lib/searches.functions.ts", "utf8"),
      readFile("src/lib/reports.functions.ts", "utf8"),
      readFile("src/lib/native-google.server.ts", "utf8"),
      readFile("src/routes/auth.tsx", "utf8"),
    ]);
    expect(community).toContain('operation: "community_read"');
    expect(community).toContain('operation: "comment_write"');
    expect(community).toContain('operation: "copy_route_write"');
    expect(searches).toContain('operation: "saved_search_write"');
    expect(reports).toContain('operation: "road_report_write"');
    expect(nativeGoogle).toContain('operation: "native_google_replay"');
    expect(authRoute).not.toMatch(/resetPasswordForEmail|signInWithOtp|\.resend\(/);
  });
});
