import { describe, expect, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import {
  EMAIL_OTP_LENGTH,
  requestEmailOtp,
  verifyEmailOtp,
  normalizeOtpEmail,
  maskedOtpEmail,
  resendSecondsRemaining,
  type EmailOtpAuth,
} from "./email-otp";
import { safeEmailAuthMessage } from "./auth-hardening";
import { authReturnPath } from "./web-auth";
import {
  handoffPreAuthOnboardingDraft,
  savePreAuthOnboardingDraft,
  readPreAuthOnboardingDraft,
  onboardingPreferencesSchema,
} from "./onboarding-domain";

const OWNER = "11111111-1111-4111-8111-111111111111";
function fixture(options: { guest?: boolean; error?: unknown; missingSession?: boolean } = {}) {
  const calls: { method: string; input: unknown }[] = [];
  const user = { id: OWNER, is_anonymous: false };
  const session = { user };
  const auth = {
    getSession: async () => ({
      data: { session: options.guest ? { user: { is_anonymous: true } } : null },
      error: null,
    }),
    signInWithOtp: async (input: unknown) => {
      calls.push({ method: "send", input });
      return { data: { user: null, session: null }, error: options.error ?? null };
    },
    verifyOtp: async (input: unknown) => {
      calls.push({ method: "verify", input });
      return {
        data: { user, session: options.missingSession ? null : session },
        error: options.error ?? null,
      };
    },
  } as unknown as EmailOtpAuth;
  return { auth, calls };
}

describe("passwordless email boundary", () => {
  test("normalizes email, preserves plus addressing and rejects malformed/disposable input", () => {
    expect(normalizeOtpEmail(" Person+drive@Example.com ")).toBe("person+drive@example.com");
    for (const email of [
      "bad",
      "a b@example.com",
      "a@b@c.com",
      "a\n@example.com",
      "x@mailinator.com",
    ]) {
      expect(() => normalizeOtpEmail(email)).toThrow();
    }
    expect(maskedOtpEmail("person@example.com")).toBe("p•••@example.com");
  });
  test("sends through the public OTP boundary with CAPTCHA and no account lookup", async () => {
    const { auth, calls } = fixture();
    expect(
      await requestEmailOtp({
        auth,
        email: " Person@Example.com ",
        captchaRequired: true,
        captchaToken: "challenge",
      }),
    ).toBe("person@example.com");
    expect(calls).toEqual([
      {
        method: "send",
        input: {
          email: "person@example.com",
          options: { shouldCreateUser: true, captchaToken: "challenge" },
        },
      },
    ]);
  });
  test("missing CAPTCHA and invalid email send nothing", async () => {
    const { auth, calls } = fixture();
    await expect(
      requestEmailOtp({ auth, email: "person@example.com", captchaRequired: true }),
    ).rejects.toThrow("CAPTCHA_REQUIRED");
    await expect(requestEmailOtp({ auth, email: "bad", captchaRequired: false })).rejects.toThrow(
      "INVALID_EMAIL",
    );
    expect(calls).toEqual([]);
  });
  test("verifies eight digits with type email and requires a canonical session", async () => {
    expect(EMAIL_OTP_LENGTH).toBe(8);
    const { auth, calls } = fixture();
    await verifyEmailOtp({ auth, email: "Person@example.com", token: "12345678" });
    expect(calls).toEqual([
      {
        method: "verify",
        input: { email: "person@example.com", token: "12345678", type: "email" },
      },
    ]);
    await expect(
      verifyEmailOtp({
        auth: fixture({ missingSession: true }).auth,
        email: "person@example.com",
        token: "12345678",
      }),
    ).rejects.toThrow("OTP_SESSION_FAILED");
  });
  test("invalid or expired codes cannot report success", async () => {
    for (const token of ["123456", "abcdefgh", "123456789"]) {
      const { auth, calls } = fixture();
      await expect(verifyEmailOtp({ auth, email: "person@example.com", token })).rejects.toThrow(
        "INVALID_OTP",
      );
      expect(calls).toHaveLength(0);
    }
    for (const code of ["otp_expired", "invalid_credentials"]) {
      const error = { code, message: "private details" };
      await expect(
        verifyEmailOtp({
          auth: fixture({ error }).auth,
          email: "person@example.com",
          token: "12345678",
        }),
      ).rejects.toBe(error);
      expect(safeEmailAuthMessage(error)).toContain("invalid or has expired");
    }
  });
  test("existing/non-existing identity errors and arbitrary payloads never enumerate", () => {
    const generic = safeEmailAuthMessage(new Error("private"));
    for (const code of [
      "user_already_exists",
      "user_already_registered",
      "email_not_confirmed",
      "user_not_found",
      "signup_disabled",
    ]) {
      expect(safeEmailAuthMessage({ code, message: "person@example.com" })).toBe(generic);
    }
  });
  test("platform rate limits fail safely even if the client timer is bypassed", async () => {
    const error = { code: "over_email_send_rate_limit" };
    await expect(
      requestEmailOtp({
        auth: fixture({ error }).auth,
        email: "person@example.com",
        captchaRequired: false,
      }),
    ).rejects.toBe(error);
    expect(safeEmailAuthMessage(error)).toBe("Please wait a moment before trying again.");
    expect(resendSecondsRemaining(60_000, 0)).toBe(60);
    expect(resendSecondsRemaining(60_000, 59_001)).toBe(1);
    expect(resendSecondsRemaining(60_000, 60_000)).toBe(0);
  });
  test("guest sessions never become unrelated email owners on send or verify", async () => {
    const { auth, calls } = fixture({ guest: true });
    await expect(
      requestEmailOtp({
        auth,
        email: "person@example.com",
        captchaRequired: true,
        captchaToken: "challenge",
      }),
    ).rejects.toThrow("GUEST_LINK_REQUIRED");
    await expect(
      verifyEmailOtp({ auth, email: "person@example.com", token: "12345678" }),
    ).rejects.toThrow("GUEST_LINK_REQUIRED");
    expect(calls).toEqual([]);
  });
  test("SDK contract reuses an existing email owner without signup/password endpoints", async () => {
    const paths: string[] = [];
    const auth = createClient("https://auth.example.test", "public-test-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        fetch: (async (url: RequestInfo | URL) => {
          const path = new URL(String(url)).pathname;
          paths.push(path);
          return new Response(
            JSON.stringify(
              path.endsWith("/otp")
                ? {}
                : {
                    access_token: "test-access",
                    refresh_token: "test-refresh",
                    token_type: "bearer",
                    expires_in: 3600,
                    user: {
                      id: OWNER,
                      email: "person@example.com",
                      is_anonymous: false,
                      aud: "authenticated",
                      app_metadata: { provider: "email" },
                    },
                  },
            ),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }) as typeof fetch,
      },
    }).auth;
    await requestEmailOtp({
      auth,
      email: "person@example.com",
      captchaRequired: true,
      captchaToken: "challenge",
    });
    await verifyEmailOtp({ auth, email: "person@example.com", token: "12345678" });
    expect((await auth.getSession()).data.session?.user.id).toBe(OWNER);
    expect(paths).toEqual(["/auth/v1/otp", "/auth/v1/verify"]);
  });
  test("OTP success continues onboarding; failed persistence retains the pre-auth draft", async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const preferences = onboardingPreferencesSchema.parse({
      onboardingVersion: 1,
      onboardingCompletedAt: null,
      drivingPriorities: [],
      preferredThemes: ["Forest"],
      preferredMoods: ["Peaceful"],
      preferredExtraTime: 30,
      journeyOccasions: [],
      travelCompanions: [],
      detourPriorities: [],
    });
    savePreAuthOnboardingDraft(storage, preferences);
    await verifyEmailOtp({ auth: fixture().auth, email: "person@example.com", token: "12345678" });
    expect(authReturnPath("onboarding")).toBe("/onboarding");
    const input = { storage, authenticatedUserId: OWNER, existing: null };
    await expect(
      handoffPreAuthOnboardingDraft({
        ...input,
        persist: async () => {
          throw new Error("failed");
        },
      }),
    ).rejects.toThrow("failed");
    expect(readPreAuthOnboardingDraft(storage)).toEqual(preferences);
    expect(
      await handoffPreAuthOnboardingDraft({
        ...input,
        persist: async (record) => {
          expect(record.ownerId).toBe(OWNER);
        },
      }),
    ).toBe("applied");
    expect(readPreAuthOnboardingDraft(storage)).toBeNull();
  });
  test("customer route has no password surfaces; code has autofill and accessible labels", async () => {
    const source = await Bun.file(`${process.cwd()}/src/routes/auth.tsx`).text();
    expect(source).not.toMatch(
      /signInWithPassword|signUp\(|type="password"|forgot.password|reset.password/i,
    );
    expect(source).toContain('autoComplete="one-time-code"');
    expect(source).toContain('inputMode="numeric"');
    expect(source).toContain('role="alert"');
    expect(source).toContain('htmlFor="email-otp"');
    expect(source).toContain("keyboard-scroll");
    expect(source).toContain("Continue with Google");
    expect(source).toContain("<AppleSignInButton");
    expect(source).toContain("Continue as guest");
  });
});
