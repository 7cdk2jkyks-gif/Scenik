import { requireAppleDeletionEnabled } from "./apple-deletion-gate.server";
import {
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} from "node:crypto";

export const APPLE_DELETION_CALLBACK =
  "https://www.goscenik.com/api/public/auth/apple-deletion/callback";
export const APPLE_DELETION_COOKIE = "__Host-scenik-apple-deletion";
const TTL = 300;
type Env = Record<string, string | undefined>;
const failure = () => new Error("APPLE_DELETION_VALIDATION_FAILED");

export function configuration(env: Env) {
  const team = env.APPLE_TEAM_ID;
  const kid = env.APPLE_KEY_ID;
  const native = env.APPLE_NATIVE_CLIENT_ID;
  const web = env.APPLE_WEB_CLIENT_ID;
  if (
    !team ||
    !kid ||
    !/^[A-Z0-9]{10}$/.test(team) ||
    !/^[A-Z0-9]{10}$/.test(kid) ||
    native !== "com.GoScenik" ||
    !web ||
    !/^[A-Za-z0-9][A-Za-z0-9.-]{2,254}$/.test(web) ||
    web === native
  )
    throw failure();
  const key = createPrivateKey((env.APPLE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"));
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
    throw failure();
  return { team, kid, native, web, key };
}

// No endpoint: invoke only from a trusted server/operator context. No values or
// cryptographic material are returned, even when parsing/signing fails.
export function checkAppleDeletionCredentials(env: Env = process.env): {
  localConfiguration: "PASS" | "FAIL";
  appleAssociation: "UNVERIFIED";
} {
  try {
    const { key } = configuration(env);
    const message = Buffer.from("scenik-apple-deletion-local-self-test-v1");
    const signature = sign("sha256", message, { key, dsaEncoding: "ieee-p1363" });
    if (
      !verify(
        "sha256",
        message,
        { key: createPublicKey(key), dsaEncoding: "ieee-p1363" },
        signature,
      )
    )
      throw failure();
    return { localConfiguration: "PASS", appleAssociation: "UNVERIFIED" };
  } catch {
    return { localConfiguration: "FAIL", appleAssociation: "UNVERIFIED" };
  }
}

export function linkedAppleSubject(
  user: {
    id: string;
    is_anonymous?: boolean;
    identities?: Array<{ provider: string; identity_data?: Record<string, unknown> }>;
  },
  owner: string,
): string {
  if (user.id !== owner || user.is_anonymous) throw failure();
  const apple = user.identities?.filter((i) => i.provider === "apple") ?? [];
  const subject = apple[0]?.identity_data?.sub;
  if (apple.length !== 1 || typeof subject !== "string" || !subject || subject.length > 255)
    throw failure();
  return subject;
}

function encryptionKey(env: Env) {
  const { key } = configuration(env);
  return createHash("sha256")
    .update("scenik-apple-deletion-state-v1\0")
    .update(key.export({ type: "pkcs8", format: "der" }))
    .digest();
}
export type State = {
  version: 1;
  owner: string;
  subject: string;
  audience: string;
  nonce: string;
  binding: string;
  issued: number;
  expires: number;
};
export function prepareAppleDeletionChallenge(
  owner: string,
  subject: string,
  env: Env = process.env,
  now = Date.now(),
  platform: "native" | "web" = "web",
) {
  if (!/^[0-9a-f-]{36}$/i.test(owner) || !subject || subject.length > 255) throw failure();
  const config = configuration(env);
  const web = platform === "native" ? config.native : config.web;
  const nonce = randomBytes(32).toString("base64url");
  const cookie = randomBytes(32).toString("base64url");
  const issued = Math.floor(now / 1000);
  const payload: State = {
    version: 1,
    owner,
    subject,
    audience: web,
    nonce,
    binding: createHash("sha256").update(cookie).digest("hex"),
    issued,
    expires: issued + TTL,
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  cipher.setAAD(Buffer.from(APPLE_DELETION_CALLBACK));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  const state = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  return { state, nonce, cookie, clientId: web, redirectURI: APPLE_DELETION_CALLBACK };
}

export function validateAppleDeletionState(
  state: string,
  cookie: string,
  env: Env = process.env,
  now = Date.now(),
): State {
  try {
    if (
      !state ||
      state.length > 4096 ||
      !/^[A-Za-z0-9_-]+$/.test(state) ||
      !/^[A-Za-z0-9_-]{43}$/.test(cookie)
    )
      throw failure();
    const bytes = Buffer.from(state, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(env), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(APPLE_DELETION_CALLBACK));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const data: State = JSON.parse(
      Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString(),
    );
    const seconds = Math.floor(now / 1000);
    if (
      data.version !== 1 ||
      ![configuration(env).web, configuration(env).native].includes(data.audience) ||
      !Number.isInteger(data.issued) ||
      !Number.isInteger(data.expires) ||
      data.issued > seconds ||
      data.expires <= seconds ||
      data.expires - data.issued !== TTL ||
      !/^[0-9a-f-]{36}$/i.test(data.owner) ||
      typeof data.subject !== "string" ||
      !data.subject ||
      !/^[A-Za-z0-9_-]{43}$/.test(data.nonce) ||
      !/^[0-9a-f]{64}$/.test(data.binding)
    )
      throw failure();
    const binding = createHash("sha256").update(cookie).digest();
    if (!timingSafeEqual(binding, Buffer.from(data.binding, "hex"))) throw failure();
    return data;
  } catch {
    throw failure();
  }
}

// Verification is offline: only independently trusted Apple public keys may be
// supplied here. Never trust a token's jku/x5u or keys supplied by the caller.
export function validateAppleDeletionIdentity(
  token: string,
  state: State,
  trustedKeys: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }>,
  now = Date.now(),
): void {
  try {
    if (token.length > 16384) throw failure();
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) throw failure();
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      header.crit ||
      header.jku ||
      header.x5u
    )
      throw failure();
    const keys = trustedKeys.filter(
      (k) =>
        k.kid === header.kid &&
        k.kty === "RSA" &&
        (!k.alg || k.alg === "RS256") &&
        (!k.use || k.use === "sig"),
    );
    if (keys.length !== 1) throw failure();
    const publicKey = createPublicKey({
      key: keys[0] as import("node:crypto").JsonWebKey,
      format: "jwk",
    });
    if (
      !verify(
        "RSA-SHA256",
        Buffer.from(`${parts[0]}.${parts[1]}`),
        publicKey,
        Buffer.from(parts[2], "base64url"),
      )
    )
      throw failure();
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    const seconds = Math.floor(now / 1000);
    if (
      claims.iss !== "https://appleid.apple.com" ||
      claims.aud !== state.audience ||
      claims.sub !== state.subject ||
      claims.nonce !== state.nonce ||
      !Number.isInteger(claims.exp) ||
      claims.exp <= seconds ||
      !Number.isInteger(claims.iat) ||
      claims.iat > seconds + 30 ||
      claims.iat < state.issued - 30 ||
      (claims.nbf !== undefined && (!Number.isInteger(claims.nbf) || claims.nbf > seconds + 30))
    )
      throw failure();
  } catch {
    throw failure();
  }
}

