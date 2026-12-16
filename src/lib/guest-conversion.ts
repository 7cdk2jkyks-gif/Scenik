import type { Session, SupabaseClient, User } from "@supabase/supabase-js";
import { EMAIL_OTP_LENGTH, normalizeOtpEmail } from "./email-otp";

export type GuestProvider = "email" | "apple" | "google";
export type GuestAuth = Pick<
  SupabaseClient["auth"],
  "getUser" | "getSession" | "setSession" | "verifyOtp" | "linkIdentity" | "refreshSession"
>;
export const GUEST_LINK_FAILURE =
  "We couldn’t link this sign-in method. Your guest journeys are still here. Try another method or return to your journeys.";
export type GuestLinkAttempt = { ownerId: string; provider: GuestProvider; startedAt: number };
const PENDING_KEY = "scenik:guest-link:v1";
type PendingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Only a recovery/navigation hint. Never store email, OTP, provider tokens or
// Supabase credentials here, and never treat this marker as auth authority.
export function saveGuestLinkAttempt(storage: PendingStorage, attempt: GuestLinkAttempt) {
  storage.setItem(PENDING_KEY, JSON.stringify(attempt));
}
export function readGuestLinkAttempt(storage: PendingStorage): GuestLinkAttempt | null {
  try {
    const value = JSON.parse(storage.getItem(PENDING_KEY) ?? "null");
    if (
      !value ||
      !/^[0-9a-f-]{36}$/i.test(value.ownerId) ||
      !["email", "apple", "google"].includes(value.provider) ||
      typeof value.startedAt !== "number" ||
      value.startedAt > Date.now() ||
      Date.now() - value.startedAt > 24 * 60 * 60 * 1000
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
export function clearGuestLinkAttempt(storage: PendingStorage) {
  try {
    storage.removeItem(PENDING_KEY);
  } catch {
    // A stale navigation hint cannot grant access; do not misreport a completed
    // same-owner conversion merely because storage cleanup is unavailable.
  }
}

export async function requireConversionOwner(
  auth: GuestAuth,
  ownerId: string,
  anonymous = false,
): Promise<User> {
  const { data, error } = await auth.getUser();
  if (
    error ||
    !data.user ||
    data.user.id !== ownerId ||
    (anonymous && data.user.is_anonymous !== true)
  ) {
    throw new Error("GUEST_OWNER_CHANGED");
  }
  return data.user;
}

export async function prepareGuestCandidate(
  auth: GuestAuth,
  candidate: GuestAuth,
  ownerId: string,
) {
  await requireConversionOwner(auth, ownerId, true);
  const { data, error } = await auth.getSession();
  if (error || !data.session || data.session.user.id !== ownerId)
    throw new Error("GUEST_OWNER_CHANGED");
  const restored = await candidate.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
  if (restored.error) throw new Error("GUEST_SESSION_UNAVAILABLE");
  await requireConversionOwner(candidate, ownerId, true);
}

export async function requestGuestEmail(input: {
  auth: GuestAuth;
  ownerId: string;
  email: string;
  captchaToken: string;
  send(input: { email: string; captchaToken: string }): Promise<{ requested: boolean }>;
}) {
  const email = normalizeOtpEmail(input.email);
  if (!input.captchaToken) throw new Error("CAPTCHA_REQUIRED");
  await requireConversionOwner(input.auth, input.ownerId, true);
  const result = await input.send({ email, captchaToken: input.captchaToken });
  if (!result.requested) throw new Error("GUEST_LINK_FAILED");
  return email;
}

function requireLinkedUser(user: User | null, ownerId: string, provider: GuestProvider) {
  if (
    !user ||
    user.id !== ownerId ||
    user.is_anonymous !== false ||
    !user.identities?.some(
      (identity) => identity.provider === provider && identity.user_id === ownerId,
    )
  ) {
    throw new Error("GUEST_LINK_NOT_CONFIRMED");
  }
}

// Candidate auth uses in-memory SDK storage. An unexpected provider response must
// never publish user B to the application's auth listeners or owner caches.
export async function adoptGuestConversion(input: {
  auth: GuestAuth;
  candidate: GuestAuth;
  ownerId: string;
  provider: GuestProvider;
}): Promise<Session> {
  const linked = await requireConversionOwner(input.candidate, input.ownerId);
  requireLinkedUser(linked, input.ownerId, input.provider);
  const { data, error } = await input.candidate.getSession();
  if (error || !data.session) throw new Error("GUEST_SESSION_UNAVAILABLE");
  requireLinkedUser(data.session.user, input.ownerId, input.provider);
  await requireConversionOwner(input.auth, input.ownerId);
  const current = await input.auth.getSession();
  if (current.error || current.data.session?.user.id !== input.ownerId)
    throw new Error("GUEST_OWNER_CHANGED");
  const adopted = await input.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
  if (adopted.error || !adopted.data.session) throw new Error("GUEST_SESSION_UNAVAILABLE");
  requireLinkedUser(adopted.data.user, input.ownerId, input.provider);
  return adopted.data.session;
}

export async function verifyGuestEmail(input: {
  auth: GuestAuth;
  candidate: GuestAuth;
  ownerId: string;
  email: string;
  token: string;
}) {
  const email = normalizeOtpEmail(input.email);
  if (!new RegExp(`^[0-9]{${EMAIL_OTP_LENGTH}}$`).test(input.token)) throw new Error("INVALID_OTP");
  await prepareGuestCandidate(input.auth, input.candidate, input.ownerId);
  const { data, error } = await input.candidate.verifyOtp({
    email,
    token: input.token,
    type: "email_change",
  });
  if (error) throw new Error("GUEST_CODE_INVALID");
  requireLinkedUser(data.user, input.ownerId, "email");
  return adoptGuestConversion({ ...input, provider: "email" });
}

export async function linkGuestNativeIdentity(input: {
  auth: GuestAuth;
  candidate: GuestAuth;
  ownerId: string;
  provider: "apple" | "google";
  captchaToken: string;
  obtainToken(): Promise<{ token: string; nonce: string }>;
}) {
  if (!input.captchaToken) throw new Error("CAPTCHA_REQUIRED");
  await prepareGuestCandidate(input.auth, input.candidate, input.ownerId);
  const credentials = await input.obtainToken();
  if (!credentials.token || !credentials.nonce) throw new Error("GUEST_PROVIDER_FAILED");
  // The app may have changed account while the system provider sheet was open.
  await requireConversionOwner(input.auth, input.ownerId, true);
  const { data, error } = await input.candidate.linkIdentity({
    provider: input.provider,
    token: credentials.token,
    nonce: credentials.nonce,
    options: { captchaToken: input.captchaToken },
  });
  if (error) throw new Error("GUEST_LINK_FAILED");
  requireLinkedUser(data.user, input.ownerId, input.provider);
  return adoptGuestConversion(input);
}

// Handles interruption after the backend linked A but before the app adopted its
// refreshed JWT. getUser is authoritative; a persisted marker alone is not proof.
export async function recoverGuestConversion(input: {
  auth: GuestAuth;
  ownerId: string;
  provider: GuestProvider;
}) {
  const user = await requireConversionOwner(input.auth, input.ownerId);
  if (user.is_anonymous) return false;
  requireLinkedUser(user, input.ownerId, input.provider);
  const refreshed = await input.auth.refreshSession();
  if (refreshed.error) throw new Error("GUEST_SESSION_UNAVAILABLE");
  requireLinkedUser(refreshed.data.user, input.ownerId, input.provider);
  return true;
}

export function guestConversionMessage(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  if (code === "CAPTCHA_REQUIRED") return "Please complete the security check.";
  if (code === "INVALID_EMAIL") return "Enter a valid email address.";
  if (code === "INVALID_OTP" || code === "GUEST_CODE_INVALID")
    return "That code is invalid or has expired. Try again or request a new code.";
  if (code === "GUEST_OWNER_CHANGED")
    return "Your session changed. Return to your journeys and try again.";
  return GUEST_LINK_FAILURE;
}
