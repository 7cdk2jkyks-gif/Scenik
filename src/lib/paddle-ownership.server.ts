import type { PaddleEnv } from "./paddle.server";
import { getWebhookSecret } from "./paddle.server";
import { canonicalVerifiedUserId } from "./verified-user-id.server";

const PURPOSE = "scenik:paddle-ownership:v1";

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=");
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function message(userId: string, environment: PaddleEnv): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${PURPOSE}:${environment}:${userId}`);
}

export async function createPaddleOwnershipBinding(input: {
  verifiedUserId: string;
  environment: PaddleEnv;
  secret?: string;
}): Promise<{ userId: string; ownershipProof: string }> {
  const userId = canonicalVerifiedUserId(input.verifiedUserId);
  if (!userId) throw new Error("PADDLE_OWNERSHIP_UNAVAILABLE");
  const signature = await crypto.subtle.sign(
    "HMAC",
    await key(input.secret ?? getWebhookSecret(input.environment)),
    message(userId, input.environment),
  );
  return { userId, ownershipProof: `v1.${base64Url(new Uint8Array(signature))}` };
}

export async function verifiedPaddleOwnership(input: {
  userId: unknown;
  ownershipProof: unknown;
  environment: PaddleEnv;
  secret?: string;
}): Promise<string | null> {
  const userId = canonicalVerifiedUserId(input.userId);
  if (!userId || typeof input.ownershipProof !== "string") return null;
  const match = /^v1\.(.+)$/.exec(input.ownershipProof);
  const signature = match ? decodeBase64Url(match[1]) : null;
  if (!signature) return null;
  try {
    return (await crypto.subtle.verify(
      "HMAC",
      await key(input.secret ?? getWebhookSecret(input.environment)),
      signature,
      message(userId, input.environment),
    ))
      ? userId
      : null;
  } catch {
    return null;
  }
}
