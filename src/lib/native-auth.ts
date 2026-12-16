// Native (in-app) social sign-in for Capacitor iOS/Android.
// Uses @capgo/capacitor-social-login to keep users inside the app —
// Apple shows the native sheet, Google uses the native flow. Web OAuth is
// handled separately by Supabase in the auth route.
import { isNativePlatform, isIOS } from "./native";
import { supabase } from "@/integrations/supabase/client";
import type { NativeAuthResult } from "@/lib/native-auth-transition";

const initializedProviders = new Set<"google" | "apple">();

const RAW_IOS_CLIENT_ID = import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID as string | undefined;
const RAW_WEB_CLIENT_ID = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined;

const GOOGLE_CLIENT_ID_PATTERN = /\d+-[a-z0-9]+\.apps\.googleusercontent\.com/gi;

function selectGoogleClientId(raw: string | undefined, exclude?: string): string | undefined {
  const candidates = raw?.match(GOOGLE_CLIENT_ID_PATTERN) ?? [];
  return candidates.find((candidate) => candidate !== exclude) ?? candidates[0];
}

const IOS_CLIENT_ID = selectGoogleClientId(RAW_IOS_CLIENT_ID);
const WEB_CLIENT_ID = selectGoogleClientId(RAW_WEB_CLIENT_ID, IOS_CLIENT_ID);

async function ensureInit(provider: "google" | "apple") {
  if (initializedProviders.has(provider)) return;

  const { SocialLogin } = await import("@capgo/capacitor-social-login");
  if (provider === "apple") {
    // Apple has no dependency on Google client configuration.
    await SocialLogin.initialize({ apple: {} });
  } else {
    if (!IOS_CLIENT_ID || !WEB_CLIENT_ID) {
      throw new Error("Native Google sign-in client configuration is missing or invalid");
    }
    await SocialLogin.initialize({
      google: {
        iOSClientId: IOS_CLIENT_ID,
        iOSServerClientId: WEB_CLIENT_ID,
        webClientId: WEB_CLIENT_ID,
      },
    });
  }
  initializedProviders.add(provider);
}

export function canUseNativeAuth(provider: "google" | "apple"): boolean {
  if (!isNativePlatform()) return false;
  // Apple native sheet only on iOS. Google native on both.
  if (provider === "apple") return isIOS();
  return true;
}

// Cryptographically secure random raw nonce (URL-safe base64).
function generateRawNonce(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? b64 : b64 + "=".repeat(4 - (b64.length % 4));
    const json = atob(pad);
    // Handle UTF-8
    const decoded = decodeURIComponent(
      Array.from(json)
        .map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))
        .join(""),
    );
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

async function doGoogleLoginOnce(reqId: string): Promise<{
  idToken: string;
  payload: Record<string, unknown> | null;
  rawNonce: string;
  hashedNonce: string;
}> {
  const { SocialLogin } = await import("@capgo/capacitor-social-login");
  const rawNonce = generateRawNonce();
  const hashedNonce = await sha256Hex(rawNonce);

  const res = await withTimeout(
    SocialLogin.login({
      provider: "google",
      options: {
        nonce: hashedNonce,
        scopes: ["email", "profile"],
      } as unknown as { scopes: string[] },
    }),
    60_000,
    "Google sign-in",
  );
  const idToken = (res.result as { idToken?: string })?.idToken;
  if (!idToken) throw new Error("Google sign-in didn't return an identity token");

  const payload = decodeJwtPayload(idToken);
  return { idToken, payload, rawNonce, hashedNonce };
}

// Timeouts are ONLY applied to native UI bridge calls (which can genuinely
// hang on a dismissed sheet). Session-creating calls are never raced against a
// timer: a timer that fires while the request is still in flight produces two
// terminal states (a "timed out" failure plus a later real session).
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

// Unique id per sign-in attempt so every log line is attributable.
function newRequestId(): string {
  return Math.random().toString(36).slice(2, 8);
}

type NativeGoogleBridge = (input: { data: { idToken: string } }) => Promise<{
  tokenHash: string;
  verificationSucceeded: boolean;
  magicLinkReturned: boolean;
}>;

