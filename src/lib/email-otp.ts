import { classifyOtpFailure, type OtpFailure, type OtpStage } from "./email-otp-diagnostics";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requirePermanentSignupEmail } from "./disposable-email";

// Production 2 was inspected as eight digits. Keep the release configuration
// contract explicit; do not silently fall back to Supabase's six-digit default.
export const EMAIL_OTP_LENGTH = 8;
// Supabase Auth enforces the same per-email minimum interval server-side.
// This timer is only presentation; resetting it never bypasses Auth limits.
export const EMAIL_OTP_RESEND_SECONDS = 60;
export type EmailOtpAuth = Pick<
  SupabaseClient["auth"],
  "getSession" | "signInWithOtp" | "verifyOtp"
>;

export function normalizeOtpEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (!z.string().email().max(254).safeParse(email).success) throw new Error("INVALID_EMAIL");
  requirePermanentSignupEmail(email);
  return email;
}

export function maskedOtpEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}•••@${domain}`;
}

export function resendSecondsRemaining(availableAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((availableAt - now) / 1000));
}

export async function requireSafeEmailSession(auth: Pick<EmailOtpAuth, "getSession">) {
  const { data, error } = await auth.getSession();
  if (error) throw error;
  // signInWithOtp does NOT upgrade anonymous identities. Never replace a guest
  // owner. updateUser/email_change requires a separately validated linking and
  // abuse-control configuration; see the release plan.
  if (data.session?.user.is_anonymous) throw new Error("GUEST_LINK_REQUIRED");
}

export async function requestEmailOtp(input: {
  auth: EmailOtpAuth;
  email: string;
  captchaToken?: string;
  captchaRequired: boolean;
  onFailure?(failure: OtpFailure): void;
}): Promise<string> {
  let stage: OtpStage = "preflight";
  try {
    const email = normalizeOtpEmail(input.email);
    if (input.captchaRequired && !input.captchaToken) throw new Error("CAPTCHA_REQUIRED");
    stage = "session_validation";
    await requireSafeEmailSession(input.auth);
    stage = "otp_request";
    const { error } = await input.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        ...(input.captchaToken ? { captchaToken: input.captchaToken } : {}),
      },
    });
    if (error) throw error;
    // Deliberately ignore user/identity fields: identical UI for new/existing users.
    return email;
  } catch (error) {
    input.onFailure?.(classifyOtpFailure(error, stage));
    throw error;
  }
}

export async function verifyEmailOtp(input: {
  auth: EmailOtpAuth;
  email: string;
  token: string;
}): Promise<void> {
  const email = normalizeOtpEmail(input.email);
  if (!new RegExp(`^[0-9]{${EMAIL_OTP_LENGTH}}$`).test(input.token)) {
    throw new Error("INVALID_OTP");
  }
  await requireSafeEmailSession(input.auth);
  const { data, error } = await input.auth.verifyOtp({ email, token: input.token, type: "email" });
  if (error) throw error;
  if (
    !data.session ||
    !data.user ||
    data.user.is_anonymous ||
    data.session.user.id !== data.user.id
  ) {
    throw new Error("OTP_SESSION_FAILED");
  }
  // Supabase owns persistence and auth events. Never store the OTP or invent a
  // parallel session. Route guards and onboarding perform the owner handoff.
}
