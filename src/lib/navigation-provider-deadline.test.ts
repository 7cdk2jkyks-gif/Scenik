import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { withNavigationDeadline } from "./navigation-deadline";

function loadFunction(file: string, name: string, bindings: Record<string, unknown>) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const fn = tree.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  assert.ok(fn);
  const text = fn.getText(tree).replace(/^export /, "");
  const js = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(bindings), `${js}; return ${name};`)(
    ...Object.values(bindings),
  );
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("actual Routes function bounds body processing and retains successful parsing", async () => {
  let timeout!: () => void, signal!: AbortSignal, complete!: (value: unknown) => void;
  let hang = true,
    requests = 0;
  const fixtureRoute = { durationSeconds: 300 };
  const compute = loadFunction("./google-maps.server.ts", "computeDirections", {
    withNavigationDeadline: (
      operation: (signal: AbortSignal) => Promise<unknown>,
      ms: number,
      parent?: AbortSignal,
    ) =>
      withNavigationDeadline(operation, ms, parent, {
        now: () => 0,
        schedule: ((cb: () => void) => {
          timeout = cb;
          return 1;
        }) as unknown as typeof setTimeout,
        clear: (() => {}) as typeof clearTimeout,
      }),
    REQUEST_TIMEOUT_MS: 10000,
    ROUTES_URL: "https://fixture.invalid",
    ROUTES_FIELD_MASK: "fixture",
    mapsKey: () => "fixture",
    fetch: async (_: unknown, init: RequestInit) => {
      requests++;
      signal = init.signal!;
      return {
        ok: true,
        status: 200,
        json: () =>
          hang
            ? new Promise((resolve) => {
                complete = resolve;
              })
            : Promise.resolve({ routes: [{ duration: "300s" }] }),
      };
    },
    logMapsFailure() {},
    logRoutesSuccess() {},
    seconds: () => 300,
    parseRoute: () => fixtureRoute,
  });
  const input = { origin: { lat: 0, lng: 0 }, destination: { lat: 0, lng: 1 }, waypoints: [] };
  const pending = compute(input);
  await flush();
  const rejected = assert.rejects(pending, /DIRECTIONS_FAILED/);
  timeout();
  await rejected;
  assert.equal(signal.aborted, true);
  complete({ routes: [] });
  await flush();
  hang = false;
  assert.deepEqual(await compute(input), {
    ...fixtureRoute,
    alternatives: undefined,
    candidates: undefined,
  });
  assert.equal(requests, 2);
});

test("actual orchestration preserves denial/metering order and prevents provider work after expired gates", async () => {
  const run = loadFunction(
    "./route-generation-orchestration.server.ts",
    "executeRouteGenerationOrchestration",
    {
      providerSpendIsDisabled: () => false,
    },
  );
  for (const boundary of [
    "none",
    "subscription",
    "rate",
    "reserve",
    "abort-premium",
    "abort-rate",
    "abort-reserve",
  ]) {
    const controller = new AbortController();
    const order: string[] = [];
    const gate = async (name: string) => {
      order.push(name);
      if (boundary === name) throw Error("denied");
      if (boundary === `abort-${name}`) controller.abort();
    };
    const operation = run({
      verifiedUserId: "fixture",
      internalTester: false,
      signal: controller.signal,
      readPremium: async () => {
        await gate("premium");
        return boundary !== "subscription";
      },
      dependencies: {
        rateLimit: () => gate("rate"),
        reserve: () => gate("reserve"),
        generateRoute: () => gate("provider"),
      },
    });
    if (boundary === "none") {
      await operation;
      assert.deepEqual(order, ["premium", "rate", "reserve", "provider"]);
    } else {
      await assert.rejects(operation);
      assert.equal(order.includes("provider"), false);
    }
    if (boundary === "abort-premium") assert.deepEqual(order, ["premium"]);
    if (boundary === "abort-rate") assert.deepEqual(order, ["premium", "rate"]);
  }
});
