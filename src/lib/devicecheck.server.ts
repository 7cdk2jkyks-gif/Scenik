import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  sign,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { IntroRpc } from "./introductory-journey.server";
import { introRpc } from "./introductory-journey.server";

export type DeviceClassification =
  "unused" | "unknown" | "token_unavailable" | "configuration_unavailable";
export type DeviceDecision = {
  verdict: "redeemed" | "eligible" | "unsupported";
  classification: DeviceClassification;
  envelope: string | null;
};
export interface IntroductoryDeviceCheck {
  check(): Promise<DeviceDecision>;
  reconcile(): Promise<void>;
}
export type AppleResult =
  "redeemed" | "unused" | "unavailable" | "invalid_token" | "configuration_unavailable";
type Environment = Record<string, string | undefined>;

function encryptionKey(env: Environment, purpose: "token" | "evidence" = "token"): Buffer {
  const encoded = env.DEVICECHECK_TOKEN_ENCRYPTION_KEY ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) throw new Error("configuration_unavailable");
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("configuration_unavailable");
  return createHmac("sha256", key).update(`scenik-devicecheck-v1:${purpose}`).digest();
}
export function sealDeviceToken(token: string, env: Environment = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  cipher.setAAD(Buffer.from("scenik-devicecheck-v1"));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    ciphertext.toString("base64"),
  ].join(".");
}
export function openDeviceToken(envelope: string, env: Environment = process.env): string {
  const [version, iv, tag, ciphertext, extra] = envelope.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext || extra) throw new Error("envelope_invalid");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(env), Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from("scenik-devicecheck-v1"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** Never log request/response bodies, JWTs, tokens or raw Apple errors. No network retries. */
export async function appleDeviceCheck(
  operation: "query_two_bits" | "update_two_bits",
  token: string,
  deps: { env?: Environment; fetch?: typeof fetch; now?: () => number } = {},
): Promise<AppleResult> {
  const env = deps.env ?? process.env;
  const now = (deps.now ?? Date.now)();
  let jwt: string;
  try {
    if (!env.DEVICECHECK_TEAM_ID || !env.DEVICECHECK_KEY_ID || !env.DEVICECHECK_PRIVATE_KEY)
      return "configuration_unavailable";
    const header = Buffer.from(
      JSON.stringify({ alg: "ES256", kid: env.DEVICECHECK_KEY_ID }),
    ).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ iss: env.DEVICECHECK_TEAM_ID, iat: Math.floor(now / 1000) }),
    ).toString("base64url");
    const body = `${header}.${payload}`;
    jwt = `${body}.${sign("sha256", Buffer.from(body), { key: env.DEVICECHECK_PRIVATE_KEY, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  } catch {
    return "configuration_unavailable";
  }
  try {
    // Production only. Development must supply an injected transport in tests.
    const response = await (deps.fetch ?? fetch)(
      `https://api.devicecheck.apple.com/v1/${operation}`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          device_token: token,
          transaction_id: randomUUID(),
          timestamp: now,
          ...(operation === "update_two_bits" ? { bit0: true } : {}),
        }),
      },
    );
    const text = await response.text();
    if (response.status === 400 && text.trim() === "Bad Device Token") return "invalid_token";
    if (!response.ok) return "unavailable";
    if (operation === "update_two_bits")
      return response.status === 200 ? "redeemed" : "unavailable";
    if (response.status === 200 && text.trim() === "Bit State Not Found") return "unused";
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== "object" || !("bit0" in data) || typeof data.bit0 !== "boolean")
      return "unavailable";
    return data.bit0 ? "redeemed" : "unused";
  } catch {
    return "unavailable";
  }
}

/** Only original encrypted evidence is retried. Never attach an unrelated fresh
 * token to a previous job. Writes only set bit0=true and leave bit1 untouched. */
