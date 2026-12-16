import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  appleDeviceCheck,
  sealDeviceToken,
  openDeviceToken,
  reconcileDeviceWrites,
} from "./devicecheck.server";
import type { IntroRpc } from "./introductory-journey.server";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const env = {
  DEVICECHECK_TEAM_ID: "test-team",
  DEVICECHECK_KEY_ID: "test-key",
  DEVICECHECK_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  DEVICECHECK_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};
const token = "test-only-ephemeral-device-token";
function transport(status: number, body: string) {
  return (async () => new Response(body, { status })) as unknown as typeof fetch;
}
describe("DeviceCheck server transport", () => {
  test("signs ES256; fixed Production endpoint; only sets redeemed bit, never clears bits", async () => {
    let calls = 0;
    const result = await appleDeviceCheck("update_two_bits", token, {
      env,
      now: () => 1234567000,
      fetch: (async (url, options) => {
        calls++;
        expect(url).toBe("https://api.devicecheck.apple.com/v1/update_two_bits");
        expect(options?.redirect).toBe("error");
        const headers = options?.headers as Record<string, string>;
        const jwt = headers.Authorization.slice(7);
        const [h, p, s] = jwt.split(".");
        expect(
          verify(
            "sha256",
            Buffer.from(`${h}.${p}`),
            { key: publicKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(s, "base64url"),
          ),
        ).toBe(true);
        expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({
          iss: "test-team",
          iat: 1234567,
        });
        const payload = JSON.parse(options?.body as string);
        expect(payload.device_token).toBe(token);
        expect(payload.bit0).toBe(true);
        expect(payload.bit1).toBeUndefined();
        return new Response("", { status: 200 });
      }) as typeof fetch,
    });
    expect(result).toBe("redeemed");
    expect(calls).toBe(1);
  });
  for (const [status, body, expected] of [
    [200, '{"bit0":true,"bit1":false}', "redeemed"],
    [200, '{"bit0":false,"bit1":true}', "unused"],
    [200, "Bit State Not Found", "unused"],
    [400, "Bad Device Token", "invalid_token"],
    [400, "Bad Authorization Token", "unavailable"],
    [401, "Authorization Token Expired", "unavailable"],
    [429, "Too Many Requests", "unavailable"],
    [503, "secret-bearing-provider-body", "unavailable"],
    [200, '{"bit0":"false"}', "unavailable"],
    [404, "Bit State Not Found", "unavailable"],
  ] as const)
    test(`query ${status} ${expected} (${body.slice(0, 12)})`, async () => {
      expect(
        await appleDeviceCheck("query_two_bits", token, { env, fetch: transport(status, body) }),
      ).toBe(expected);
    });
  test("unknown network outcome is sanitized and never automatically retries", async () => {
    let calls = 0;
    expect(
      await appleDeviceCheck("query_two_bits", token, {
        env,
        fetch: (async () => {
          calls++;
          throw Error(token);
        }) as unknown as typeof fetch,
      }),
    ).toBe("unavailable");
    expect(calls).toBe(1);
  });
  test("missing configuration never calls Apple", async () => {
    expect(
      await appleDeviceCheck("query_two_bits", token, {
        env: {},
        fetch: (async () => {
          throw Error("must not call");
        }) as unknown as typeof fetch,
      }),
    ).toBe("configuration_unavailable");
  });
});
describe("encrypted reconciliation evidence", () => {
  test("authenticated encryption; unique IV; tamper and incorrect key rejected", () => {
    const envelope = sealDeviceToken(token, env);
    expect(envelope).not.toContain(token);
    expect(openDeviceToken(envelope, env)).toBe(token);
    expect(sealDeviceToken(token, env)).not.toBe(envelope);
    expect(() =>
      openDeviceToken(envelope, {
        ...env,
        DEVICECHECK_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString("base64"),
      }),
    ).toThrow();
    const parts = envelope.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => openDeviceToken(parts.join("."), env)).toThrow();
  });
  for (const result of ["redeemed", "unavailable", "invalid_token"] as const)
    test(`reconciliation ${result} only uses original evidence and allowlisted status`, async () => {
      const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
      const client: IntroRpc = {
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push({ name, args });
          return {
            data:
              name === "claim_introductory_device_writes"
                ? [{ id: "job", token_envelope: sealDeviceToken(token, env) }]
                : null,
            error: null,
          };
        },
      };
      await reconcileDeviceWrites(client, {
        env,
        apple: async (operation, value) => {
          expect(operation).toBe("update_two_bits");
          expect(value).toBe(token);
          return result;
        },
      });
      expect(calls[0].args.p_limit).toBe(2);
      expect(calls[1].args.p_lease).toBe(calls[0].args.p_lease);
      expect(calls[1].args.p_code).toBe(result === "redeemed" ? null : result);
      expect(JSON.stringify(calls)).not.toContain(token);
    });
  test("lost acknowledgement leaves retryable job; never compensates by clearing a bit", async () => {
    let writes = 0;
    const client: IntroRpc = {
      rpc: async (name: string) => {
        if (name === "finish_introductory_device_write")
          return { data: null, error: { message: token } };
        return { data: [{ id: "job", token_envelope: sealDeviceToken(token, env) }], error: null };
      },
    };
    const apple = async () => {
      writes++;
      return "redeemed" as const;
    };
    await expect(reconcileDeviceWrites(client, { env, apple })).rejects.toThrow(
      "JOURNEY_ACCESS_UNAVAILABLE",
    );
    await expect(reconcileDeviceWrites(client, { env, apple })).rejects.toThrow(
      "JOURNEY_ACCESS_UNAVAILABLE",
    );
    expect(writes).toBe(2);
  });
});

