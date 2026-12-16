import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldExposeInternalDiagnostics } from "./internal-testers.server";

describe("internal diagnostics visibility", () => {
  it("hides diagnostics from a normal production user", () => {
    assert.equal(
      shouldExposeInternalDiagnostics({
        internalTester: false,
        diagnosticsFlag: "true",
        nodeEnv: "production",
      }),
      false,
    );
  });

  it("hides production diagnostics from an internal tester without the flag", () => {
    assert.equal(
      shouldExposeInternalDiagnostics({ internalTester: true, nodeEnv: "production" }),
      false,
    );
  });

  it("rejects production diagnostics even for a flagged internal tester", () => {
    assert.equal(
      shouldExposeInternalDiagnostics({
        internalTester: true,
        diagnosticsFlag: "true",
        nodeEnv: "production",
      }),
      false,
    );
  });

  it("shows development diagnostics only to an internal tester", () => {
    assert.equal(
      shouldExposeInternalDiagnostics({ internalTester: true, nodeEnv: "development" }),
      true,
    );
  });
});

it("production compilation makes the live response gate false regardless of runtime configuration", async () => {
  const { build } = await import("bun");
  const output = await build({
    entrypoints: [new URL("./internal-testers.server.ts", import.meta.url).pathname],
    target: "bun",
    define: { "import.meta.env.DEV": "false" },
  });
  assert.equal(output.success, true);
  const code = await output.outputs[0].text();
  const compiled = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
  );
  assert.equal(compiled.internalDiagnosticsEnabled("11111111-1111-4111-8111-111111111111"), false);
});