export async function handleAppleDeletionCallback(
  request: Request,
  env: Env = process.env,
  trustedAppleKeys?: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }>,
  forwardToOpener = false,
): Promise<Response> {
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Content-Type": "text/plain; charset=utf-8",
  };
  try {
    if (
      request.method !== "POST" ||
      new URL(request.url).href !== APPLE_DELETION_CALLBACK ||
      request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded"
    )
      throw failure();
    // Bounded stream read: do not trust Content-Length for a public callback.
    const reader = request.body?.getReader();
    if (!reader) throw failure();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 24576) {
        await reader.cancel();
        throw failure();
      }
      chunks.push(value);
    }
    const form = new URLSearchParams(Buffer.concat(chunks).toString());
    if (["state", "id_token", "code"].some((k) => form.getAll(k).length !== 1) || form.has("error"))
      throw failure();
    const cookies = (request.headers.get("cookie") ?? "")
      .split(";")
      .map((c) => c.trim())
      .filter((c) => c.startsWith(`${APPLE_DELETION_COOKIE}=`));
    if (cookies.length !== 1) throw failure();
    const state = validateAppleDeletionState(
      form.get("state")!,
      cookies[0].slice(APPLE_DELETION_COOKIE.length + 1),
      env,
    );
    if (trustedAppleKeys)
      validateAppleDeletionIdentity(form.get("id_token")!, state, trustedAppleKeys);
    if (forwardToOpener) {
      requireAppleDeletionEnabled(state.owner, env);
      if (state.audience !== configuration(env).web || !form.get("code") || !form.get("id_token"))
        throw failure();
      const nonce = randomBytes(24).toString("base64");
      const message = JSON.stringify({
        type: "scenik-apple-deletion",
        state: form.get("state"),
        code: form.get("code"),
        idToken: form.get("id_token"),
      }).replace(/</g, "\\u003c");
      // Browser relay only; the authenticated finalizer verifies Apple identity.
      // No exchange, revocation, deletion or success claim in this public route.
      const html = `<!doctype html><meta charset="utf-8"><title>Return to Scenik</title><p>Return to the Scenik window to finish verification. Your account has not been deleted.</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage(${message},"https://www.goscenik.com");window.close();}</script>`;
      return new Response(html, {
        headers: {
          ...headers,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
        },
      });
    }
    // Prepared endpoint only. No trusted Apple key retrieval or nonce/identity
    // acceptance is wired yet, and no code/token is persisted or returned.
    return new Response(
      "Apple deletion verification is not enabled. Your account has not been deleted.",
      {
        status: 503,
        headers: {
          ...headers,
          "Set-Cookie": `${APPLE_DELETION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=0`,
        },
      },
    );
  } catch {
    return new Response("Apple deletion verification failed. Your account has not been deleted.", {
      status: 400,
      headers,
    });
  }
}
