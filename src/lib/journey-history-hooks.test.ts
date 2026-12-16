import { describe, expect, test } from "bun:test";

const routeFunctions = await Bun.file(new URL("./routes.functions.ts", import.meta.url)).text();
const planner = await Bun.file(
  new URL("../routes/_authenticated/plan.tsx", import.meta.url),
).text();

describe("canonical journey history hooks", () => {
  test("generation records only after provider generation resolves", () => {
    expect(routeFunctions).toContain("generateAndRecordJourney");
    expect(routeFunctions.indexOf("executeProductionRouteGeneration")).toBeLessThan(
      routeFunctions.indexOf("persistGeneratedJourney(supabaseAdmin"),
    );
  });

  test("navigation start and verified arrival own their transitions", () => {
    const start = planner.indexOf('transition: "started"');
    const begin = planner.indexOf("beginNavigationSession", start);
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(begin);

    const verified = planner.indexOf("if (!next.completed) return");
    const completed = planner.indexOf('transition: "completed"', verified);
    expect(verified).toBeGreaterThan(0);
    expect(completed).toBeGreaterThan(verified);
    expect(planner.slice(completed, completed + 300)).toContain("discoveryCountEncountered: null");
  });

  test("explicit save carries the canonical journey id and invokes saved transition", () => {
    expect(planner).toContain("journey_history_id: result.journey_history_id");
    expect(routeFunctions).toContain('transition: "saved"');
  });
});
