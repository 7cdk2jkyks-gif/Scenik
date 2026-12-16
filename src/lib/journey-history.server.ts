import { canonicalPreferenceModel } from "./journey-preferences";
import type { GeneratedJourneyHistory, JourneyHistoryTransition } from "./journey-history";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type JourneyHistoryRpcClient = Pick<SupabaseClient<Database>, "rpc">;

export async function persistGeneratedJourney(
  client: JourneyHistoryRpcClient,
  verifiedUserId: string,
  input: GeneratedJourneyHistory,
): Promise<void> {
  const { error } = await client.rpc("record_generated_journey", {
    p_preferences:
      input.preferences ??
      canonicalPreferenceModel({ moods: input.mood.split(","), themes: input.theme.split(",") }),
    p_id: input.id,
    p_user_id: verifiedUserId,
    p_mode: input.mode,
    p_mood: input.mood,
    p_theme: input.theme,
    p_requested_extra_minutes: input.requestedExtraMinutes,
    p_requested_drive_minutes: input.requestedDriveMinutes,
    p_planned_distance_m: input.plannedDistanceM,
    p_planned_duration_s: input.plannedDurationS,
    p_measured_extra_seconds: input.measuredExtraSeconds,
    p_destination_place_id: input.destinationPlaceId,
    p_destination_region_code: input.destinationRegionCode,
    p_discovery_count_presented: input.discoveryCountPresented,
    p_discovery_count_encountered: input.discoveryCountEncountered,
    p_community_source_route_id: input.communitySourceRouteId,
  });
  if (error) throw new Error("JOURNEY_HISTORY_WRITE_FAILED");
}

export async function persistJourneyTransition(
  client: JourneyHistoryRpcClient,
  input: {
    id: string;
    verifiedUserId: string;
    transition: JourneyHistoryTransition;
    discoveryCountEncountered?: number | null;
    plannedDistanceM?: number | null;
    plannedDurationS?: number | null;
    measuredExtraSeconds?: number | null;
    discoveryCountPresented?: number | null;
    completedScenicScore?: number | null;
    measuredNavigationSeconds?: number | null;
  },
): Promise<void> {
  if (input.transition === "completed") {
    const { error } = await client.rpc("complete_journey_memory", {
      p_id: input.id,
      p_user_id: input.verifiedUserId,
      p_discovery_count_encountered: input.discoveryCountEncountered ?? null,
      p_completed_scenic_score: input.completedScenicScore ?? null,
      p_measured_navigation_seconds: input.measuredNavigationSeconds ?? null,
    });
    if (error) throw new Error("JOURNEY_HISTORY_TRANSITION_FAILED");
    return;
  }
  const { error } = await client.rpc("transition_journey_history", {
    p_id: input.id,
    p_user_id: input.verifiedUserId,
    p_transition: input.transition,
    p_discovery_count_encountered: input.discoveryCountEncountered ?? null,
    p_planned_distance_m: input.plannedDistanceM ?? null,
    p_planned_duration_s: input.plannedDurationS ?? null,
    p_measured_extra_seconds: input.measuredExtraSeconds ?? null,
    p_discovery_count_presented: input.discoveryCountPresented ?? null,
  });
  if (error) throw new Error("JOURNEY_HISTORY_TRANSITION_FAILED");
}
