import { test } from "bun:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import {
  completeAppleAccountDeletion,
  requiresAppleDeletion,
  appleClientSecret,
} from "./apple-account-deletion.server";
import {
  prepareAppleDeletionChallenge,
  handleAppleDeletionCallback,
  APPLE_DELETION_CALLBACK,
  APPLE_DELETION_COOKIE,
} from "./apple-deletion-prerequisites.server";
import { isAppleDeletionMessage } from "./apple-deletion-client";
const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  SCENIK_APPLE_DELETION_ENABLED: "true",
  SCENIK_APPLE_DELETION_TEST_USER_ID: "00000000-0000-4000-8000-000000000001",
  APPLE_PRIVATE_KEY: ec.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  APPLE_TEAM_ID: "ABCDEFGHIJ",
  APPLE_KEY_ID: "0123456789",
  APPLE_NATIVE_CLIENT_ID: "com.GoScenik",
  APPLE_WEB_CLIENT_ID: "com.test.web",
};
const owner = "00000000-0000-4000-8000-000000000001";
const now = Date.now();
const user = {
  id: owner,
  identities: [
    { provider: "email", identity_data: {} },
    { provider: "apple", identity_data: { sub: "subject" } },
  ],
};
function fixture(platform: "native" | "web" = "web", fail = "") {
  const challenge = prepareAppleDeletionChallenge(owner, "subject", env, now, platform);
  const jwt = (overrides = {}) => {
    const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: "fixture" })).toString("base64url");
    const b = Buffer.from(
      JSON.stringify({
        iss: "https://appleid.apple.com",
        sub: "subject",
        aud: challenge.clientId,
        nonce: challenge.nonce,
        iat: Math.floor(now / 1000),
        exp: Math.floor(now / 1000) + 200,
        ...overrides,
      }),
    ).toString("base64url");
    return `${h}.${b}.${sign("RSA-SHA256", Buffer.from(`${h}.${b}`), rsa.privateKey).toString("base64url")}`;
  };
  const calls: string[] = [];
  let exchanged = false;
  let reads = 0;
  const fetcher = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace("https://appleid.apple.com/auth/", "");
      assert.ok(["keys", "token", "revoke"].includes(path));
      calls.push(path);
      assert.equal(init?.redirect, "error");
      if (fail === path) return new Response("private-provider-error", { status: 500 });
      if (fail === `${path}-timeout`) throw new Error("private timeout payload");
      if (path === "keys")
        return Response.json({
          keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256" }],
        });
      const params = init?.body as URLSearchParams;
      assert.equal(params.get("client_id"), challenge.clientId);
      if (path === "token") {
        if (exchanged) return Response.json({ error: "invalid_grant" }, { status: 400 });
        exchanged = true;
        assert.equal(params.get("grant_type"), "authorization_code");
        assert.equal(
          params.get("redirect_uri"),
          platform === "web" ? APPLE_DELETION_CALLBACK : null,
        );
        if (fail === "malformed") return Response.json({ id_token: jwt() });
        return Response.json({
          id_token: jwt(
            fail === "exchanged-subject"
              ? { sub: "other" }
              : fail === "exchanged-audience"
                ? { aud: "other" }
                : fail === "exchanged-nonce"
                  ? { nonce: "other" }
                  : {},
          ),
          refresh_token: "fixture-refresh",
        });
      }
      assert.equal(params.get("token"), "fixture-refresh");
      assert.equal(params.get("token_type_hint"), "refresh_token");
      return new Response(fail === "revoke-body" ? '{"error":"invalid"}' : "", { status: 200 });
    },
    {
      preconnect: () => {
        throw new Error("network prohibited");
      },
    },
  );
  const input = {
    owner,
    ...challenge,
    code: "fixture-code",
    idToken: jwt(),
    env,
    now: () => now,
    fetcher: fetcher as typeof fetch,
    readUser: async () => {
      reads++;
      calls.push("read");
      return fail === "link-changed" && reads > 1
        ? { ...user, identities: [{ provider: "apple", identity_data: { sub: "other" } }] }
        : user;
    },
    deleteUser: async (id: string) => {
      assert.equal(id, owner);
      calls.push("delete");
      return { error: fail === "delete" ? new Error("private db error") : null };
    },
  };
  return { input, calls, challenge, jwt };
}
test("Apple-linked email sessions require verification; email-only remains eligible", () => {
  assert.equal(requiresAppleDeletion(user, owner), true);
  assert.equal(
    requiresAppleDeletion({ id: owner, identities: [{ provider: "email" }] }, owner),
    false,
  );
  assert.throws(() => requiresAppleDeletion({ id: owner }, owner));
  assert.throws(() => requiresAppleDeletion(user, "other"));
});
for (const platform of ["native", "web"] as const)
  test(`${platform}: fresh exchange, matching identity, confirmed revocation then exact owner deletion`, async () => {
    const f = fixture(platform);
    assert.deepEqual(await completeAppleAccountDeletion(f.input), { ok: true });
    assert.deepEqual(f.calls, ["read", "keys", "token", "read", "revoke", "read", "delete"]);
    await assert.rejects(completeAppleAccountDeletion(f.input));
    assert.equal(f.calls.filter((c) => c === "delete").length, 1);
  });
