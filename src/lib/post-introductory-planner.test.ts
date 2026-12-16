import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  clearPlannerSession,
  readPlannerSession,
  startNewPlannerDraft,
  writePlannerSession,
} from "./planner-session";
import {
  armPlannerContinuation,
  consumePlannerContinuation,
  postponePlannerContinuation,
  readPlannerContinuation,
  savePlannerContinuation,
} from "./planner-continuation";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const draft = {
  start: "Bath",
  end: "Oxford",
  stops: [],
  moods: ["Curious"],
  themes: ["Forest"],
  requestedExtraMinutes: 75,
};
afterEach(() => clearPlannerSession());

test("Start Over clears result and armed continuation without mutating the persisted journey", () => {
  const original = Object.freeze({ journey_history_id: "original", generatedAt: "2026-10-03" });
  writePlannerSession({
    ownerId: owner,
    planner: draft,
    result: original,
    routeSummary: { distance: "10 km", duration: "1 hour", steps: [] },
  });
  savePlannerContinuation(owner, draft);
  armPlannerContinuation(owner);
  startNewPlannerDraft(owner);
  expect(readPlannerSession(owner)?.result).toBeNull();
  expect(readPlannerSession(owner)?.routeSummary).toBeNull();
  expect(readPlannerSession(owner)?.planner.end).toBe("Oxford");
  expect(readPlannerContinuation(owner)).toBeNull();
  expect(consumePlannerContinuation(owner)).toBeNull();
  expect(original.journey_history_id).toBe("original");
});

test("blocked new draft survives paywall dismissal without arming a second generation", () => {
  writePlannerSession({
    ownerId: owner,
    planner: draft,
    result: { old: true },
    routeSummary: null,
  });
  startNewPlannerDraft(owner);
  const next = { ...draft, end: "Bristol" };
  writePlannerSession({ ownerId: owner, planner: next, result: null, routeSummary: null });
  savePlannerContinuation(owner, next);
  postponePlannerContinuation(owner);
  expect(readPlannerSession(owner)?.result).toBeNull();
  expect(readPlannerSession(owner)?.planner.end).toBe("Bristol");
  expect(readPlannerContinuation(owner)?.planner.end).toBe("Bristol");
  expect(consumePlannerContinuation(owner)).toBeNull();
});

test("introductory restore requires explicit reopen and Start Over consumes that URL", () => {
  const source = readFileSync(
    new URL("../routes/_authenticated/plan.tsx", import.meta.url),
    "utf8",
  );
  const effect = source.slice(
    source.indexOf("const introductoryResumeAttempted"),
    source.indexOf("const voicePreferenceQuery"),
  );
  expect(effect).toContain("if (!reopenIncluded)");
  expect(source).toContain("startNewPlannerDraft(authenticatedUserId)");
  expect(source).toContain('navigate({ to: "/plan", search: {}, replace: true })');
  const home = readFileSync(
    new URL("../components/IntroductoryJourney.tsx", import.meta.url),
    "utf8",
  );
  expect(home).toContain("search: { included: true }");
});