// Conversion obtains a provider credential only. Never call nativeSignIn or its
// Google admin/magic-link fallback: those may select a different canonical owner.
export async function nativeIdentityForGuest(provider: "apple" | "google") {
  if (!canUseNativeAuth(provider) || typeof crypto?.subtle?.digest !== "function") {
    throw new Error("GUEST_PROVIDER_UNAVAILABLE");
  }
  await withTimeout(ensureInit(provider), 15_000, "Native linking setup");
  if (provider === "google") {
    const result = await doGoogleLoginOnce(newRequestId());
    if (result.payload?.nonce !== result.hashedNonce)
      throw new Error("GUEST_PROVIDER_NONCE_FAILED");
    return { token: result.idToken, nonce: result.rawNonce };
  }
  const rawNonce = generateRawNonce();
  const hashedNonce = await sha256Hex(rawNonce);
  const { SocialLogin } = await import("@capgo/capacitor-social-login");
  const result = await withTimeout(
    SocialLogin.login({
      provider: "apple",
      options: { scopes: ["email", "name"], nonce: hashedNonce },
    }),
    60_000,
    "Apple identity linking",
  );
  const token = (result.result as { idToken?: string })?.idToken;
  if (!token || decodeJwtPayload(token)?.nonce !== hashedNonce)
    throw new Error("GUEST_PROVIDER_NONCE_FAILED");
  return { token, nonce: rawNonce };
}

export async function nativeSignIn(
  provider: "google" | "apple",
  googleBridge?: NativeGoogleBridge,
): Promise<NativeAuthResult> {
  const reqId = newRequestId();

  try {
    await withTimeout(ensureInit(provider), 15_000, "Native sign-in setup");
  } catch (error) {
    console.error("[Auth] native provider initialization failed", {
      provider,
      stage: "initialization",
    });
    throw error;
  }
  const { SocialLogin } = await import("@capgo/capacitor-social-login");

  // Single terminal state guard: once the attempt has resolved (success or
  // failure) nothing else from the same attempt may change the outcome.
  let settled = false;
  const settle = (outcome: "success" | "failure", detail?: string) => {
    if (settled) {
      return false;
    }
    settled = true;

    return true;
  };

  if (provider === "apple") {
    if (typeof globalThis.crypto?.subtle?.digest !== "function") {
      console.error("[Auth] Apple nonce preparation failed", {
        stage: "nonce",
        reason: "secure_crypto_unavailable",
      });
      // Never weaken nonce generation or send an unhashed nonce to the provider.
      throw new Error("Secure Apple sign-in is unavailable in this environment");
    }
    const rawNonce = generateRawNonce();
    const hashedNonce = await sha256Hex(rawNonce);

    const res = await withTimeout(
      SocialLogin.login({
        provider: "apple",
        options: { scopes: ["email", "name"], nonce: hashedNonce },
      }),
      60_000,
      "Apple sign-in",
    );

    const idToken = (res.result as { idToken?: string })?.idToken;

    if (!idToken) {
      settle("failure", "no identity token");
      throw new Error("Apple sign-in didn't return an identity token");
    }

    const payload = decodeJwtPayload(idToken);
    const tokenNonce = payload?.["nonce"] as string | undefined;
    const aud = payload?.["aud"];

    const credentials: { provider: "apple"; token: string; nonce?: string } = {
      provider: "apple",
      token: idToken,
    };
    if (tokenNonce !== undefined && tokenNonce === hashedNonce) {
      credentials.nonce = rawNonce;
    }

    // No timeout: this call creates the session. Racing it against a timer
    // produced a "timed out" failure followed by a later real session.
    const { data, error } = await supabase.auth.signInWithIdToken(credentials);

    if (error) {
      settle("failure", "AUTH_PROVIDER_FAILED");
      if (/audience/i.test(error.message)) {
        throw new Error(
          `Apple sign-in isn't authorised for this app yet. Add the native bundle identifier (${typeof aud === "string" ? aud : "com.GoScenik"}) to the accepted Apple client IDs in the app's auth settings.`,
        );
      }
      throw error;
    }

    if (!data?.session) {
      settle("failure", "no session returned");
      throw new Error("Apple sign-in completed but no session was returned");
    }

    settle("success", "apple session created");
    return { requestId: reqId, session: data.session };
  }

  // Google flow with nonce, retry once on stale/cached token mismatch.
  let attempt = await doGoogleLoginOnce(reqId);
  let tokenNonce = attempt.payload?.["nonce"] as string | undefined;
  const nonceMismatch = tokenNonce !== undefined && tokenNonce !== attempt.hashedNonce;
  const nonceMissingButExpected = tokenNonce === undefined; // we always request one

  if (nonceMismatch || nonceMissingButExpected) {
    try {
      await SocialLogin.logout({ provider: "google" });
    } catch {
      /* Continue the existing single retry without logging provider data. */
    }
    attempt = await doGoogleLoginOnce(reqId);
    tokenNonce = attempt.payload?.["nonce"] as string | undefined;
  }

  const aud = attempt.payload?.["aud"];

  const credentials: {
    provider: "google";
    token: string;
    nonce?: string;
  } = {
    provider: "google",
    token: attempt.idToken,
  };

  if (tokenNonce !== undefined && tokenNonce === attempt.hashedNonce) {
    credentials.nonce = attempt.rawNonce;
  }

  // No timeout: session-creating call.
  const { data: primaryData, error } = await supabase.auth.signInWithIdToken(credentials);

  if (error) {
    const errorCode = typeof error.code === "string" ? error.code.toLowerCase() : "";
    const audienceMessage = /audience|unacceptable audience in id_token|invalid.*client/i.test(
      error.message,
    );
    const audienceCode = /identity|id_token|oauth|provider|bad_jwt/.test(errorCode);
    const acceptedIOSAudience = typeof aud === "string" && aud === IOS_CLIENT_ID;

    if (acceptedIOSAudience || audienceMessage || (error.status === 400 && audienceCode)) {
      if (!googleBridge) {
        settle("failure", "bridge unavailable");
        throw new Error("Native Google bridge is unavailable");
      }
      let bridgeReached = false;
      try {
        // Bridge call is a plain HTTP RPC that creates no session, so a
        // timeout here is safe and cannot produce a second terminal state.
        const bridge = await withTimeout(
          googleBridge({ data: { idToken: attempt.idToken } }),
          30_000,
          "Native Google bridge",
        );
        bridgeReached = true;

        // No timeout: this is the call that actually creates the session. The
        // previous 30s race is exactly what produced "timed out" followed by a
        // successful session moments later (magic-link verification on a cold
        // native connection regularly exceeds 30s).
        const { data: otpData, error: otpError } = await supabase.auth.verifyOtp({
          type: "magiclink",
          token_hash: bridge.tokenHash,
        });

        if (otpError) throw new Error("Native Google verification failed");
        if (!otpData.session) throw new Error("verifyOtp completed without returning a session");
        settle("success", "google session created via bridge");
        return { requestId: reqId, session: otpData.session };
      } catch {
        // Last check before declaring failure: if a session exists anyway,
        // this attempt succeeded and must not report an error.
        const { data: check } = await supabase.auth.getSession();
        if (check.session) {
          settle("success", "session present despite fallback error");
          return { requestId: reqId, session: check.session };
        }
        settle("failure", "AUTH_PROVIDER_FAILED");
        throw new Error("Native Google fallback failed");
      }
    }
    settle("failure", "AUTH_PROVIDER_FAILED");
    throw error;
  }

  if (!primaryData.session) {
    settle("failure", "no session returned");
    throw new Error("Google sign-in completed without returning a session");
  }
  settle("success", "google session created");
  return { requestId: reqId, session: primaryData.session };
}

