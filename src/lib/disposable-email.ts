const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com",
  "dispostable.com",
  "fakeinbox.com",
  "guerrillamail.com",
  "maildrop.cc",
  "mailinator.com",
  "sharklasers.com",
  "temp-mail.org",
  "tempmail.com",
  "throwawaymail.com",
  "yopmail.com",
]);

export const PERMANENT_EMAIL_REQUIRED =
  "Please use a permanent email address to create your Scenik account.";

export function normalizedEmailDomain(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || at === normalized.length - 1 || normalized.indexOf("@") !== at) return null;
  const domain = normalized.slice(at + 1).replace(/\.$/, "");
  if (
    domain.length > 253 ||
    !domain.includes(".") ||
    domain.split(".").some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return null;
  return domain;
}

export function isDisposableEmail(email: string): boolean {
  const domain = normalizedEmailDomain(email);
  if (!domain) return false;
  return [...DISPOSABLE_DOMAINS].some(
    (blocked) => domain === blocked || domain.endsWith(`.${blocked}`),
  );
}

export function requirePermanentSignupEmail(email: string): void {
  if (!normalizedEmailDomain(email) || isDisposableEmail(email)) {
    throw new Error(PERMANENT_EMAIL_REQUIRED);
  }
}