export async function reconcileDeviceWrites(
  client: IntroRpc,
  deps: { env?: Environment; apple?: typeof appleDeviceCheck } = {},
): Promise<void> {
  const lease = randomUUID();
  const jobs = await introRpc<Array<{ id: string; token_envelope: string }>>(
    client,
    "claim_introductory_device_writes",
    { p_limit: 2, p_lease: lease },
  );
  for (const job of jobs ?? []) {
    let code: string | null;
    try {
      const token = openDeviceToken(job.token_envelope, deps.env);
      const result = await (deps.apple ?? appleDeviceCheck)("update_two_bits", token, {
        env: deps.env,
      });
      code =
        result === "redeemed"
          ? null
          : result === "invalid_token"
            ? "invalid_token"
            : result === "configuration_unavailable"
              ? result
              : "unavailable";
    } catch (error) {
      code =
        error instanceof Error && error.message === "configuration_unavailable"
          ? "configuration_unavailable"
          : "envelope_invalid";
    }
    await introRpc(client, "finish_introductory_device_write", {
      p_id: job.id,
      p_lease: lease,
      p_code: code,
    });
  }
}

type SignedEvidence = {
  purpose: "ios-receipt" | "generation";
  user: string;
  expires: number;
  request?: string;
  decision?: DeviceDecision;
  redeemed?: boolean;
};
function signEvidence(value: SignedEvidence, env: Environment): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  const signature = createHmac("sha256", encryptionKey(env, "evidence"))
    .update(`scenik-device-evidence-v1.${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}
function readEvidence(
  value: string | undefined,
  env: Environment,
  now: number,
): SignedEvidence | null {
  try {
    if (!value || value.length > 32768) return null;
    const [payload, signature, extra] = value.split(".");
    if (!payload || !signature || extra) return null;
    const expected = createHmac("sha256", encryptionKey(env, "evidence"))
      .update(`scenik-device-evidence-v1.${payload}`)
      .digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString()) as SignedEvidence;
    return Number.isFinite(parsed.expires) && parsed.expires > now ? parsed : null;
  } catch {
    return null;
  }
}
export async function prepareDeviceEvidence(
  input: {
    userId: string;
    requestId: string;
    token?: string;
    receipt?: string;
  },
  deps: { env?: Environment; now?: () => number; apple?: typeof appleDeviceCheck } = {},
) {
  const env = deps.env ?? process.env,
    now = (deps.now ?? Date.now)();
  const prior = readEvidence(input.receipt, env, now);
  const verifiedBefore = prior?.purpose === "ios-receipt" && prior.user === input.userId;
  const result = input.token
    ? await (deps.apple ?? appleDeviceCheck)("query_two_bits", input.token, { env })
    : "unavailable";
  if (result === "invalid_token") throw new Error("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  const verifiedNow = result === "unused" || result === "redeemed";
  if (!verifiedNow && !verifiedBefore) throw new Error("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  let envelope: string | null = null;
  try {
    if (input.token) envelope = sealDeviceToken(input.token, env);
  } catch {
    throw new Error("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  }
  const classification: DeviceClassification =
    result === "unused"
      ? "unused"
      : !input.token
        ? "token_unavailable"
        : result === "configuration_unavailable"
          ? result
          : "unknown";
  const decision: DeviceDecision = {
    verdict:
      result === "redeemed" || (!verifiedNow && prior?.redeemed === true) ? "redeemed" : "eligible",
    classification,
    envelope,
  };
  try {
    return {
      proof: signEvidence(
        {
          purpose: "generation",
          user: input.userId,
          request: input.requestId,
          expires: now + 60000,
          decision,
        },
        env,
      ),
      // Unknown outcomes never extend the lifetime of previous verified evidence.
      receipt: verifiedNow
        ? signEvidence(
            {
              purpose: "ios-receipt",
              user: input.userId,
              expires: now + 30 * 86400000,
              redeemed: result === "redeemed",
            },
            env,
          )
        : input.receipt!,
    };
  } catch {
    throw new Error("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  }
}
export function createIntroductoryDeviceCheck(
  client: IntroRpc,
  userId: string,
  requestId: string,
  proof?: string,
  deps: { env?: Environment; now?: () => number } = {},
): IntroductoryDeviceCheck {
  return {
    async check() {
      if (proof === "verification-unavailable")
        throw new Error("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
      const evidence = readEvidence(proof, deps.env ?? process.env, (deps.now ?? Date.now)());
      if (
        evidence?.purpose !== "generation" ||
        evidence.user !== userId ||
        evidence.request !== requestId ||
        !evidence.decision
      )
        return { verdict: "unsupported", classification: "token_unavailable", envelope: null };
      return evidence.decision;
    },
    reconcile: () => reconcileDeviceWrites(client, { env: deps.env }),
  };
}
