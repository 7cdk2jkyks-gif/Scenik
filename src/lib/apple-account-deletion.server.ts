import { requireAppleDeletionEnabled } from "./apple-deletion-gate.server";
import { sign } from "node:crypto";
import {
  configuration,
  linkedAppleSubject,
  validateAppleDeletionState,
  validateAppleDeletionIdentity,
  APPLE_DELETION_CALLBACK,
} from "./apple-deletion-prerequisites.server";
import { deleteAccountAtAuthoritativeBoundary } from "./account-deletion";

type Env = Record<string, string | undefined>;
export type DeletionUser = {
  id: string;
  is_anonymous?: boolean;
  identities?: Array<{ provider: string; identity_data?: Record<string, unknown> }>;
};
export function requiresAppleDeletion(user: DeletionUser, owner: string): boolean {
  if (
    user.id !== owner ||
    user.is_anonymous ||
    !Array.isArray(user.identities) ||
    user.identities.length === 0
  )
    throw new Error("Account verification failed. Please sign in again.");
  if (!user.identities.some((i) => i.provider === "apple")) return false;
  linkedAppleSubject(user, owner);
  return true;
}
export function appleClientSecret(audience: string, env: Env, now: number): string {
  const config = configuration(env);
  if (![config.native, config.web].includes(audience)) throw new Error("APPLE_DELETION_CONFIG");
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: config.kid })).toString(
    "base64url",
  );
  const body = Buffer.from(
    JSON.stringify({
      iss: config.team,
      sub: audience,
      aud: "https://appleid.apple.com",
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + 300,
    }),
  ).toString("base64url");
  return `${header}.${body}.${sign("sha256", Buffer.from(`${header}.${body}`), { key: config.key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
// Fixed destinations only. No provider errors, URLs, codes, JWTs or keys logged.
async function boundedText(response: Response, limit = 32768) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error("APPLE_RESPONSE_INVALID");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString();
}
export async function completeAppleAccountDeletion(input: {
  owner: string;
  state: string;
  cookie: string;
  code: string;
  idToken: string;
  readUser(): Promise<DeletionUser>;
  deleteUser(owner: string): Promise<{ error: unknown | null }>;
  fetcher?: typeof fetch;
  env?: Env;
  now?: () => number;
}): Promise<{ ok: true }> {
  const env = input.env ?? process.env;
  requireAppleDeletionEnabled(input.owner, env);
  const clock = input.now ?? Date.now;
  const fetcher = input.fetcher ?? fetch;
  let revocationConfirmed = false;
  try {
    const state = validateAppleDeletionState(input.state, input.cookie, env, clock());
    if (
      state.owner !== input.owner ||
      !input.code ||
      input.code.length > 4096 ||
      !input.idToken ||
      input.idToken.length > 16384
    )
      throw new Error();
    const checkOwner = async () => {
      const user = await input.readUser();
      if (
        !requiresAppleDeletion(user, input.owner) ||
        linkedAppleSubject(user, input.owner) !== state.subject
      )
        throw new Error();
    };
    await checkOwner();
    const keyResponse = await fetcher("https://appleid.apple.com/auth/keys", {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (keyResponse.status !== 200) throw new Error();
    const keys = JSON.parse(await boundedText(keyResponse)).keys;
    if (!Array.isArray(keys) || keys.length > 20) throw new Error();
    validateAppleDeletionIdentity(input.idToken, state, keys, clock());
    const secret = appleClientSecret(state.audience, env, clock());
    const tokenBody = new URLSearchParams({
      client_id: state.audience,
      client_secret: secret,
      code: input.code,
      grant_type: "authorization_code",
    });
    if (state.audience === configuration(env).web)
      tokenBody.set("redirect_uri", APPLE_DELETION_CALLBACK);
    const exchanged = await fetcher("https://appleid.apple.com/auth/token", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: tokenBody,
      signal: AbortSignal.timeout(10000),
    });
    if (exchanged.status !== 200) throw new Error();
    const tokens = JSON.parse(await boundedText(exchanged));
    if (
      tokens.error ||
      typeof tokens.id_token !== "string" ||
      typeof tokens.refresh_token !== "string" ||
      !tokens.refresh_token ||
      tokens.refresh_token.length > 8192
    )
      throw new Error();
    // Verifies the identity bound to the exchanged single-use code, not merely
    // the separately supplied identity token. No persistent provider token cache.
    validateAppleDeletionIdentity(tokens.id_token, state, keys, clock());
    validateAppleDeletionState(input.state, input.cookie, env, clock());
    await checkOwner();
    const revoked = await fetcher("https://appleid.apple.com/auth/revoke", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: state.audience,
        client_secret: secret,
        token: tokens.refresh_token,
        token_type_hint: "refresh_token",
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (revoked.status !== 200 || (await boundedText(revoked, 4096)).trim() !== "")
      throw new Error();
    revocationConfirmed = true;
    validateAppleDeletionState(input.state, input.cookie, env, clock());
    await checkOwner();
    return await deleteAccountAtAuthoritativeBoundary({
      verifiedUserId: input.owner,
      deleteUser: input.deleteUser,
    });
  } catch {
    // A timeout may follow a committed provider/database operation; do not claim
    // the account is intact or deleted without confirmation.
    throw new Error(
      revocationConfirmed
        ? "Apple access was revoked, but account deletion could not be confirmed. Please sign in again and retry or contact support."
        : "Apple verification or revocation could not be confirmed. Account deletion was not attempted. Please retry.",
    );
  }
}
