import { describe, expect, test } from "bun:test";
import { cachedPlannerState, restoredPlannerState } from "./last-plan-presentation";

describe("validated last-plan planner presentation", () => {
  test("restores a complete planner state as one deterministic publication", () => {
    const restored = restoredPlannerState({
      start: { address: "Legacy start" },
      end: { address: "Legacy end" },
      mood: "Reflective",
      theme: "Historic",
      extra_minutes: 15,
      measuredExtraTimeSeconds: 300,
      plannerState: {
        start: "Oxford",
        end: "York",
        stops: ["Blenheim", "Harrogate"],
        moods: ["peaceful", "HOSTILE"],
        themes: ["forest", "UNKNOWN"],
        requestedExtraMinutes: 30,
      },
    });

    expect(restored).toEqual({
      discover: null,
      foodSubtype: null,
      start: "Oxford",
      end: "York",
      stops: ["Blenheim", "Harrogate"],
      moods: ["Peaceful"],
      themes: ["Forest"],
      requestedExtraMinutes: 30,
    });
    expect(restored.requestedExtraMinutes).not.toBe(5);
  });

  test("legacy V1 plans restore available fields and safely default missing stops", () => {
    expect(
      restoredPlannerState({
        start: { address: "Start" },
        end: { address: "End" },
        mood: "Romantic, invalid",
        theme: "Lakes & Rivers, provider_type",
        extra_minutes: 45,
      }),
    ).toEqual({
      discover: null,
      foodSubtype: null,
      start: "Start",
      end: "End",
      stops: [],
      moods: ["Romantic"],
      themes: ["Lakes & rivers"],
      requestedExtraMinutes: 45,
    });
  });

  test("malformed controls fail neutral and never use measured extra time", () => {
    expect(
      restoredPlannerState({
        start: { address: 123 },
        end: {},
        mood: { provider: true },
        theme: ["Forest", { hostile: true }],
        extra_minutes: "malformed",
        measuredExtraTimeSeconds: 3_600,
      }),
    ).toEqual({
      discover: null,
      foodSubtype: null,
      start: "",
      end: "",
      stops: [],
      moods: [],
      themes: ["Forest"],
      requestedExtraMinutes: 0,
    });
  });

  test("new cache state normalizes values, preserves order and suppresses duplicate stops", () => {
    expect(
      cachedPlannerState({
        start: "  Oxford  ",
        end: "York",
        stops: ["Blenheim", " blenheim ", "Harrogate", "x"],
        moods: "calm, Peaceful",
        themes: ["historic", "bad"],
        requestedExtraMinutes: 30,
      }),
    ).toEqual({
      discover: null,
      foodSubtype: null,
      start: "Oxford",
      end: "York",
      stops: ["Blenheim", "Harrogate"],
      moods: ["Peaceful"],
      themes: ["Historic"],
      requestedExtraMinutes: 30,
    });
  });
});