for (const failure of [
  "keys",
  "token",
  "token-timeout",
  "malformed",
  "exchanged-subject",
  "exchanged-audience",
  "exchanged-nonce",
  "link-changed",
  "revoke",
  "revoke-timeout",
  "revoke-body",
])
  test(`${failure}: fails without deleting or leaking provider details`, async () => {
    const f = fixture("web", failure);
    await assert.rejects(
      completeAppleAccountDeletion(f.input),
      (e: Error) => /not attempted/.test(e.message) && !/private|fixture-refresh/.test(e.message),
    );
    assert.equal(f.calls.includes("delete"), false);
    if (
      ["exchanged-subject", "exchanged-audience", "exchanged-nonce", "link-changed"].includes(
        failure,
      )
    )
      assert.equal(f.calls.includes("revoke"), false);
  });
test("wrong session owner, stale challenge and identity mismatch are denied before exchange", async () => {
  for (const mode of ["owner", "expired", "subject", "nonce", "audience"]) {
    const f = fixture();
    if (mode === "owner") f.input.owner = "00000000-0000-4000-8000-000000000002";
    if (mode === "expired") f.input.now = () => now + 300000;
    if (mode === "subject") f.input.idToken = f.jwt({ sub: "other" });
    if (mode === "nonce") f.input.idToken = f.jwt({ nonce: "other" });
    if (mode === "audience") f.input.idToken = f.jwt({ aud: "other" });
    await assert.rejects(completeAppleAccountDeletion(f.input));
    assert.equal(f.calls.includes("token"), false);
    assert.equal(f.calls.includes("delete"), false);
  }
});
test("Supabase failure after revocation never reports deletion success", async () => {
  const f = fixture("web", "delete");
  await assert.rejects(
    completeAppleAccountDeletion(f.input),
    /revoked, but account deletion could not be confirmed/,
  );
});
test("client secret uses correct ES256 identity and bounded lifetime", () => {
  const [h, b, s] = appleClientSecret(env.APPLE_WEB_CLIENT_ID, env, now).split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const body = JSON.parse(Buffer.from(b, "base64url").toString());
  assert.equal(header.alg, "ES256");
  assert.equal(header.kid, env.APPLE_KEY_ID);
  assert.equal(body.iss, env.APPLE_TEAM_ID);
  assert.equal(body.sub, env.APPLE_WEB_CLIENT_ID);
  assert.equal(body.aud, "https://appleid.apple.com");
  assert.equal(body.exp - body.iat, 300);
  assert.equal(
    verify(
      "sha256",
      Buffer.from(`${h}.${b}`),
      { key: ec.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(s, "base64url"),
    ),
    true,
  );
});
test("callback only relays to fixed opener origin, escapes script payloads and does not clear binding cookie", async () => {
  const f = fixture();
  const response = await handleAppleDeletionCallback(
    new Request(APPLE_DELETION_CALLBACK, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: `${APPLE_DELETION_COOKIE}=${f.challenge.cookie}`,
      },
      body: new URLSearchParams({
        state: f.challenge.state,
        code: "</script><script>bad()",
        id_token: f.input.idToken,
      }),
    }),
    env,
    undefined,
    true,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const html = await response.text();
  assert.equal(html.includes("</script><script>bad()"), false);
  assert.match(html, /postMessage/);
  assert.match(html, /https:\/\/www.goscenik.com/);
  assert.match(html, /has not been deleted/);
});
test("popup relay rejects other origins, windows and states", () => {
  const popup = {} as Window;
  const event = {
    origin: "https://www.goscenik.com",
    source: popup,
    data: { type: "scenik-apple-deletion", state: "bound", code: "code", idToken: "jwt" },
  };
  assert.equal(isAppleDeletionMessage(event, popup, "bound"), true);
  assert.equal(
    isAppleDeletionMessage({ ...event, origin: "https://evil.test" }, popup, "bound"),
    false,
  );
  assert.equal(isAppleDeletionMessage({ ...event, source: {} as Window }, popup, "bound"), false);
  assert.equal(isAppleDeletionMessage(event, popup, "other"), false);
});

