import { requireScenicDetour } from "./scenic-generation-outcome";
import { describe, expect, test } from "bun:test";
import {
  withIntroductoryJourney,
  introductoryNavigationAuthorized,
  readIntroductoryJourney,
  type IntroRpc,
} from "./introductory-journey.server";
import type { GeneratedJourneyHistory } from "./journey-history";

const history: GeneratedJourneyHistory = {
  id: "11111111-1111-4111-8111-111111111111",
  mode: "planner",
  mood: "Curious",
  theme: "Forest",
  requestedExtraMinutes: 20,
  requestedDriveMinutes: null,
  plannedDistanceM: 1000,
  plannedDurationS: 600,
  measuredExtraSeconds: 60,
  destinationPlaceId: null,
  destinationRegionCode: null,
  discoveryCountPresented: 1,
  discoveryCountEncountered: null,
  communitySourceRouteId: null,
};
const journey = {
  end: { lat: 51, lng: -1 },
  journey_history_id: history.id,
  directions: { distanceMeters: 1000, durationSeconds: 600 },
};
function fixture() {
  let state: "available" | "reserved" | "consumed" = "available";
  let request: unknown, hash: unknown, token: unknown;
  let providerCalls = 0;
  const calls: string[] = [];
  const client: IntroRpc = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push(name);
      if (name === "reserve_introductory_journey") {
        if (state === "consumed")
          return {
            data: {
              kind:
                request === args.p_request_id && hash === args.p_hash ? "replay" : "unavailable",
              journey,
            },
            error: null,
          };
        if (state === "reserved") return { data: { kind: "busy" }, error: null };
        state = "reserved";
        request = args.p_request_id;
        hash = args.p_hash;
        token = args.p_token;
        return { data: { kind: "reserved" }, error: null };
      }
      if (name === "complete_introductory_journey_with_device") {
        expect(state).toBe("reserved");
        expect(args.p_token).toBe(token);
        expect(args.p_history).toEqual(history);
        expect(args.p_journey).toEqual(journey);
        state = "consumed";
      }
      if (name === "release_introductory_journey" && state !== "consumed") state = "available";
      if (name === "read_introductory_journey")
        return {
          data:
            state === "consumed" && args.p_user_id === "owner" && args.p_journey_id === history.id
              ? journey
              : null,
          error: null,
        };
      return { data: null, error: null };
    },
  };
  const input = {
    client,
    userId: "owner",
    requestId: history.id,
    mode: "planner" as const,
    request: { extra: 20 },
    readPremium: async () => false,
    deviceCheck: {
      check: async () => ({
        verdict: "eligible" as const,
        classification: "unused" as const,
        envelope: "encrypted-test-token",
      }),
      reconcile: async () => {},
    },
    generate: async (
      record: (history: GeneratedJourneyHistory) => Promise<void>,
      introductory: boolean,
    ) => {
      expect(introductory).toBe(true);
      expect(state).toBe("reserved");
      providerCalls++;
      await record(history);
      return journey;
    },
  };
  return { input, calls, state: () => state, providerCalls: () => providerCalls };
}
describe("one shared introductory journey orchestration", () => {
  for (const mode of ["planner", "surprise"] as const)
    test(`${mode} reserves before full generation and consumes after persistence`, async () => {
      const f = fixture();
      expect(await withIntroductoryJourney({ ...f.input, mode })).toEqual(journey);
      expect(f.state()).toBe("consumed");
      expect(f.calls).toEqual([
        "reserve_introductory_journey",
        "complete_introductory_journey_with_device",
      ]);
    });
  for (const reason of ["PROVIDER_FAILURE", "NO_QUALIFYING_ROUTE", "VALIDATION_FAILED"])
    test(`${reason} releases without consumption`, async () => {
      const f = fixture();
      await expect(
        withIntroductoryJourney({
          ...f.input,
          generate: async () => {
            throw new Error(reason);
          },
        }),
      ).rejects.toThrow(reason);
      expect(f.state()).toBe("available");
      expect(f.calls).not.toContain("complete_introductory_journey_with_device");
      await withIntroductoryJourney(f.input);
      expect(f.state()).toBe("consumed");
    });
  for (const invalid of ["baseline", "zero-duration", "invalid-distance"] as const)
    test(`${invalid} releases the introductory reservation without redemption`, async () => {
      const f = fixture();
      let deviceWrites = 0;
      await expect(
        withIntroductoryJourney({
          ...f.input,
          deviceCheck: {
            ...f.input.deviceCheck,
            reconcile: async () => {
              deviceWrites++;
            },
          },
          generate: async (record) => {
            await record({
              ...history,
              plannedDurationS: invalid === "zero-duration" ? 0 : history.plannedDurationS,
              plannedDistanceM:
                invalid === "invalid-distance" ? Number.NaN : history.plannedDistanceM,
            });
            return {
              ...journey,
              timeTargetOutcome: invalid === "baseline" ? "BASELINE_FALLBACK" : "TARGET_MET",
            };
          },
        }),
      ).rejects.toThrow("NO_QUALIFYING_SCENIC_ROUTE");
      expect(f.state()).toBe("available");
      expect(f.calls).not.toContain("complete_introductory_journey_with_device");
      expect(deviceWrites).toBe(0);
      await withIntroductoryJourney(f.input);
      expect(f.state()).toBe("consumed");
    });
  test("missing successful history cannot consume", async () => {
    const f = fixture();
    await expect(
      withIntroductoryJourney({ ...f.input, generate: async () => journey }),
    ).rejects.toThrow("JOURNEY_HISTORY_WRITE_FAILED");
    expect(f.state()).toBe("available");
  });
  test("cancel before success releases; pre-cancel never reserves", async () => {
    const f = fixture(),
      controller = new AbortController();
    await expect(
      withIntroductoryJourney({
        ...f.input,
        signal: controller.signal,
        generate: async (record) => {
          await record(history);
          controller.abort();
          return journey;
        },
      }),
    ).rejects.toThrow();
    expect(f.state()).toBe("available");
    const count = f.calls.length;
    await expect(
      withIntroductoryJourney({ ...f.input, signal: controller.signal }),
    ).rejects.toThrow();
    expect(f.calls.length).toBe(count);
  });
  test("concurrent Plan/Surprise requests share reservation and only one provider run", async () => {
    const f = fixture();
    const results = await Promise.allSettled([
      withIntroductoryJourney(f.input),
      withIntroductoryJourney({ ...f.input, mode: "surprise", requestId: "other" }),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(f.providerCalls()).toBe(1);
  });
  test("replay after clearing client state returns persisted result without provider work", async () => {
    const f = fixture();
    await withIntroductoryJourney(f.input);
    expect(await withIntroductoryJourney({ ...f.input })).toEqual(journey);
    expect(f.providerCalls()).toBe(1);
    await expect(withIntroductoryJourney({ ...f.input, requestId: "new" })).rejects.toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
    await expect(withIntroductoryJourney({ ...f.input, request: { extra: 30 } })).rejects.toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
  });
  test("same journey resumes only for its authenticated owner", async () => {
    const f = fixture();
    await withIntroductoryJourney(f.input);
    expect(await readIntroductoryJourney(f.input.client, "owner", history.id)).toMatchObject(
      journey,
    );
    expect(await readIntroductoryJourney(f.input.client, "other", history.id)).toBeNull();
  });
  test("subscriber uses existing history persistence and never claims allowance", async () => {
    const f = fixture();
    await withIntroductoryJourney({
      ...f.input,
      readPremium: async () => true,
      generate: async (record, introductory) => {
        expect(introductory).toBe(false);
        await record(history);
        return journey;
      },
    });
    expect(f.calls).toEqual(["record_generated_journey"]);
    expect(f.state()).toBe("available");
  });
  test("subscription lookup failure fails closed before providers or reservation", async () => {
    const f = fixture();
    await expect(
      withIntroductoryJourney({
        ...f.input,
        readPremium: async () => {
          throw new Error("JOURNEY_ACCESS_UNAVAILABLE");
        },
      }),
    ).rejects.toThrow("JOURNEY_ACCESS_UNAVAILABLE");
    expect(f.calls).toEqual([]);
    expect(f.providerCalls()).toBe(0);
  });
  test("verified redeemed signal denies; trusted prior-verification fallback preserves account controls", async () => {
    const f = fixture();
    await expect(
      withIntroductoryJourney({
        ...f.input,
        deviceCheck: {
          check: async () => ({ verdict: "redeemed", classification: "unused", envelope: null }),
          reconcile: async () => {},
        },
      }),
    ).rejects.toThrow("SCENIK_SUBSCRIPTION_REQUIRED");
    expect(f.providerCalls()).toBe(0);
    expect(f.state()).toBe("available");
    await withIntroductoryJourney({
      ...f.input,
      deviceCheck: {
        check: async () => ({ verdict: "eligible", classification: "unknown", envelope: null }),
        reconcile: async () => {},
      },
    });
    expect(f.providerCalls()).toBe(1);
  });
  test("database errors fail closed before provider work", async () => {
    const f = fixture();
    await expect(
      withIntroductoryJourney({
        ...f.input,
        client: { rpc: async () => ({ data: null, error: { code: "unavailable" } }) },
      }),
    ).rejects.toThrow("JOURNEY_ACCESS_UNAVAILABLE");
    expect(f.providerCalls()).toBe(0);
  });
});

test("introductory navigation and recovery allow only the same owned journey/destination", async () => {
  const f = fixture();
  await withIntroductoryJourney(f.input);
  const access = { client: f.input.client, userId: "owner", journeyId: history.id };
  expect(await introductoryNavigationAuthorized(access)).toBe(true);
  expect(await introductoryNavigationAuthorized({ ...access, destination: journey.end })).toBe(
    true,
  );
  expect(
    await introductoryNavigationAuthorized({ ...access, destination: { lat: 52, lng: -1 } }),
  ).toBe(false);
  expect(await introductoryNavigationAuthorized({ ...access, userId: "other" })).toBe(false);
  expect(await introductoryNavigationAuthorized({ ...access, journeyId: undefined })).toBe(false);
  expect(f.providerCalls()).toBe(1);
});

test("lost completion response cannot undo a committed journey, and retry replays without spend", async () => {
  const f = fixture();
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const result = await (
        f.input.client as {
          rpc(
            name: string,
            args: Record<string, unknown>,
          ): PromiseLike<{ data: unknown; error: unknown }>;
        }
      ).rpc(name, args);
      if (name === "complete_introductory_journey_with_device")
        throw new Error("NETWORK_OUTCOME_UNKNOWN");
      return result;
    },
  };
  await expect(withIntroductoryJourney({ ...f.input, client })).rejects.toThrow(
    "NETWORK_OUTCOME_UNKNOWN",
  );
  expect(f.state()).toBe("consumed");
  expect(await withIntroductoryJourney(f.input)).toEqual(journey);
  expect(f.providerCalls()).toBe(1);
});

