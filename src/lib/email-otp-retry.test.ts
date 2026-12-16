import { expect, test } from "bun:test";
import { requestEmailOtp, type EmailOtpAuth } from "./email-otp";
import { classifyOtpFailure, otpRetryPolicy, type OtpFailure } from "./email-otp-diagnostics";

function fixture(error?: unknown, sessionError?: unknown) {
  let sends = 0;
  const failures: OtpFailure[] = [];
  const auth = {
    getSession: async () => ({ data: { session: null }, error: sessionError }),
    signInWithOtp: async () => {
      sends++;
      return { error };
    },
  } as unknown as EmailOtpAuth;
  return {
    failures,
    sends: () => sends,
    request: () =>
      requestEmailOtp({
        auth,
        email: "person@example.com",
        captchaRequired: true,
        captchaToken: "private-captcha",
        onFailure: (f) => failures.push(f),
      }),
  };
}

test("successful request alone starts normal cooldown after confirmation", async () => {
  let finish!: (value: { error: null }) => void;
  let cooldown = 0;
  const auth = {
    getSession: async () => ({ data: { session: null }, error: null }),
    signInWithOtp: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  } as unknown as EmailOtpAuth;
  const pending = requestEmailOtp({
    auth,
    email: "person@example.com",
    captchaRequired: false,
  }).then(() => {
    cooldown = otpRetryPolicy().seconds;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(cooldown).toBe(0);
  finish({ error: null });
  await pending;
  expect(cooldown).toBe(60);
});

test("definitive rejection has no normal cooldown and captures safe classification", async () => {
  const f = fixture({ status: 400, code: "captcha_failed", message: "private-captcha" });
  await expect(f.request()).rejects.toBeDefined();
  expect(f.failures).toEqual([
    {
      stage: "otp_request",
      classification: "captcha_auth_rejection",
      code: "captcha_failed",
      status: 400,
    },
  ]);
  expect(otpRetryPolicy(f.failures[0])).toEqual({ kind: "none", seconds: 0 });
});

test("session validation failure sends nothing and imposes no send cooldown", async () => {
  const f = fixture(undefined, new Error("private-session-token"));
  await expect(f.request()).rejects.toThrow();
  expect(f.sends()).toBe(0);
  expect(f.failures[0].classification).toBe("session_validation");
  expect(otpRetryPolicy(f.failures[0]).seconds).toBe(0);
});

test("rate limits use conservative SDK fallback or authoritative Retry-After", async () => {
  const f = fixture({ status: 429, code: "over_email_send_rate_limit" });
  await expect(f.request()).rejects.toBeDefined();
  expect(otpRetryPolicy(f.failures[0])).toEqual({ kind: "rate_limit", seconds: 60 });
  expect(otpRetryPolicy(f.failures[0], "120").seconds).toBe(120);
  expect(otpRetryPolicy(f.failures[0], "Thu, 01 Jan 1970 00:02:00 GMT", 0).seconds).toBe(120);
  expect(otpRetryPolicy(f.failures[0], "invalid").seconds).toBe(60);
});

test("uncertain network result blocks rapid retry without claiming success", async () => {
  const f = fixture(new TypeError("fetch failed person@example.com private-token"));
  await expect(f.request()).rejects.toThrow();
  expect(otpRetryPolicy(f.failures[0])).toEqual({ kind: "uncertain", seconds: 30 });
  expect(f.sends()).toBe(1);
});

test("diagnostics never copy arbitrary codes, messages, tokens or nested data", () => {
  const diagnostic = classifyOtpFailure(
    {
      code: "person@example.com",
      status: 400,
      message: "12345678",
      captchaToken: "private-captcha",
      access_token: "private-access",
      originalError: { smtp: "private-smtp" },
    },
    "otp_request",
  );
  expect(diagnostic).toEqual({
    stage: "otp_request",
    classification: "otp_request_error",
    code: "unclassified",
    status: 400,
  });
  expect(Object.keys(diagnostic).sort()).toEqual(["classification", "code", "stage", "status"]);
  expect(classifyOtpFailure({ status: "private", code: "private" }, "otp_request")).toEqual({
    stage: "otp_request",
    classification: "network_unknown",
    code: "unclassified",
  });
});

test("server OTP errors retain their boundary while guarding uncertain sends", () => {
  const failure = classifyOtpFailure({ status: 500, code: "unexpected_failure" }, "otp_request");
  expect(failure.classification).toBe("otp_request_error");
  expect(otpRetryPolicy(failure)).toEqual({ kind: "uncertain", seconds: 30 });
});
