import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { completedJourneyMetrics } from "./completed-journey-metrics";
const read = (file: string) => readFileSync(file, "utf8");
test("completed memory metrics use measured session time and omit missing evidence", () => {
  assert.deepEqual(completedJourneyMetrics(81.6, 1000, 121000), {
    completedScenicScore: 82,
    measuredNavigationSeconds: 120,
  });
  assert.deepEqual(completedJourneyMetrics(NaN, null, 999999), {
    completedScenicScore: null,
    measuredNavigationSeconds: null,
  });
});
test("integration retains live navigation gates and excludes recovery postcards", () => {
  const plan = read("src/routes/_authenticated/plan.tsx");
  for (const guard of [
    "offlineActive ||",
    "const local = createBrowserSpeechBoundary();",
    "navigationSessionRef.current.current !== session",
    "!routeCompleted || recoveryDirections",
    "journeyImage.ownerId === authenticatedUserId",
    "observeArrival(arrivalRef.current, selectedRouteIdentity, progress)",
  ])
    assert.ok(plan.includes(guard), guard);
  assert.ok(plan.includes("<JourneyMemoryCompletionPrompt onCreate={shareJourney}"));
  assert.ok(!plan.includes("createNavigationNetwork"));
  assert.ok(!read("src/routes/_authenticated/memories.tsx").includes("acceptanceReplay"));
});
test("native integration uses original bridge and unchanged public host without staging bypass", () => {
  const bridge = read("src/lib/journey-share-native.ts");
  assert.ok(bridge.includes('from "./journey-image-native"'));
  assert.ok(!bridge.includes("SecureJourneyStorage"));
  assert.ok(read("capacitor.config.ts").includes('url: "https://www.goscenik.com"'));
});
test("local photo cleanup precedes both account deletion paths and is awaited", () => {
  const settings = read("src/routes/_authenticated/settings.tsx");
  assert.match(settings, /await deleteMemories\(user.id\);\s*return await finishFn/);
  assert.match(settings, /await deleteMemories\(user.id\);\s*return deleteFn/);
});
