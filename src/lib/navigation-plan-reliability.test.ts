import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { withNavigationDeadline } from "./navigation-deadline";

// Execute the actual Plan callback bodies without booting auth, Maps or providers.
const source = readFileSync(new URL("../routes/_authenticated/plan.tsx", import.meta.url), "utf8");
const tree = ts.createSourceFile(
  "plan.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
function find(predicate: (node: ts.Node) => boolean): ts.Node {
  let found: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (!found && predicate(node)) found = node;
    if (!found) ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.ok(found);
  return found;
}
function evaluate(text: string, bindings: Record<string, unknown>) {
  const js = ts.transpileModule(`const callback = ${text};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(bindings), `${js}; return callback;`)(
    ...Object.values(bindings),
  );
}

test("actual planning callback cannot overwrite active progress or its invalidation", () => {
  const map = find(
    (node) => ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === "ScenicMap",
  ) as ts.JsxSelfClosingElement;
  const expression = (name: string) => {
    const attr = map.attributes.properties.find(
      (p) => ts.isJsxAttribute(p) && p.name.getText(tree) === name,
    ) as ts.JsxAttribute;
    return (attr.initializer as ts.JsxExpression).expression!.getText(tree);
  };
  const activeProgressOwner = { current: false };
  let progress: unknown;
  const callback = evaluate(expression("onProgress"), {
    activeProgressOwner,
    setProgress: (p: unknown) => {
      progress = p;
    },
  });
  callback("planning");
  assert.equal(progress, "planning");
  activeProgressOwner.current = true;
  progress = null;
  callback("stale planning");
  assert.equal(progress, null);
  progress = "active";
  callback(null);
  assert.equal(progress, "active");
  assert.equal(
    evaluate(expression("showUserLocation"), { locEnabled: true, navOpen: true }),
    false,
  );
  activeProgressOwner.current = false;
  callback("fresh planning");
  assert.equal(progress, "fresh planning");
  assert.equal(
    evaluate(expression("showUserLocation"), { locEnabled: true, navOpen: false }),
    true,
  );
});

test("actual reroute callback times out, clears busy, preserves cooldown and ignores late replies", async () => {
  let now = 100000,
    timer!: () => void,
    resolve!: (value: string) => void;
  const clock = {
    now: () => now,
    schedule: ((cb: () => void) => {
      timer = cb;
      return 1;
    }) as unknown as typeof setTimeout,
    clear: (() => {}) as typeof clearTimeout,
  };
  const originalNow = Date.now;
  Date.now = () => now;
  const busy = { current: false },
    last = { current: -Infinity },
    attempt = { current: null };
  let calls = 0,
    applied = 0,
    offline = false;
  const statuses: string[] = [];
  const session = {};
  const bindings = {
    checkpointNavigation: async () => {},
    navOpen: true,
    result: { end: { lat: 0, lng: 1 } },
    online: true,
    offlineActive: false,
    navigationNetwork: {
      current: {
        status: () => (offline ? "offline" : "online"),
        token: () => 0,
        accepts: () => !offline,
      },
    },
    rerouteBusyRef: busy,
    rerouteLastRef: last,
    rerouteAttemptRef: attempt,
    navigationSessionRef: { current: { current: session } },
    navigationSessionCanSpeak: () => true,
    speechBoundaryRef: { current: { cancel() {} } },
    setStepProgress() {},
    setProgress() {},
    setWaypointFact() {},
    setLiveNarrationAuthorized() {},
    setRerouteStatus: (s: string) => statuses.push(s),
    recoverRouteFn: () => {
      calls++;
      return new Promise<string>((r) => {
        resolve = r;
      });
    },
    withNavigationDeadline: (operation: (signal: AbortSignal) => Promise<unknown>, ms: number) =>
      withNavigationDeadline(operation, ms, undefined, clock),
    applyNavigationTransition: (_: unknown, commit: () => void) => commit(),
    setRecoveryDirections: () => {
      applied++;
    },
  };
  const declaration = find((n) => ts.isFunctionDeclaration(n) && n.name?.text === "onOffRoute");
  const reroute = evaluate(declaration.getText(tree), bindings);
  try {
    const pending = reroute({ lat: 0, lng: 0 });
    await new Promise<void>((done) => setImmediate(done));
    await reroute({ lat: 0, lng: 0 });
    assert.equal(calls, 1);
    now += 30000;
    timer();
    await pending;
    assert.equal(busy.current, false);
    assert.match(statuses.at(-1)!, /unavailable/);
    await reroute({ lat: 0, lng: 0 });
    assert.equal(calls, 1); // cooldown unchanged
    resolve("late");
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(applied, 0);
    now += 30000;
    offline = true;
    const offlineReroute = evaluate(declaration.getText(tree), {
      ...bindings,
      online: false,
      offlineActive: true,
    });
    await offlineReroute({ lat: 0, lng: 0 });
    assert.equal(calls, 1);
    offline = false;
    const retry = reroute({ lat: 0, lng: 0 });
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(calls, 2);
    resolve("fresh");
    await retry;
    assert.equal(applied, 1);
    assert.equal(busy.current, false);
  } finally {
    Date.now = originalNow;
  }
});
