import { normalizeOtpEmail } from "./email-otp";

export function guestLinkRedirectUrl(
  configuredOrigin = process.env.SCENIK_GUEST_LINK_ORIGIN,
): string {
  if (!configuredOrigin) throw new Error("GUEST_LINK_UNAVAILABLE");
  const url = new URL(configuredOrigin);
  const local =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "8080";
  if (
    (!local && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("GUEST_LINK_UNAVAILABLE");
  // Explicit trusted deployment setting, never a caller-selected origin or a
  // fallback to Production during non-production provider acceptance.
  return `${url.origin}/auth`;
}

export async function executeGuestEmailLink(input: {
  enabled: boolean;
  ownerId: string;
  email: string;
  captchaToken: string;
  verifyOwner(): Promise<{ id: string; is_anonymous?: boolean }>;
  limit(): Promise<void>;
  verifyCaptcha(token: string): Promise<boolean>;
  updateEmail(email: string): Promise<{ id: string }>;
}): Promise<{ requested: boolean }> {
  try {
    if (!input.enabled || !input.captchaToken) return { requested: false };
    const email = normalizeOtpEmail(input.email);
    const user = await input.verifyOwner();
    if (user.id !== input.ownerId || user.is_anonymous !== true) return { requested: false };
    await input.limit();
    if (!(await input.verifyCaptcha(input.captchaToken))) return { requested: false };
    const updated = await input.updateEmail(email);
    return { requested: updated.id === input.ownerId };
  } catch {
    // Never reflect identity collisions, email existence, provider bodies or keys.
    return { requested: false };
  }
}

export async function verifyGuestTurnstile(token: string): Promise<boolean> {
  const secret = process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET;
  const hostnames = process.env.SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!secret || !hostnames?.length || !token || token.length > 2048) return false;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return (
      result.success === true &&
      hostnames.includes(result.hostname) &&
      result.action === "guest-conversion"
    );
  } catch {
    return false;
  }
}

// Supported Auth REST equivalent of updateUser({email}), with the caller's JWT
// and public key. Never use the admin API to attach or confirm an identity.
export async function updateGuestEmailWithUserToken(input: {
  url: string;
  publishableKey: string;
  accessToken: string;
  email: string;
}): Promise<{ id: string }> {
  const response = await fetch(`${input.url.replace(/\/$/, "")}/auth/v1/user`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      apikey: input.publishableKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: input.email }),
  });
  if (!response.ok) throw new Error("GUEST_LINK_FAILED");
  const user = await response.json();
  if (typeof user.id !== "string") throw new Error("GUEST_LINK_FAILED");
  return { id: user.id };
}
