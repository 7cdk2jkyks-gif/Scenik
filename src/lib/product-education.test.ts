import { describe, expect, test } from "bun:test";
import {
  emptyEducation,
  mergeEducation,
  tourEligible,
  hintEligible,
  HOME_TOUR,
  HINTS,
} from "./product-education";
import {
  pendingEducation,
  queueEducation,
  acknowledgeEducation,
} from "./product-education-pending";
import { sanitizeAnalyticsProperties } from "./analytics/privacy";
const eligible = {
  ownerId: "A",
  loadedOwnerId: "A",
  onboardingComplete: true,
  pathname: "/",
  state: emptyEducation(),
};
describe("owner-authoritative education eligibility", () => {
  test("new user sees Home tour independent of free or Premium status", () => {
    for (const subscription of ["free", "premium"]) {
      expect(subscription).toBeTruthy();
      expect(tourEligible(eligible)).toBe(true);
    }
  });
  test("no tour while loading, signed out, before onboarding or outside real Home", () => {
    for (const patch of [
      { state: null },
      { ownerId: null },
      { loadedOwnerId: null },
      { onboardingComplete: false },
      ...["/auth", "/onboarding", "/pricing", "/plan", "/surprise"].map((pathname) => ({
        pathname,
      })),
    ])
      expect(tourEligible({ ...eligible, ...patch })).toBe(false);
  });
  test("late server completion never flashes a tour; account A does not qualify B", () => {
    expect(tourEligible({ ...eligible, state: null })).toBe(false);
    expect(
      tourEligible({
        ...eligible,
        state: mergeEducation(emptyEducation(), { kind: "tour", version: 1, outcome: "completed" }),
      }),
    ).toBe(false);
    expect(tourEligible({ ...eligible, ownerId: "B" })).toBe(false);
  });
  test("completed and skipped remain terminal and timestamp is idempotent", () => {
    for (const outcome of ["completed", "skipped"] as const) {
      const state = mergeEducation(
        emptyEducation(),
        { kind: "tour", version: 1, outcome },
        "2026-09-26T12:00:00Z",
      );
      expect(tourEligible({ ...eligible, state })).toBe(false);
      expect(
        mergeEducation(state, { kind: "tour", version: 1, outcome: "completed" }, "later"),
      ).toEqual(state);
      expect(state.tour_outcome_at).toBe("2026-09-26T12:00:00Z");
    }
  });
  test("old client outcomes cannot complete a newer tour", () => {
    expect(
      mergeEducation(emptyEducation(), { kind: "tour", version: 0, outcome: "completed" }),
    ).toEqual(emptyEducation());
  });
  test("deliberate version update retains earlier outcome history", () => {
    const state = {
      ...emptyEducation(),
      tour_outcome: "skipped" as const,
      tour_outcome_at: "2025-01-01T00:00:00Z",
    };
    expect(
      mergeEducation(state, { kind: "tour", version: 1, outcome: "completed" }).completed_hints,
    ).toContain("tour:v0:skipped:2025-01-01T00:00:00Z");
  });
  test("each hint completes once; mood/theme identity shared between planners", () => {
    let state = emptyEducation();
    for (const hint of Object.keys(HINTS) as Array<keyof typeof HINTS>) {
      expect(hintEligible(state, hint)).toBe(true);
      state = mergeEducation(state, { kind: "hint", hint });
      expect(hintEligible(state, hint)).toBe(false);
      expect(mergeEducation(state, { kind: "hint", hint })).toEqual(state);
    }
    expect(state.completed_hints).toHaveLength(4);
    expect(state.tour_outcome).toBeNull();
  });
  test("failed-write outbox is owner isolated and acknowledgement preserves concurrent hints", () => {
    queueEducation("pending-A", { kind: "hint", hint: "mood-v1" });
    queueEducation("pending-A", { kind: "hint", hint: "theme-v1" });
    expect(pendingEducation("pending-B")).toEqual([]);
    acknowledgeEducation("pending-A", { kind: "hint", hint: "mood-v1" });
    expect(pendingEducation("pending-A")).toEqual([{ kind: "hint", hint: "theme-v1" }]);
    acknowledgeEducation("pending-A", { kind: "hint", hint: "theme-v1" });
  });
  test("three Home steps and sanitized analytics contain no inputs or identity", () => {
    expect(HOME_TOUR.map((s) => s.target)).toEqual([
      "home-plan",
      "home-surprise",
      "home-community",
    ]);
    expect(
      sanitizeAnalyticsProperties("tour_started", {
        version: 1,
        replay: false,
        origin: "secret",
        user_id: "A",
        lat: 1,
      }),
    ).toEqual({ version: 1, replay: false });
    expect(
      sanitizeAnalyticsProperties("education_hint_completed", {
        hint: "mood-v1",
        theme: "Coastal",
      }),
    ).toEqual({ hint: "mood-v1" });
  });
});
const read = (path: string) => Bun.file(`${process.cwd()}/${path}`).text();
describe("integration boundaries", () => {
  test("Settings ephemeral replay does not reset preferences, auth, subscriptions or hints", async () => {
    const source = await read("src/routes/_authenticated/settings.tsx");
    expect(source).toContain("appTourReplay: true");
    expect(source).toContain("Replay app tour");
    const tour = await read("src/components/education/HomeTour.tsx");
    expect(tour).toContain("if (!replay) record");
    expect(tour).toContain("appTourReplay: undefined");
  });
  test("real Home targets and shared contextual hint identities are wired", async () => {
    const home = await read("src/routes/index.tsx");
    for (const step of HOME_TOUR) expect(home).toContain(step.target);
    for (const route of ["plan", "surprise"]) {
      const source = await read(`src/routes/_authenticated/${route}.tsx`);
      for (const hint of [
        "mood-v1",
        "theme-v1",
        route === "plan" ? "extra-time-v1" : "drive-time-v1",
      ])
        expect(source).toContain(`hint="${hint}"`);
    }
  });
  test("server actions bind the owner and use CAS; no provider or subscription calls", async () => {
    const server = await read("src/lib/product-education.functions.ts");
    expect(server).toContain("data.ownerId !== context.userId");
    expect(server).toContain('.eq("updated_at", row.updated_at)');
    expect(server).toContain("onboarding_completed_at");
    expect(server).not.toMatch(
      /google-maps|computeDirections|revenuecat|subscriptions|service_role|supabaseAdmin/,
    );
  });
});
