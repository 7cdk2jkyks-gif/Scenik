import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  initialPlannerDefaults,
  loadPlannerDefaults,
  onboardingPlannerDefaults,
} from "./planner-defaults";
import { clearPlannerSession, readPlannerSession, writePlannerSession } from "./planner-session";
import { restoredPlannerState } from "./last-plan-presentation";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const defaults = onboardingPlannerDefaults({
  preferredMoods: ["Peaceful", "Curious"],
  preferredThemes: ["Forest", "Historic"],
  preferredExtraTime: 45,
});
const account = { ownerId: A, defaults };

describe("owner-bound planner defaults", () => {
  test("preserves all canonical mood/theme selections and requested allowance", () => {
    expect(initialPlannerDefaults({ ownerId: A, account })).toEqual({
      moods: ["Peaceful", "Curious"],
      themes: ["Forest", "Historic"],
      discover: null,
      foodSubtype: null,
      requestedExtraMinutes: 45,
    });
  });
  test("missing/invalid fields fall back safely; malformed legacy values are discarded", () => {
    expect(onboardingPlannerDefaults(null)).toEqual({
      moods: [],
      themes: [],
      discover: null,
      foodSubtype: null,
      requestedExtraMinutes: 30,
    });
    expect(
      onboardingPlannerDefaults({
        preferredMoods: [null, 1, "unsupported", "Relaxed", "Relaxed"],
        preferredThemes: ["Heritage", "Coastal", {}],
        preferredExtraTime: 999,
        measuredExtraTimeSeconds: 600,
      }),
    ).toEqual({
      moods: [],
      themes: ["Coastal"],
      discover: null,
      foodSubtype: null,
      requestedExtraMinutes: 30,
    });
    expect(initialPlannerDefaults({ ownerId: A, account: { ownerId: A, defaults: null } })).toEqual(
      onboardingPlannerDefaults(null),
    );
  });
  test("explicit same-session state including cleared selections/zero allowance wins", async () => {
    const session = { moods: [], themes: [], requestedExtraMinutes: 0 };
    expect(initialPlannerDefaults({ ownerId: A, session, account })).toBe(session);
    let reads = 0;
    expect(
      await loadPlannerDefaults({
        ownerId: A,
        hasSession: true,
        signal: new AbortController().signal,
        readAccount: async () => {
          reads++;
          return account;
        },
      }),
    ).toBeNull();
    expect(reads).toBe(0);
  });
  test("restored/generated journey controls beat account defaults and never use measured time", () => {
    const restored = restoredPlannerState({
      mood: "Joyful",
      theme: "Coastal",
      extra_minutes: 60,
      measuredExtraTimeSeconds: 600,
    });
    expect(initialPlannerDefaults({ ownerId: A, session: restored, account })).toEqual(restored);
    expect(restored.requestedExtraMinutes).toBe(60);
    clearPlannerSession();
    writePlannerSession({
      ownerId: A,
      planner: { ...restored, start: "A", end: "B", stops: [] },
      result: { title: "Existing journey" },
      routeSummary: null,
    });
    const snapshot = readPlannerSession(A);
    expect(
      initialPlannerDefaults({ ownerId: A, session: snapshot?.planner, account }).moods,
    ).toEqual(["Joyful"]);
    expect(snapshot?.result).toEqual({ title: "Existing journey" });
    clearPlannerSession();
  });
  test("wrong-owner/aborted late responses are rejected and failures are neutral", async () => {
    expect(initialPlannerDefaults({ ownerId: B, account })).toEqual(
      onboardingPlannerDefaults(null),
    );
    expect(
      await loadPlannerDefaults({
        ownerId: B,
        hasSession: false,
        signal: new AbortController().signal,
        readAccount: async () => account,
      }),
    ).toBeNull();
    const controller = new AbortController();
    expect(
      await loadPlannerDefaults({
        ownerId: A,
        hasSession: false,
        signal: controller.signal,
        readAccount: async () => {
          controller.abort();
          return account;
        },
      }),
    ).toBeNull();
    expect(
      await loadPlannerDefaults({
        ownerId: A,
        hasSession: false,
        signal: new AbortController().signal,
        readAccount: async () => {
          throw new Error("unavailable");
        },
      }),
    ).toBeNull();
  });
  test("A to B and logout clear scoped state; a new session can read defaults again", async () => {
    clearPlannerSession();
    writePlannerSession({
      ownerId: A,
      planner: { ...defaults, start: "A", end: "B", stops: [] },
      result: null,
      routeSummary: null,
    });
    expect(readPlannerSession(B)).toBeNull();
    expect(readPlannerSession(A)).toBeNull();
    const b = {
      ownerId: B,
      defaults: onboardingPlannerDefaults({
        preferredMoods: ["Adventurous"],
        preferredThemes: ["Coastal"],
        preferredExtraTime: 60,
      }),
    };
    expect(
      await loadPlannerDefaults({
        ownerId: B,
        hasSession: false,
        signal: new AbortController().signal,
        readAccount: async () => b,
      }),
    ).toEqual(b);
    writePlannerSession({
      ownerId: B,
      planner: { ...b.defaults, start: "", end: "", stops: [] },
      result: null,
      routeSummary: null,
    });
    clearPlannerSession(B);
    expect(readPlannerSession(B)).toBeNull();
    expect(
      await loadPlannerDefaults({
        ownerId: B,
        hasSession: false,
        signal: new AbortController().signal,
        readAccount: async () => b,
      }),
    ).toEqual(b);
  });
  test("default loading only reads account data; does not generate or call providers", async () => {
    let reads = 0;
    expect(
      await loadPlannerDefaults({
        ownerId: A,
        hasSession: false,
        signal: new AbortController().signal,
        readAccount: async () => {
          reads++;
          return account;
        },
      }),
    ).toEqual(account);
    expect(reads).toBe(1);
    const source = readFileSync(new URL("./planner-defaults.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(
      /fetch\(|planScenicRoute|computeDirections|searchNearbyScenicPlaces|localStorage|sessionStorage/,
    );
    const planner = readFileSync(
      new URL("../routes/_authenticated/plan.tsx", import.meta.url),
      "utf8",
    );
    expect(planner).toContain("key={user.id}");
    expect(planner).toContain("plannerSessionRevision(authenticatedUserId) !== hydrationRevision");
  });
});