test("web cannot reserve a new free generation; premium bypass and saved replay remain available", async () => {
  const f = fixture();
  await expect(withIntroductoryJourney({ ...f.input, deviceCheck: undefined })).rejects.toThrow(
    "INTRODUCTORY_IOS_REQUIRED",
  );
  expect(f.providerCalls()).toBe(0);
  expect(f.state()).toBe("available");
  await withIntroductoryJourney(f.input);
  expect(await withIntroductoryJourney({ ...f.input, deviceCheck: undefined })).toEqual(journey);
  expect(f.providerCalls()).toBe(1);
  let premiumCalls = 0;
  await withIntroductoryJourney({
    ...f.input,
    deviceCheck: undefined,
    readPremium: async () => true,
    generate: async (_persist, intro) => {
      expect(intro).toBe(false);
      premiumCalls++;
      return journey;
    },
  });
  expect(premiumCalls).toBe(1);
});
test("post-persistence DeviceCheck outage never hides success or restores an allowance", async () => {
  const f = fixture();
  expect(
    await withIntroductoryJourney({
      ...f.input,
      deviceCheck: {
        ...f.input.deviceCheck,
        reconcile: async () => {
          throw Error("outage");
        },
      },
    }),
  ).toEqual(journey);
  expect(f.state()).toBe("consumed");
  expect(await withIntroductoryJourney(f.input)).toEqual(journey);
  expect(f.providerCalls()).toBe(1);
});
test("no-result generation never attempts a device redemption", async () => {
  const f = fixture();
  let writes = 0;
  await expect(
    withIntroductoryJourney({
      ...f.input,
      deviceCheck: {
        ...f.input.deviceCheck,
        reconcile: async () => {
          writes++;
        },
      },
      generate: async () => {
        throw Error("NO_RESULT");
      },
    }),
  ).rejects.toThrow("NO_RESULT");
  expect(writes).toBe(0);
  expect(f.state()).toBe("available");
});

