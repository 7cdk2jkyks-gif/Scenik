// Server-only, opt-in release gate. Never read from client flags or request data.
type Env = Record<string, string | undefined>;
export function appleDeletionEnabled(env: Env = process.env) {
  return env.SCENIK_APPLE_DELETION_ENABLED === "true";
}
export function requireAppleDeletionEnabled(owner: string, env: Env = process.env) {
  const allowed = env.SCENIK_APPLE_DELETION_TEST_USER_ID;
  // Exactly one canonical UID. No lists, wildcards, emails or fingerprint matching.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (
    !appleDeletionEnabled(env) ||
    !allowed ||
    !uuid.test(allowed) ||
    !uuid.test(owner) ||
    owner !== allowed
  )
    throw new Error(
      "Apple account deletion is not enabled yet. Your account has not been deleted.",
    );
}
