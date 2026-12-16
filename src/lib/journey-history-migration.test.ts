import { describe, expect, test } from "bun:test";

const migration = await Bun.file(
  new URL(
    "../../supabase/migrations/20260926000100_journey_history_education_state.sql",
    import.meta.url,
  ),
).text();
const historyTable = migration.match(/CREATE TABLE public\.journey_history \([\s\S]*?\n\);/)?.[0];
const generatedTypes = await Bun.file(
  new URL("../integrations/supabase/types.ts", import.meta.url),
).text();

describe("journey history and education migration", () => {
  test("history is owner-bound, read-only to clients, and cascades on account deletion", () => {
    expect(historyTable).toContain("REFERENCES auth.users(id) ON DELETE CASCADE");
    expect(migration).toContain("ALTER TABLE public.journey_history ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("auth.uid() = user_id");
    expect(migration).toContain("GRANT SELECT ON public.journey_history TO authenticated");
    expect(migration).not.toContain(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON public.journey_history TO authenticated",
    );
  });

  test("forged ownership is impossible through lifecycle functions", () => {
    expect(migration).toContain(") FROM PUBLIC, anon, authenticated");
    expect(migration).toContain(") TO service_role");
    expect(migration).toContain("WHERE id = p_id AND user_id = p_user_id");
    expect(migration).toContain("JOURNEY_OWNERSHIP_MISMATCH");
  });

  test("mode constraints support planner, Surprise and Community without mixing semantics", () => {
    expect(historyTable).toContain("mode IN ('planner', 'surprise', 'community')");
    expect(historyTable).toContain("mode = 'planner' AND requested_extra_minutes IS NOT NULL");
    expect(historyTable).toContain("mode = 'surprise' AND requested_extra_minutes IS NULL");
    expect(historyTable).toContain("requested_drive_minutes IS NOT NULL");
    expect(historyTable).toContain("destination_place_id IS NOT NULL");
    expect(historyTable).toContain("mode = 'community'");
    expect(historyTable).toContain("community_source_route_id IS NOT NULL");
  });

  test("lifecycle transitions are separate, ordered and idempotent", () => {
    expect(migration).toContain("started_at = COALESCE(started_at, now())");
    expect(migration).toContain("completed_at = COALESCE(completed_at, now())");
    expect(migration).toContain("saved_at = COALESCE(saved_at, now())");
    expect(migration).toContain("started_at IS NOT NULL");
    expect(migration).toContain("ON CONFLICT (id) DO NOTHING");
  });

  test("history stores no continuous location, polyline, geometry or road trace", () => {
    expect(historyTable).toBeDefined();
    for (const forbidden of [
      "latitude",
      "longitude",
      " lat ",
      " lng ",
      "polyline",
      "geometry",
      "trace",
    ])
      expect(historyTable!.toLowerCase()).not.toContain(forbidden);
    expect(historyTable).toContain("discovery_count_encountered integer");
    expect(migration).toContain("completion alone must not populate it");
  });

  test("education state is permanent-owner isolated and compact", () => {
    expect(migration).toContain("product_education_state");
    expect(migration).toContain("tour_version integer");
    expect(migration).toContain("tour_outcome IN ('completed', 'skipped')");
    expect(migration).toContain("completed_hints jsonb");
    expect(migration).toContain("is_anonymous");
    expect(migration).toContain("auth.uid() = user_id");
    expect(migration).toContain("REFERENCES auth.users(id) ON DELETE CASCADE");
  });

  test("local Supabase types contain every new table field and RPC", () => {
    for (const field of [
      "generated_at",
      "started_at",
      "completed_at",
      "saved_at",
      "requested_extra_minutes",
      "requested_drive_minutes",
      "planned_distance_m",
      "planned_duration_s",
      "measured_extra_seconds",
      "destination_place_id",
      "destination_region_code",
      "discovery_count_presented",
      "discovery_count_encountered",
      "community_source_route_id",
      "tour_version",
      "tour_outcome_at",
      "completed_hints",
    ])
      expect(generatedTypes).toContain(`${field}:`);
    expect(generatedTypes).toContain("record_generated_journey:");
    expect(generatedTypes).toContain("transition_journey_history:");
  });
});
