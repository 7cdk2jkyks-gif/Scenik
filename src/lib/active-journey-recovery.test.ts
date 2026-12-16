import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { beginArrivalTracking } from "./journey-completion";
import { authoritativeProductEntitlement } from "./product-entitlement.server";

function extract(file: string, match: (n: ts.Node) => boolean) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found: ts.Node | undefined;
  const visit = (n: ts.Node) => {
    if (!found && match(n)) found = n;
    ts.forEachChild(n, visit);
  };
  visit(tree);
  assert.ok(found);
  return found.getText(tree);
}
function evaluate(source: string, bindings: Record<string, unknown>) {
  const js = ts.transpileModule(`const fn = ${source};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(bindings), `${js}; return fn;`)(...Object.values(bindings));
}
const owner = "11111111-1111-4111-8111-111111111111";
const journeyId = "22222222-2222-4222-8222-222222222222";
const checkpoint = () => ({
  version: 1,
  owner,
  expiresAt: Date.now() + 60000,
  rerouteLastAt: Date.now() - 10000,
  result: {
    journey_history_id: journeyId,
    start: { address: "Start" },
    end: { address: "End", lat: 1, lng: 2 },
  },
  recoveryDirections: { encodedPolyline: "fixture" },
});
const resumeSource = extract(
  "../routes/_authenticated/plan.tsx",
  (n) => ts.isFunctionDeclaration(n) && n.name?.text === "resumeActiveJourney",
);
function resumeHarness(authorized = true) {
  const cp = checkpoint();
  let token = 1;
  const published: Record<string, unknown> = {};
  const writes: unknown[] = [];
  let authorize: () => Promise<{ authorized: boolean }> = async () => ({ authorized });
  const memory = {
    token: () => token,
    current: (t: number) => t === token,
    read: async () => cp,
    write: async (c: unknown, e: unknown) => {
      writes.push([c, e]);
    },
  };
  const refs = Object.fromEntries(
    [
      "checkpointRef",
      "restoringResultRef",
      "rerouteLastRef",
      "rerouteBusyRef",
      "rerouteAttemptRef",
      "narrationSpokenRef",
      "lastNarrationAtRef",
      "lastStepIdxRef",
      "arrivalRef",
      "activeProgressOwner",
      "navigationSessionRef",
    ].map((n) => [n, { current: null }]),
  );
  const setters = Object.fromEntries(
    [
      "Result",
      "RecoveryDirections",
      "Start",
      "End",
      "RouteSummary",
      "RerouteStatus",
      "CurrentUserLocation",
      "MinimumFixTimestamp",
      "Progress",
      "StepProgress",
      "RouteCompleted",
      "WaypointFact",
      "NavError",
      "NavLocGateDismissed",
      "LiveNarrationAuthorized",
      "RecoveryOffer",
      "NavOpen",
      "ResumePending",
    ].map((n) => [`set${n}`, (v: unknown) => (published[n] = v)]),
  );
  let discarded = 0;
  const resume = evaluate(resumeSource, {
    ...refs,
    ...setters,
    recoveryOffer: cp,
    activeJourneyMemory: () => memory,
    resumeBusy: { current: false },
    navigator: { onLine: true },
    authenticatedUserId: owner,
    authorizeRecoveryFn: () => authorize(),
    originMounted: { current: true },
    discardActiveCheckpoint: () => {
      discarded++;
      token++;
    },
    cuePlayback: { current: { reset() {} } },
    beginArrivalTracking,
    beginNavigationSession: () => {},
    toast: { message() {} },
  });
  return {
    resume,
    cp,
    refs,
    published,
    writes,
    discarded: () => discarded,
    switchOwner() {
      token++;
    },
    authorize(fn: typeof authorize) {
      authorize = fn;
    },
  };
}

test("actual Resume restores atomically after authorization, resets GPS/arrival and keeps reroute cooldown without redemption", async () => {
  const h = resumeHarness();
  let allow!: (v: { authorized: boolean }) => void;
  h.authorize(() => new Promise((r) => (allow = r)));
  const pending = h.resume();
  assert.equal(h.published.NavOpen, undefined);
  assert.equal(h.writes.length, 0);
  allow({ authorized: true });
  await pending;
  assert.equal(h.published.NavOpen, true);
  assert.equal(h.published.Result, h.cp.result);
  assert.equal(h.published.RecoveryDirections, h.cp.recoveryDirections);
  assert.equal(h.refs.rerouteLastRef.current, h.cp.rerouteLastAt);
  for (const key of ["Progress", "StepProgress", "CurrentUserLocation"])
    assert.equal(h.published[key], null);
  assert.ok(Number(h.published.MinimumFixTimestamp) >= h.cp.rerouteLastAt);
  assert.deepEqual(h.refs.arrivalRef.current, beginArrivalTracking(""));
  assert.equal(h.published.LiveNarrationAuthorized, false);
  assert.equal(h.writes.length, 1);
  // No generation, started transition or DeviceCheck bindings supplied: invoking one would fail this test.
});

test("actual Resume denies revoked access and discards pending authorization on owner switch", async () => {
  const denied = resumeHarness(false);
  await denied.resume();
  assert.equal(denied.discarded(), 1);
  assert.equal(denied.published.NavOpen, undefined);
  assert.equal(denied.writes.length, 0);
  const h = resumeHarness();
  let allow!: (v: { authorized: boolean }) => void;
  h.authorize(() => new Promise((r) => (allow = r)));
  const pending = h.resume();
  h.switchOwner();
  allow({ authorized: true });
  await pending;
  assert.equal(h.published.NavOpen, undefined);
  assert.equal(h.writes.length, 0);
});

const handlerCall = extract(
  "./active-journey-recovery.functions.ts",
  (n) =>
    ts.isCallExpression(n) &&
    ts.isPropertyAccessExpression(n.expression) &&
    n.expression.name.text === "handler",
);
const handlerSource = handlerCall.slice(handlerCall.lastIndexOf(".handler(") + 9, -1);
function serverHarness(
  options: { paid?: boolean; ownerGrant?: boolean; intro?: boolean; error?: boolean } = {},
) {
  const introCalls: Record<string, unknown>[] = [];
  const handler = evaluate(handlerSource, {
    liveNarrationAccess: (input: Parameters<typeof authoritativeProductEntitlement>[0]) => ({
      authorized:
        authoritativeProductEntitlement({ ...input, production: true }).access !== "non_subscriber",
    }),
    require: (name: string) => {
      if (name.includes("owner-testing"))
        return { ownerTestingAuthorized: async () => options.ownerGrant === true };
      if (name.includes("introductory-journey"))
        return {
          introductoryNavigationAuthorized: async (input: Record<string, unknown>) => {
            introCalls.push(input);
            return options.intro === true;
          },
        };
      if (name.includes("client.server")) return { supabaseAdmin: {} };
      throw new Error("Unexpected dependency");
    },
  });
  const query = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    order() {
      return this;
    },
    async limit() {
      return {
        error: options.error,
        data: options.paid
          ? [
              {
                user_id: owner,
                provider: "apple",
                environment: "live",
                status: "active",
                product_id: "com.GoScenik.premium.monthly",
                entitlement_id: "premium",
                current_period_end: "2030-01-01T00:00:00Z",
                period_type: "normal",
              },
            ]
          : [],
      };
    },
  };
  return {
    introCalls,
    run: (expectedOwner = owner) =>
      handler({
        data: { owner: expectedOwner, journeyId, destination: { lat: 1, lng: 2 } },
        context: { userId: owner, supabase: { from: () => query } },
      }),
  };
}

test("actual recovery server handler enforces verified owner, paid/owner grant or exact existing introductory journey", async () => {
  for (const options of [{ paid: true }, { ownerGrant: true }, { intro: true }]) {
    const h = serverHarness(options);
    assert.equal((await h.run()).authorized, true);
    if (options.intro)
      assert.deepEqual(
        h.introCalls.map(({ userId, journeyId, destination }) => ({
          userId,
          journeyId,
          destination,
        })),
        [{ userId: owner, journeyId, destination: { lat: 1, lng: 2 } }],
      );
    else assert.equal(h.introCalls.length, 0);
  }
  assert.equal((await serverHarness().run()).authorized, false);
  assert.equal((await serverHarness({ paid: true }).run(journeyId)).authorized, false);
  assert.equal(
    (await serverHarness({ paid: true, ownerGrant: true, error: true }).run()).authorized,
    false,
  );
});

test("actual Resume rejects an expired offer even after server authorization", async () => {
  const h = resumeHarness();
  h.cp.expiresAt = Date.now() - 1;
  await h.resume();
  assert.equal(h.discarded(), 1);
  assert.equal(h.published.NavOpen, undefined);
  assert.equal(h.writes.length, 0);
});

test("actual navigation terminal transition clears recovery while replacements preserve it", () => {
  const source = extract(
    "../routes/_authenticated/plan.tsx",
    (n) => ts.isFunctionDeclaration(n) && n.name?.text === "applyNavigationTransition",
  );
  let clears = 0,
    commits = 0;
  const transition = evaluate(source, {
    discardActiveCheckpoint: () => clears++,
    speechBoundaryRef: { current: null },
    navigationAsyncRef: { current: null },
    applyNavigationReplacementTransition: (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      commit: () => void,
    ) => commit(),
    applyTerminalNavigationTransition: (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      _d: unknown,
      commit: () => void,
    ) => commit(),
  });
  for (const reason of ["closed", "cleared", "completed"]) transition(reason, () => commits++);
  assert.equal(clears, 3);
  transition("replaced", () => commits++);
  transition("continue", () => commits++);
  assert.equal(clears, 3);
  assert.equal(commits, 5);
});

test("authorized original-route Resume retains narration access while progress and manoeuvres await GPS", async () => {
  const h = resumeHarness();
  h.cp.recoveryDirections = null as unknown as typeof h.cp.recoveryDirections;
  await h.resume();
  assert.equal(h.published.LiveNarrationAuthorized, true);
  assert.equal(h.published.Progress, null);
  assert.equal(h.published.StepProgress, null);
});
