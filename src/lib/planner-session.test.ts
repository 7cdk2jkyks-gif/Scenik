import { afterEach, describe, expect, test } from "bun:test";
import {
  clearPlannerSession,
  plannerSessionRevision,
  readPlannerSession,
  writePlannerSession,
} from "./planner-session";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const planner = {
  start: " Oxford ",
  end: "Bath",
  stops: ["Blenheim Palace"],
  moods: ["Romantic"],
  themes: ["Historic"],
  requestedExtraMinutes: 30,
};

afterEach(() => clearPlannerSession());

describe("same-session planner state", () => {
  test("restores canonical pre-generation controls without executing work", () => {
    writePlannerSession({ ownerId: A, planner, result: null, routeSummary: null });
    expect(readPlannerSession(A)?.planner).toEqual({
      ...planner,
      start: "Oxford",
      discover: null,
      foodSubtype: null,
    });
    expect(readPlannerSession(A)?.result).toBeNull();
  });

  test("keeps a generated presentation and its summary together", () => {
    const result = { title: "Heritage Run" };
    writePlannerSession({
      ownerId: A,
      planner,
      result,
      routeSummary: { distance: "70 mi", duration: "2 hr", steps: [{ instruction: "Go" }] },
    });
    expect(readPlannerSession<typeof result>(A)?.result).toEqual(result);
    expect(readPlannerSession(A)?.routeSummary?.duration).toBe("2 hr");
  });

  test("account transition and logout fail closed", () => {
    writePlannerSession({ ownerId: A, planner, result: { private: "A" }, routeSummary: null });
    expect(readPlannerSession(B)).toBeNull();
    expect(readPlannerSession(A)).toBeNull();
    writePlannerSession({ ownerId: B, planner, result: { private: "B" }, routeSummary: null });
    clearPlannerSession(B);
    expect(readPlannerSession(B)).toBeNull();
  });

  test("malformed owners cannot read, write, or clear another owner", () => {
    writePlannerSession({ ownerId: A, planner, result: null, routeSummary: null });
    const before = plannerSessionRevision(A);
    writePlannerSession({
      ownerId: "not-an-owner",
      planner,
      result: { bad: true },
      routeSummary: null,
    });
    clearPlannerSession("not-an-owner");
    expect(plannerSessionRevision(A)).toBe(before);
    expect(readPlannerSession(A)?.result).toBeNull();
  });

  test("a late durable restore cannot replace a newer edit revision", () => {
    writePlannerSession({ ownerId: A, planner, result: null, routeSummary: null });
    const hydrationRevision = plannerSessionRevision(A);
    writePlannerSession({
      ownerId: A,
      planner: { ...planner, end: "Bristol" },
      result: null,
      routeSummary: null,
    });
    expect(plannerSessionRevision(A)).not.toBe(hydrationRevision);
    expect(readPlannerSession(A)?.planner.end).toBe("Bristol");
  });
});

test("Discover and food subtype survive session navigation and clear when changed", () => {
  writePlannerSession({
    ownerId: A,
    planner: { ...planner, discover: "Food & drink", foodSubtype: "Country pub" },
    result: null,
    routeSummary: null,
  });
  expect(readPlannerSession(A)?.planner.foodSubtype).toBe("Country pub");
  writePlannerSession({
    ownerId: A,
    planner: { ...planner, discover: "Wildlife", foodSubtype: "Country pub" },
    result: null,
    routeSummary: null,
  });
  expect(readPlannerSession(A)?.planner.discover).toBe("Wildlife");
  expect(readPlannerSession(A)?.planner.foodSubtype).toBeNull();
});
