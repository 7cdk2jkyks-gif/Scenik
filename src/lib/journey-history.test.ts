import { describe, expect, test } from "bun:test";
import {
  generateAndRecordJourney,
  persistJourneyTransitionWithRetry,
  type GeneratedJourneyHistory,
} from "./journey-history";
import {
  persistGeneratedJourney,
  persistJourneyTransition,
  type JourneyHistoryRpcClient,
} from "./journey-history.server";

const planner: GeneratedJourneyHistory = {
  id: "11111111-1111-4111-8111-111111111111",
  mode: "planner",
  mood: "Peaceful",
  theme: "Forest",
  requestedExtraMinutes: 30,
  requestedDriveMinutes: null,
  plannedDistanceM: 42_000,
  plannedDurationS: 3_600,
  measuredExtraSeconds: 900,
  destinationPlaceId: null,
  destinationRegionCode: null,
  discoveryCountPresented: 3,
  discoveryCountEncountered: null,
  communitySourceRouteId: null,
};

function fakeRpcClient(
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: null; error: null }>,
): JourneyHistoryRpcClient {
  return { rpc } as unknown as JourneyHistoryRpcClient;
}

describe("journey history lifecycle", () => {
  test("failed generation records no journey", async () => {
    let writes = 0;
    await expect(
      generateAndRecordJourney({
        generate: async () => {
          throw new Error("provider failed");
        },
        record: async () => void (writes += 1),
      }),
    ).rejects.toThrow("provider failed");
    expect(writes).toBe(0);
  });

  test("successful generation records exactly once", async () => {
    const records: unknown[] = [];
    await expect(
      generateAndRecordJourney({
        generate: async () => ({ route: "valid" }),
        record: async (result) => void records.push(result),
      }),
    ).resolves.toEqual({ route: "valid" });
    expect(records).toEqual([{ route: "valid" }]);
  });

  test("database idempotency key makes a repeated record safe", async () => {
    const ids = new Set<string>();
    const client = fakeRpcClient(async (_name, args) => {
      ids.add(String(args.p_id));
      return { data: null, error: null };
    });
    await persistGeneratedJourney(client, "owner-a", planner);
    await persistGeneratedJourney(client, "owner-a", planner);
    expect(ids).toEqual(new Set([planner.id]));
  });

  test("planner, future Surprise and Community fields reach the owner-only RPC", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const client = fakeRpcClient(async (_name, args) => {
      calls.push(args);
      return { data: null, error: null };
    });
    await persistGeneratedJourney(client, "owner-a", planner);
    await persistGeneratedJourney(client, "owner-a", {
      ...planner,
      id: "22222222-2222-4222-8222-222222222222",
      mode: "surprise",
      requestedExtraMinutes: null,
      requestedDriveMinutes: 60,
      destinationPlaceId: "provider-place-id",
      destinationRegionCode: "GB-ENG",
    });
    await persistGeneratedJourney(client, "owner-a", {
      ...planner,
      id: "33333333-3333-4333-8333-333333333333",
      mode: "community",
      requestedExtraMinutes: null,
      communitySourceRouteId: "44444444-4444-4444-8444-444444444444",
    });
    expect(calls[0].p_requested_extra_minutes).toBe(30);
    expect(calls[1].p_destination_place_id).toBe("provider-place-id");
    expect(calls[2].p_community_source_route_id).toBe("44444444-4444-4444-8444-444444444444");
    expect(calls.every((call) => call.p_user_id === "owner-a")).toBe(true);
  });

  test("start/completion transitions retry safely without inventing discoveries", async () => {
    const calls: Array<Record<string, unknown>> = [];
    let failures = 1;
    const persist = async (transition: {
      id: string;
      transition: "started" | "completed" | "saved";
      discoveryCountEncountered: number | null;
      plannedDistanceM: number | null;
      plannedDurationS: number | null;
      measuredExtraSeconds: number | null;
      discoveryCountPresented: number | null;
    }) => {
      if (failures-- > 0) throw new Error("temporary");
      calls.push(transition);
    };
    await persistJourneyTransitionWithRetry({
      id: planner.id,
      transition: "started",
      plannedDistanceM: 43_000,
      plannedDurationS: 3_700,
      measuredExtraSeconds: 1_000,
      discoveryCountPresented: 4,
      persist,
    });
    await persistJourneyTransitionWithRetry({
      id: planner.id,
      transition: "completed",
      discoveryCountEncountered: null,
      persist,
    });
    expect(calls).toEqual([
      {
        id: planner.id,
        transition: "started",
        discoveryCountEncountered: null,
        plannedDistanceM: 43_000,
        plannedDurationS: 3_700,
        measuredExtraSeconds: 1_000,
        discoveryCountPresented: 4,
      },
      {
        id: planner.id,
        transition: "completed",
        completedScenicScore: null,
        measuredNavigationSeconds: null,
        discoveryCountEncountered: null,
        plannedDistanceM: null,
        plannedDurationS: null,
        measuredExtraSeconds: null,
        discoveryCountPresented: null,
      },
    ]);
  });

  test("save transition uses only an opaque journey id", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    await persistJourneyTransition(
      fakeRpcClient(async (name, args) => {
        calls.push({ name, args });
        return { data: null, error: null };
      }),
      { id: planner.id, verifiedUserId: "owner-a", transition: "saved" },
    );
    expect(calls).toEqual([
      {
        name: "transition_journey_history",
        args: {
          p_id: planner.id,
          p_user_id: "owner-a",
          p_transition: "saved",
          p_discovery_count_encountered: null,
          p_planned_distance_m: null,
          p_planned_duration_s: null,
          p_measured_extra_seconds: null,
          p_discovery_count_presented: null,
        },
      },
    ]);
  });
});