// Deletion reauthentication obtains one-shot credentials only. It deliberately
// does not sign in to Supabase, link an identity, or persist provider tokens.
async function obtainNativeAppleDeletionProof(nonce: string) {
  if (!canUseNativeAuth("apple") || !/^[A-Za-z0-9_-]{43}$/.test(nonce))
    throw new Error("Apple verification is unavailable on this device.");
  await withTimeout(ensureInit("apple"), 15_000, "Apple verification setup");
  const { SocialLogin } = await import("@capgo/capacitor-social-login");
  const result = await withTimeout(
    SocialLogin.login({ provider: "apple", options: { scopes: ["email", "name"], nonce } }),
    60_000,
    "Apple verification",
  );
  const response = result.result as {
    idToken?: string;
    authorizationCode?: string;
    accessToken?: { token?: string };
  };
  // Installed plugin's legacy mode names the authorization code accessToken.
  // Never treat this field as a revocable access token.
  const code = response.authorizationCode ?? response.accessToken?.token;
  if (!code || !response.idToken)
    throw new Error("Apple verification did not return credentials. Please retry.");
  return { code, idToken: response.idToken };
}

export async function nativeAppleDeletionProof(nonce: string) {
  try {
    return await obtainNativeAppleDeletionProof(nonce);
  } catch {
    throw new Error(
      "Apple verification was cancelled or could not be completed. Your account has not been deleted.",
    );
  }
}