for (const premium of [false, true]) {
  test(`baseline generation fails before persistence; authorized bypass=${premium}`, async () => {
    const f = fixture();
    let deviceWrites = 0;
    await expect(
      withIntroductoryJourney({
        ...f.input,
        readPremium: async () => premium,
        deviceCheck: {
          ...f.input.deviceCheck,
          reconcile: async () => {
            deviceWrites++;
          },
        },
        generate: async (record) => {
          requireScenicDetour(5, "BASELINE_FALLBACK");
          await record(history);
          return journey;
        },
      }),
    ).rejects.toThrow("NO_QUALIFYING_SCENIC_ROUTE");
    expect(f.state()).toBe("available");
    expect(f.calls).not.toContain("record_generated_journey");
    expect(f.calls).not.toContain("complete_introductory_journey_with_device");
    expect(deviceWrites).toBe(0);
    if (!premium) {
      expect(f.calls).toContain("release_introductory_journey");
      await withIntroductoryJourney(f.input);
      expect(f.state()).toBe("consumed");
    }
  });
}

for (const mode of ["planner", "surprise"] as const)
  test(`${mode}: client retry after lost success replays, then a genuinely new request is paywalled`, async () => {
    const { createGenerationRetryIdentity } = await import("./generation-retry-identity");
    const f = fixture();
    const retry = createGenerationRetryIdentity(() => history.id);
    const draft = { extra: 20 };
    const requestId = retry.requestId("owner", JSON.stringify(draft));
    const request = { ...draft, [mode === "planner" ? "journey_id" : "request_id"]: requestId };
    const base = { ...f.input, mode, requestId, request };
    const client: IntroRpc = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        const result = await (
          f.input.client as {
            rpc(
              name: string,
              args: Record<string, unknown>,
            ): PromiseLike<{ data: unknown; error: unknown }>;
          }
        ).rpc(name, args);
        if (name === "complete_introductory_journey_with_device")
          throw new Error("NETWORK_OUTCOME_UNKNOWN");
        return result;
      },
    };
    await expect(withIntroductoryJourney({ ...base, client })).rejects.toThrow(
      "NETWORK_OUTCOME_UNKNOWN",
    );
    expect(f.state()).toBe("consumed");
    // Reproduces the old client path: a fresh ID cannot retrieve the committed journey.
    const differentId = "22222222-2222-4222-8222-222222222222";
    await expect(withIntroductoryJourney({ ...base, requestId: differentId })).rejects.toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
    const retryId = retry.requestId("owner", JSON.stringify(draft), differentId);
    expect(retryId).toBe(requestId);
    expect(await withIntroductoryJourney({ ...base, requestId: retryId })).toEqual(journey);
    expect(f.providerCalls()).toBe(1);
    retry.delivered("owner", retryId);
    const nextId = retry.requestId("owner", JSON.stringify(draft), differentId);
    expect(nextId).toBe(differentId);
    await expect(withIntroductoryJourney({ ...base, requestId: nextId })).rejects.toThrow(
      "SCENIK_SUBSCRIPTION_REQUIRED",
    );
    expect(f.providerCalls()).toBe(1);
  });
