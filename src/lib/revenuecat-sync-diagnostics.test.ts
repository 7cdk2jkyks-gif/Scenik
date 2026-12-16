import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { reportRevenueCatSync } from "./revenuecat-sync-diagnostics";

test("pre-guard diagnostics expose only safe build/platform/boolean and fixed reason fields", () => {
  const original = console.info;
  const events: unknown[][] = [];
  console.info = (...args) => {
    events.push(args);
  };
  try {
    reportRevenueCatSync("bootstrap", false, undefined, false);
    for (const reason of [
      "not_native",
      "missing_user",
      "anonymous_user",
      "invalid_user_id",
      "disposed",
      "superseded",
    ] as const)
      reportRevenueCatSync("identity_queue", false, reason);
  } finally {
    console.info = original;
  }
  expect(events).toHaveLength(7);
  expect(events[0]).toEqual([
    "[revenuecat-sync]",
    {
      buildId: "local-unbundled",
      source: "bootstrap",
      native: false,
      platform: "web",
      authenticatedUserPresent: false,
      authenticatedUserKnown: false,
      event: "entry",
      skipReason: null,
    },
  ]);
  for (const event of events.slice(1))
    expect(event[1]).toMatchObject({ event: "skip", authenticatedUserPresent: false });
  expect(JSON.stringify(events)).not.toContain("file:");
});

test("console failure cannot interrupt sync", () => {
  const original = console.info;
  console.info = () => {
    throw new Error("console unavailable");
  };
  try {
    expect(() => reportRevenueCatSync("synchronize", true)).not.toThrow();
  } finally {
    console.info = original;
  }
});

test("bootstrap, layout and synchronization emit before their existing native guards", () => {
  for (const [file, marker] of [
    ["../hooks/useRevenueCat.ts", 'reportRevenueCatSync("bootstrap"'],
    ["../routes/_authenticated/route.tsx", "reportRevenueCatSync("],
    ["./revenuecat.ts", 'reportRevenueCatSync("synchronize"'],
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const start = source.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    expect(source.indexOf("if (!isNativePlatform()", start)).toBeGreaterThan(start);
  }
});
