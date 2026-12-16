import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { memoriesAccessFeedback } from "./memories-access-feedback";

test("Memories failures distinguish entitlement, identity, transport, permission and application evidence", () => {
  for (const [error, expected] of [
    [Error("SCENIK_SUBSCRIPTION_REQUIRED"), /eligible Premium/],
    [Error("Unauthorized: Invalid token"), /signed-in account/],
    [Error("MEMORIES_ACCOUNT_CHANGED"), /signed-in account/],
    [new TypeError("Failed to fetch"), /reach the server/],
    [Error("MEMORIES_PERMISSION_DENIED"), /database denied/],
    [Error("MEMORIES_SAVE_FAILED"), /not confirmation of missing Premium/],
    [Error("SHARING_ACCESS_UNAVAILABLE"), /not confirmation of missing Premium/],
    [Error("MEMORIES_PREFERENCE_OFF"), /off or its consent/],
    [Error("unexpected sensitive details"), /request diagnostics/],
  ] as const)
    assert.match(memoriesAccessFeedback(error), expected);
  assert.ok(!memoriesAccessFeedback(Error("secret-account-data")).includes("secret-account-data"));
});

test("Memories header has an explicit Settings parent, independent of browser history", () => {
  const layout = readFileSync("src/routes/_authenticated/route.tsx", "utf8");
  assert.match(
    layout,
    /<AppPageHeader backTo=\{pathname\.replace\(\/\\\/\$\/, ""\) === "\/memories" \? "\/settings" : "\/"\}/,
  );
  const page = readFileSync("src/routes/_authenticated/memories.tsx", "utf8");
  assert.ok(page.includes('to="/settings"'));
});

test("consent is constrained to safe viewport space and retains focusable scrolling and close", () => {
  const source = readFileSync("src/components/JourneyMemoriesSettings.tsx", "utf8");
  for (const part of [
    "safe-area-inset-top",
    "safe-area-inset-bottom",
    "safe-area-inset-left",
    "safe-area-inset-right",
    "100dvh",
    "rounded-3xl",
    "overflow-y-auto overscroll-contain",
    "onCloseAutoFocus",
    "tabIndex={0}",
  ])
    assert.ok(source.includes(part), part);
  assert.ok(!source.includes("showCloseButton={false}"));
});
