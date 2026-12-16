// Integration proof against disposable, loopback-only Supabase Auth v2.195.0.
// Never reads project credentials, never uses an admin API, never logs OTPs/JWTs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import {
  executeGuestEmailLink,
  updateGuestEmailWithUserToken,
} from "../src/lib/guest-conversion.server";
import { verifyGuestEmail, recoverGuestConversion } from "../src/lib/guest-conversion";

const base = "http://127.0.0.1:56324";
const nativeFetch = globalThis.fetch;
globalThis.fetch = ((request: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(request instanceof Request ? request.url : String(request));
  assert.equal(url.origin, base, "Integration harness refuses non-test network targets");
  return nativeFetch(request, init);
}) as typeof fetch;
function client() {
  return createClient(base, "synthetic-public-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
function sql(query: string) {
  return execFileSync(
    "/usr/local/opt/postgresql@17/bin/psql",
    [
      "-h",
      "127.0.0.1",
      "-p",
      "56321",
      "-U",
      "postgres",
      "-d",
      "scenik_guest_identity_test",
      "-v",
      "ON_ERROR_STOP=1",
      "-Atq",
      "-c",
      query,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}
const suffix = crypto.randomUUID().slice(0, 8);
async function guest() {
  const c = client();
  const result = await c.auth.signInAnonymously({
    options: { captchaToken: "synthetic-local-challenge" },
  });
  assert.equal(result.error, null, "Anonymous creation must succeed locally");
  assert.equal(result.data.user?.is_anonymous, true);
  return { c, id: result.data.user!.id };
}
async function request(c: ReturnType<typeof client>, id: string, email: string) {
  const token = (await c.auth.getSession()).data.session!.access_token;
  return executeGuestEmailLink({
    enabled: true,
    ownerId: id,
    email,
    captchaToken: "synthetic-local-challenge",
    verifyOwner: async () => {
      const result = await c.auth.getUser();
      assert.equal(result.error, null);
      return result.data.user!;
    },
    // Turnstile and application budget are covered by deterministic unit tests.
    // The real local Auth instance independently enforces its configured limits.
    limit: async () => {},
    verifyCaptcha: async (value) => value === "synthetic-local-challenge",
    updateEmail: (normalized) =>
      updateGuestEmailWithUserToken({
        url: base,
        publishableKey: "synthetic-public-key",
        accessToken: token,
        email: normalized,
      }),
  });
}
async function code(email: string) {
  const message = await (await fetch(`${base}/mail?to=${encodeURIComponent(email)}`)).json();
  const found = message.message.match(/>(\d{8})</);
  assert.ok(found, "The in-memory email must contain an eight-digit code");
  return found[1] as string;
}
async function convert(c: ReturnType<typeof client>, id: string, email: string) {
  assert.equal((await request(c, id, email)).requested, true);
  return verifyGuestEmail({
    auth: c.auth,
    candidate: client().auth,
    ownerId: id,
    email,
    token: await code(email),
  });
}

const b = await guest();
const bEmail = `existing-${suffix}@example.test`;
await convert(b.c, b.id, bEmail);
const a = await guest();
const email = `guest-${suffix}@example.test`;
const beforeCount = Number(sql("select count(*) from auth.users"));
sql(`CREATE TABLE IF NOT EXISTS public.guest_identity_fixtures (owner_id uuid references auth.users(id), kind text, payload jsonb, primary key(owner_id,kind));
ALTER TABLE public.guest_identity_fixtures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_fixtures ON public.guest_identity_fixtures;
CREATE POLICY own_fixtures ON public.guest_identity_fixtures TO authenticated USING (owner_id=auth.uid());
GRANT USAGE ON SCHEMA auth TO authenticated; GRANT SELECT ON public.guest_identity_fixtures TO authenticated;
INSERT INTO public.guest_identity_fixtures SELECT '${a.id}', kind, jsonb_build_object('synthetic',true,'marker','A') FROM unnest(ARRAY['profile','preferences','planner','saved_journey','saved_search','achievement','subscription_reference']) kind;
INSERT INTO public.guest_identity_fixtures SELECT '${b.id}', kind, jsonb_build_object('synthetic',true,'marker','B') FROM unnest(ARRAY['profile','preferences','planner','saved_journey','saved_search','achievement','subscription_reference']) kind;`);
const snapshot = sql(
  `select jsonb_agg(to_jsonb(f) order by kind) from public.guest_identity_fixtures f where owner_id='${a.id}'`,
);
assert.equal(
  (await request(a.c, a.id, bEmail)).requested,
  false,
  "Existing identity collision must not merge",
);
assert.equal((await a.c.auth.getUser()).data.user?.id, a.id);
assert.equal((await a.c.auth.getUser()).data.user?.is_anonymous, true);
assert.equal(Number(sql("select count(*) from auth.users")), beforeCount);

assert.equal((await request(a.c, a.id, email)).requested, true);
await assert.rejects(() =>
  verifyGuestEmail({
    auth: a.c.auth,
    candidate: client().auth,
    ownerId: a.id,
    email,
    token: "00000000",
  }),
);
assert.equal((await a.c.auth.getUser()).data.user?.is_anonymous, true);
const expiredCode = await code(email);
sql(`update auth.users set email_change_sent_at=now()-interval '2 hours' where id='${a.id}'`);
await assert.rejects(() =>
  verifyGuestEmail({
    auth: a.c.auth,
    candidate: client().auth,
    ownerId: a.id,
    email,
    token: expiredCode,
  }),
);
assert.equal((await a.c.auth.getUser()).data.user?.is_anonymous, true);
const linked = await convert(a.c, a.id, email);
assert.equal(linked.user.id, a.id);
assert.equal(linked.user.is_anonymous, false);
assert.equal(
  (await a.c.auth.getUser()).data.user?.identities?.some(
    (i) => i.provider === "email" && i.user_id === a.id,
  ),
  true,
);
assert.equal(
  Number(sql("select count(*) from auth.users")),
  beforeCount,
  "Linking must not create another user",
);
assert.equal(
  sql(
    `select jsonb_agg(to_jsonb(f) order by kind) from public.guest_identity_fixtures f where owner_id='${a.id}'`,
  ),
  snapshot,
);

function visibleOwnRows(id: string, other: string) {
  const result =
    sql(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${id}',true);
SELECT count(*) from public.guest_identity_fixtures where owner_id='${other}'; COMMIT;`).split(
      "\n",
    );
  return Number(result.at(-1));
}
assert.equal(visibleOwnRows(a.id, a.id), 7);
assert.equal(visibleOwnRows(a.id, b.id), 0);
assert.equal(visibleOwnRows(b.id, a.id), 0);
assert.equal((await a.c.auth.signOut({ scope: "local" })).error, null);
assert.equal((await a.c.auth.getSession()).data.session, null);
await b.c.auth.signOut({ scope: "local" });
assert.equal(
  (await a.c.auth.signInWithOtp({ email: bEmail, options: { shouldCreateUser: false } })).error,
  null,
);
assert.equal(
  (await a.c.auth.verifyOtp({ email: bEmail, token: await code(bEmail), type: "email" })).data.user
    ?.id,
  b.id,
);
assert.equal(visibleOwnRows(b.id, a.id), 0);
await a.c.auth.signOut({ scope: "local" });
assert.equal(
  (await a.c.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })).error,
  null,
);
assert.equal(
  (await a.c.auth.verifyOtp({ email, token: await code(email), type: "email" })).data.user?.id,
  a.id,
);
assert.equal(visibleOwnRows(a.id, a.id), 7);

// Backend completion followed by app termination before session adoption.
const interrupted = await guest();
const interruptedEmail = `interrupted-${suffix}@example.test`;
const savedSession = (await interrupted.c.auth.getSession()).data.session!;
assert.equal((await request(interrupted.c, interrupted.id, interruptedEmail)).requested, true);
const detached = client();
await detached.auth.setSession(savedSession);
assert.equal(
  (
    await detached.auth.verifyOtp({
      email: interruptedEmail,
      token: await code(interruptedEmail),
      type: "email_change",
    })
  ).error,
  null,
);
const restored = client();
await restored.auth.setSession(savedSession);
assert.equal(
  await recoverGuestConversion({ auth: restored.auth, ownerId: interrupted.id, provider: "email" }),
  true,
);
assert.equal((await restored.auth.getSession()).data.session?.user.id, interrupted.id);

console.log(
  JSON.stringify(
    {
      result: "PASS",
      authVersion: "v2.195.0",
      beforeOwner: a.id,
      afterOwner: linked.user.id,
      anonymousBefore: true,
      anonymousAfter: false,
      emailIdentityAttached: true,
      duplicateUsersCreatedByConversion: 0,
      unchangedOwnerFixtures: 7,
      collisionPreservesGuest: true,
      wrongAndExpiredOtpPreserveGuest: true,
      accountSwitching: "A → logout → B → logout → A; RLS isolated",
      interruptionRecovery: true,
      captchaEvidence:
        "mocked in application tests; local Auth CAPTCHA disabled; no external provider calls",
    },
    null,
    2,
  ),
);