test("history preserves multi-selection intent and unresolved Surprise categories separately from resolved route labels", async () => {
  const calls: Record<string, unknown>[] = [];
  const client = fakeRpcClient(async (_name, args) => {
    calls.push(args);
    return { data: null, error: null };
  });
  const preferences = {
    moods: ["Peaceful", "Curious"],
    themes: ["Forest", "Coastal"],
    discover: "Food & drink",
    foodSubtype: "Country pub",
  } as const;
  await persistGeneratedJourney(client, "owner-a", {
    ...planner,
    preferences: { ...preferences, moods: [...preferences.moods], themes: [...preferences.themes] },
  });
  expect(calls[0].p_preferences).toEqual(preferences);
  const automatic = { moods: [], themes: [], discover: null, foodSubtype: null };
  await persistGeneratedJourney(client, "owner-a", {
    ...planner,
    mode: "surprise",
    preferences: automatic,
  });
  expect(calls[1].p_preferences).toEqual(automatic);
  expect(calls[1].p_mood).toBe("Peaceful");
});

test("completion persists genuine metrics atomically and retries retain the same sample", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let attempt = 0;
  await persistJourneyTransitionWithRetry({
    id: planner.id,
    transition: "completed",
    completedScenicScore: 82,
    measuredNavigationSeconds: 1260,
    persist: async (input) => {
      await persistJourneyTransition(
        fakeRpcClient(async (name, args) => {
          calls.push({ name, args });
          if (attempt++ === 0) throw Error("temporary");
          return { data: null, error: null };
        }),
        { ...input, verifiedUserId: "owner-a" },
      );
    },
  });
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0]).toEqual({
    name: "complete_journey_memory",
    args: {
      p_id: planner.id,
      p_user_id: "owner-a",
      p_discovery_count_encountered: null,
      p_completed_scenic_score: 82,
      p_measured_navigation_seconds: 1260,
    },
  });
});
test("missing completion metrics stay null rather than using planned duration", async () => {
  await persistJourneyTransition(
    fakeRpcClient(async (name, args) => {
      expect(name).toBe("complete_journey_memory");
      expect(args.p_completed_scenic_score).toBeNull();
      expect(args.p_measured_navigation_seconds).toBeNull();
      expect(args).not.toHaveProperty("p_planned_duration_s");
      return { data: null, error: null };
    }),
    { id: planner.id, verifiedUserId: "owner-a", transition: "completed", plannedDurationS: 999 },
  );
});