import { prepareDeviceEvidence, createIntroductoryDeviceCheck } from "./devicecheck.server";
const noRpc: IntroRpc = { rpc: async () => ({ data: null, error: null }) };
const check = (proof: string | undefined, user = "owner", request = "request", now = 1000) =>
  createIntroductoryDeviceCheck(noRpc, user, request, proof, { env, now: () => now }).check();
describe("prior verified iOS evidence and V1 fallback", () => {
  test("unused Apple device receives account/request-bound evidence and opaque encrypted retry token", async () => {
    const evidence = await prepareDeviceEvidence(
      { userId: "owner", requestId: "request", token },
      { env, now: () => 1000, apple: async () => "unused" },
    );
    const result = await check(evidence.proof);
    expect(result.verdict).toBe("eligible");
    expect(result.classification).toBe("unused");
    expect(openDeviceToken(result.envelope!, env)).toBe(token);
    expect((await check(evidence.proof, "other-account")).verdict).toBe("unsupported");
    expect((await check(evidence.proof, "owner", "different-request")).verdict).toBe("unsupported");
    expect((await check(evidence.proof, "owner", "request", 62000)).verdict).toBe("unsupported");
    expect((await check(evidence.proof + "tampered")).verdict).toBe("unsupported");
    expect((await check(evidence.receipt)).verdict).toBe("unsupported");
  });
  test("web/no proof or fabricated platform evidence never authorizes free redemption", async () => {
    expect((await check(undefined)).verdict).toBe("unsupported");
    expect(
      (await check(JSON.stringify({ platform: "ios", supported: true, verdict: "eligible" })))
        .verdict,
    ).toBe("unsupported");
  });
  for (const result of ["unavailable", "configuration_unavailable", "invalid_token"] as const)
    test(`${result} without prior evidence cannot bypass iOS policy`, async () => {
      await expect(
        prepareDeviceEvidence(
          { userId: "owner", requestId: "request", token },
          { env, apple: async () => result },
        ),
      ).rejects.toThrow("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
    });
  test("outage falls back only with prior verified account evidence; lifetime is not extended", async () => {
    const first = await prepareDeviceEvidence(
      { userId: "owner", requestId: "old", token },
      { env, now: () => 1000, apple: async () => "unused" },
    );
    const next = await prepareDeviceEvidence(
      { userId: "owner", requestId: "request", token, receipt: first.receipt },
      { env, now: () => 2000, apple: async () => "unavailable" },
    );
    expect(next.receipt).toBe(first.receipt);
    expect((await check(next.proof, "owner", "request", 2000)).classification).toBe("unknown");
    await expect(
      prepareDeviceEvidence(
        { userId: "different", requestId: "request", token, receipt: first.receipt },
        { env, now: () => 2000, apple: async () => "unavailable" },
      ),
    ).rejects.toThrow("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
    await expect(
      prepareDeviceEvidence(
        { userId: "owner", requestId: "request", token, receipt: first.receipt },
        { env, now: () => 31 * 86400000, apple: async () => "unavailable" },
      ),
    ).rejects.toThrow("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  });
  test("missing token can fall back with verified evidence, records unresolved without inventing a device", async () => {
    const first = await prepareDeviceEvidence(
      { userId: "owner", requestId: "old", token },
      { env, now: () => 1000, apple: async () => "unused" },
    );
    const next = await prepareDeviceEvidence(
      { userId: "owner", requestId: "request", receipt: first.receipt },
      { env, now: () => 1000 },
    );
    expect(await check(next.proof)).toEqual({
      verdict: "eligible",
      classification: "token_unavailable",
      envelope: null,
    });
  });
  test("a known redeemed device stays denied during an outage", async () => {
    const first = await prepareDeviceEvidence(
      { userId: "owner", requestId: "request", token },
      { env, now: () => 1000, apple: async () => "redeemed" },
    );
    expect((await check(first.proof)).verdict).toBe("redeemed");
    const next = await prepareDeviceEvidence(
      { userId: "owner", requestId: "request", receipt: first.receipt },
      { env, now: () => 1000 },
    );
    expect((await check(next.proof)).verdict).toBe("redeemed");
  });
  test("an explicitly invalid token is rejected even with a valid prior receipt", async () => {
    const first = await prepareDeviceEvidence(
      { userId: "owner", requestId: "old", token },
      { env, now: () => 1000, apple: async () => "unused" },
    );
    await expect(
      prepareDeviceEvidence(
        { userId: "owner", requestId: "request", token, receipt: first.receipt },
        { env, now: () => 1000, apple: async () => "invalid_token" },
      ),
    ).rejects.toThrow("INTRODUCTORY_IOS_VERIFICATION_REQUIRED");
  });
  test("accepted V1 risk: two different accounts can both observe unused before either write", async () => {
    const proofs = await Promise.all(
      ["first", "second"].map((userId) =>
        prepareDeviceEvidence(
          { userId, requestId: "request", token },
          { env, now: () => 1000, apple: async () => "unused" },
        ),
      ),
    );
    expect((await check(proofs[0].proof, "first")).verdict).toBe("eligible");
    expect((await check(proofs[1].proof, "second")).verdict).toBe("eligible");
  });
});
