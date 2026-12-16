import { withoutDiscoveryDetails } from "./discovery-place-data";
import { createHash, randomUUID } from "node:crypto";
import type { generateScenicJourney } from "./scenic-journey-engine.server";
import type { GeneratedJourneyHistory } from "./journey-history";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { persistGeneratedJourney } from "./journey-history.server";

export type IntroStatus = { available: boolean; showTransition: boolean; journeyId: string | null };
type RpcAdapter = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};
export type IntroRpc = RpcAdapter | Pick<SupabaseClient<Database>, "rpc">;
import type { IntroductoryDeviceCheck } from "./devicecheck.server";
export async function introRpc<T>(
  client: IntroRpc,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await (client as RpcAdapter).rpc(name, args);
  if (error) throw new Error("JOURNEY_ACCESS_UNAVAILABLE");
  return data as T;
}
export async function withIntroductoryJourney<T>(input: {
  client: IntroRpc;
  userId: string;
  requestId: string;
  mode: "planner" | "surprise";
  request: unknown;
  signal?: AbortSignal;
  readPremium(): Promise<boolean>;
  deviceCheck?: IntroductoryDeviceCheck;
  generate(
    persist: (history: GeneratedJourneyHistory) => Promise<void>,
    introductory: boolean,
  ): Promise<T>;
}): Promise<T> {
  // Trusted subscription authority always wins; subscribers never reserve or redeem.
  if (await input.readPremium()) {
    return input.generate(
      (history) =>
        persistGeneratedJourney(
          input.client as Parameters<typeof persistGeneratedJourney>[0],
          input.userId,
          history,
        ),
      false,
    );
  }
  input.signal?.throwIfAborted();
  const token = randomUUID();
  const hash = createHash("sha256").update(JSON.stringify(input.request)).digest("hex");
  const claim = await introRpc<{ kind: string; journey?: T }>(
    input.client,
    "reserve_introductory_journey",
    {
      p_user_id: input.userId,
      p_request_id: input.requestId,
      p_hash: hash,
      p_mode: input.mode,
      p_token: token,
    },
  );
  if (claim.kind === "replay") return claim.journey!;
  if (claim.kind === "busy") throw new Error("JOURNEY_GENERATION_IN_PROGRESS");
  if (claim.kind !== "reserved") throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
  try {
    if (!input.deviceCheck) throw new Error("INTRODUCTORY_IOS_REQUIRED");
    const device = await input.deviceCheck.check();
    if (device.verdict === "unsupported") throw new Error("INTRODUCTORY_IOS_REQUIRED");
    if (device.verdict === "redeemed") throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
    let history: GeneratedJourneyHistory | undefined;
    const journey = await input.generate(async (record) => {
      history = record;
    }, true);
    if (!history) throw new Error("JOURNEY_HISTORY_WRITE_FAILED");
    const outcome = (journey as { timeTargetOutcome?: string } | null)?.timeTargetOutcome;
    if (
      !Number.isFinite(history.plannedDurationS) ||
      history.plannedDurationS <= 0 ||
      !Number.isFinite(history.plannedDistanceM) ||
      history.plannedDistanceM <= 0 ||
      ((history.requestedExtraMinutes ?? 0) > 0 && outcome === "BASELINE_FALLBACK")
    )
      throw new Error("NO_QUALIFYING_SCENIC_ROUTE");
    input.signal?.throwIfAborted();
    // One transaction records history, stores the replayable result and consumes the allowance.
    await introRpc(input.client, "complete_introductory_journey_with_device", {
      p_user_id: input.userId,
      p_token: token,
      p_history: history,
      p_journey: withoutDiscoveryDetails(journey),
      p_device_envelope: device.envelope,
      p_device_classification: device.classification,
    });
    // A failed Apple write never hides a successfully persisted/replayable result.
    await input.deviceCheck.reconcile().catch(() => {});
    return journey;
  } catch (error) {
    // A lost completion response must not undo a committed redemption. SQL releases only unconsumed reservations.
    await introRpc(input.client, "release_introductory_journey", {
      p_user_id: input.userId,
      p_token: token,
    }).catch(() => {});
    throw error;
  }
}
export async function readIntroductoryJourney(client: IntroRpc, userId: string, journeyId: string) {
  return introRpc<
    (Awaited<ReturnType<typeof generateScenicJourney>> & { journey_history_id: string }) | null
  >(client, "read_introductory_journey", {
    p_user_id: userId,
    p_journey_id: journeyId,
  });
}

/** Same journey access never authorizes a new generation or another destination. */
export async function introductoryNavigationAuthorized(input: {
  client: IntroRpc;
  userId: string;
  journeyId?: string;
  destination?: { lat: number; lng: number };
}): Promise<boolean> {
  if (!input.journeyId) return false;
  const journey = await readIntroductoryJourney(input.client, input.userId, input.journeyId);
  if (!journey) return false;
  return (
    !input.destination ||
    (journey.end.lat === input.destination.lat && journey.end.lng === input.destination.lng)
  );
}