test("web handoff consumes only the bound popup reply and cleans up", async () => {
  const { reauthenticateAppleForDeletion } = await import("./apple-deletion-client");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  let receiver: ((event: MessageEvent) => void) | undefined;
  let removed = false;
  const popup = {
    closed: false,
    location: { href: "" },
    close() {
      this.closed = true;
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { origin: "https://www.goscenik.com" },
      open: () => popup,
      addEventListener: (_: string, fn: (e: MessageEvent) => void) => {
        receiver = fn;
      },
      removeEventListener: () => {
        removed = true;
      },
    },
  });
  try {
    const f = fixture();
    const pending = reauthenticateAppleForDeletion(f.challenge, false);
    assert.equal(new URL(popup.location.href).origin, "https://appleid.apple.com");
    assert.equal(new URL(popup.location.href).searchParams.get("nonce"), f.challenge.nonce);
    receiver!({
      origin: "https://evil.test",
      source: popup,
      data: {
        type: "scenik-apple-deletion",
        state: f.challenge.state,
        code: "code",
        idToken: "jwt",
      },
    } as unknown as MessageEvent);
    assert.equal(popup.closed, false);
    receiver!({
      origin: "https://www.goscenik.com",
      source: popup,
      data: {
        type: "scenik-apple-deletion",
        state: f.challenge.state,
        code: "code",
        idToken: "jwt",
      },
    } as unknown as MessageEvent);
    assert.deepEqual(await pending, { state: f.challenge.state, code: "code", idToken: "jwt" });
    assert.equal(popup.closed, true);
    assert.equal(removed, true);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("challenge expiry during revocation prevents subsequent account deletion", async () => {
  const f = fixture();
  const original = f.input.fetcher;
  let time = now;
  f.input.now = () => time;
  f.input.fetcher = Object.assign(
    async (...args: Parameters<typeof fetch>) => {
      const result = await original(...args);
      if (String(args[0]).endsWith("/revoke")) time = now + 300000;
      return result;
    },
    {
      preconnect: () => {
        throw new Error("unexpected preconnect");
      },
    },
  );
  await assert.rejects(completeAppleAccountDeletion(f.input), /deletion could not be confirmed/);
  assert.equal(f.calls.includes("delete"), false);
});

test("server gate defaults off and blocks provider traffic and deletion", async () => {
  for (const value of [undefined, "false", "TRUE", "1"]) {
    const f = fixture();
    await assert.rejects(
      completeAppleAccountDeletion({
        ...f.input,
        env: { ...env, SCENIK_APPLE_DELETION_ENABLED: value },
      }),
      /not enabled/,
    );
    assert.deepEqual(f.calls, []);
  }
});

test("exact UID allowlist denies missing, malformed, owner and other account configuration before side effects", async () => {
  for (const allowed of [
    undefined,
    "",
    "*",
    owner + ",other",
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000003",
  ]) {
    const f = fixture();
    await assert.rejects(
      completeAppleAccountDeletion({
        ...f.input,
        env: { ...env, SCENIK_APPLE_DELETION_TEST_USER_ID: allowed },
      }),
      /not enabled/,
    );
    assert.deepEqual(f.calls, []);
  }
});

test("callback rejects a cookie-bound state for an account outside the configured allowlist", async () => {
  const f = fixture();
  const response = await handleAppleDeletionCallback(
    new Request(APPLE_DELETION_CALLBACK, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie: `${APPLE_DELETION_COOKIE}=${f.challenge.cookie}`,
      },
      body: new URLSearchParams({
        state: f.challenge.state,
        code: "fixture",
        id_token: f.input.idToken,
      }),
    }),
    { ...env, SCENIK_APPLE_DELETION_TEST_USER_ID: "00000000-0000-4000-8000-000000000002" },
    undefined,
    true,
  );
  assert.equal(response.status, 400);
  assert.equal((await response.text()).includes("postMessage"), false);
  assert.deepEqual(f.calls, []);
});

test("replayed state without the completed browser binding is denied before provider calls", async () => {
  const f = fixture();
  await completeAppleAccountDeletion(f.input);
  f.calls.length = 0;
  await assert.rejects(completeAppleAccountDeletion({ ...f.input, cookie: "" }));
  assert.deepEqual(f.calls, []);
});
