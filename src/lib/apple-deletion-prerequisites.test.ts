import { test } from "bun:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  checkAppleDeletionCredentials,
  linkedAppleSubject,
  prepareAppleDeletionChallenge,
  validateAppleDeletionState,
  validateAppleDeletionIdentity,
  handleAppleDeletionCallback,
  APPLE_DELETION_CALLBACK,
  APPLE_DELETION_COOKIE,
} from "./apple-deletion-prerequisites.server";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const env = {
  APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  APPLE_TEAM_ID: "ABCDEFGHIJ",
  APPLE_KEY_ID: "0123456789",
  APPLE_NATIVE_CLIENT_ID: "com.GoScenik",
  APPLE_WEB_CLIENT_ID: "com.example.test.web",
};
const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const now = Date.now();
const challenge = prepareAppleDeletionChallenge(owner, "apple-subject", env, now);
const state = validateAppleDeletionState(challenge.state, challenge.cookie, env, now);
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...rsa.publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256", use: "sig" };
const claims = {
  iss: "https://appleid.apple.com",
  sub: "apple-subject",
  aud: env.APPLE_WEB_CLIENT_ID,
  nonce: challenge.nonce,
  iat: Math.floor(now / 1000),
  exp: Math.floor(now / 1000) + 120,
};
function jwt(overrides = {}, header = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test", ...header })).toString(
    "base64url",
  );
  const p = Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString("base64url");
  return `${h}.${p}.${sign("RSA-SHA256", Buffer.from(`${h}.${p}`), rsa.privateKey).toString("base64url")}`;
}
test("local credential report is sanitized and does not assert Apple association", () => {
  assert.deepEqual(checkAppleDeletionCredentials(env), {
    localConfiguration: "PASS",
    appleAssociation: "UNVERIFIED",
  });
  for (const key of Object.keys(env))
    assert.equal(checkAppleDeletionCredentials({ ...env, [key]: "" }).localConfiguration, "FAIL");
  assert.equal(
    checkAppleDeletionCredentials({ ...env, APPLE_NATIVE_CLIENT_ID: "wrong" }).localConfiguration,
    "FAIL",
  );
  assert.equal(
    checkAppleDeletionCredentials({
      ...env,
      APPLE_PRIVATE_KEY: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    }).localConfiguration,
    "FAIL",
  );
});
test("linked Apple identity is selected independently of current sign-in method", () => {
  const identities = [
    { provider: "email", identity_data: {} },
    { provider: "apple", identity_data: { sub: "apple-subject" } },
  ];
  assert.equal(linkedAppleSubject({ id: owner, identities }, owner), "apple-subject");
  for (const user of [
    { id: other, identities },
    { id: owner, identities: [] },
    { id: owner, is_anonymous: true, identities },
    { id: owner, identities: [identities[1], identities[1]] },
  ])
    assert.throws(() => linkedAppleSubject(user, owner));
});
test("state hides identity and binds owner, browser, audience and expiry", () => {
  assert.equal(state.owner, owner);
  assert.equal(challenge.state.includes("apple-subject"), false);
  assert.throws(() => validateAppleDeletionState(challenge.state, "x".repeat(43), env, now));
  assert.throws(() =>
    validateAppleDeletionState(challenge.state, challenge.cookie, env, now + 300000),
  );
  assert.throws(() =>
    validateAppleDeletionState(
      challenge.state,
      challenge.cookie,
      { ...env, APPLE_WEB_CLIENT_ID: "com.other.web" },
      now,
    ),
  );
  assert.throws(() =>
    validateAppleDeletionState(`X${challenge.state.slice(1)}`, challenge.cookie, env, now),
  );
});
test("trusted signature, subject, audience, nonce and fresh claims are all mandatory", () => {
  validateAppleDeletionIdentity(jwt(), state, [jwk], now);
  for (const override of [
    { sub: "other" },
    { aud: "other" },
    { nonce: "other" },
    { iss: "https://attacker.test" },
    { exp: 0 },
    { iat: 0 },
    { nbf: Math.floor(now / 1000) + 900 },
  ])
    assert.throws(() => validateAppleDeletionIdentity(jwt(override), state, [jwk], now));
  assert.throws(() => validateAppleDeletionIdentity(jwt({}, { alg: "none" }), state, [jwk], now));
  assert.throws(() =>
    validateAppleDeletionIdentity(jwt({}, { jku: "https://attacker.test" }), state, [jwk], now),
  );
  assert.throws(() => validateAppleDeletionIdentity(jwt(), state, [], now));
  assert.throws(() => validateAppleDeletionIdentity(jwt(), state, [{ ...jwk, n: "wrong" }], now));
});
function request(token = jwt(), cookie = challenge.cookie, extra = "") {
  return new Request(APPLE_DELETION_CALLBACK, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${APPLE_DELETION_COOKIE}=${cookie}`,
    },
    body:
      new URLSearchParams({
        state: challenge.state,
        id_token: token,
        code: "fixture-code",
      }).toString() + extra,
  });
}
test("callback fails closed: valid prerequisites never revoke or delete; no provider traffic", async () => {
  const old = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async () => {
      throw new Error("unexpected network");
    },
    {
      preconnect: () => {
        throw new Error("unexpected network preconnect");
      },
    },
  );
  try {
    for (const keys of [undefined, [jwk]]) {
      const response = await handleAppleDeletionCallback(request(), env, keys);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(await response.text(), /not enabled/);
    }
    assert.equal(
      (await handleAppleDeletionCallback(request(jwt({ nonce: "other" })), env, [jwk])).status,
      400,
    );
    assert.equal(
      (await handleAppleDeletionCallback(request(jwt(), "bad"), env, [jwk])).status,
      400,
    );
    assert.equal(
      (
        await handleAppleDeletionCallback(
          request(jwt(), challenge.cookie, "&state=duplicate"),
          env,
          [jwk],
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await handleAppleDeletionCallback(
          request(jwt(), challenge.cookie, "&error=cancelled"),
          env,
          [jwk],
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await handleAppleDeletionCallback(
          request(jwt(), challenge.cookie, "&padding=" + "a".repeat(25000)),
          env,
          [jwk],
        )
      ).status,
      400,
    );
  } finally {
    globalThis.fetch = old;
  }
});
