import { describe, expect, test } from "bun:test";

const sql = await Bun.file(
  new URL(
    "../../supabase/migrations/20260906000100_sprint_c_subscription_preferences.sql",
    import.meta.url,
  ),
).text();

describe("Sprint C migration safety", () => {
  test("preferences are owner-bound and anonymous access is revoked", () => {
    expect(sql).toContain("journey_preferences ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON public.journey_preferences FROM PUBLIC, anon");
    expect(sql).toContain("auth.uid() = user_id");
    expect(sql.match(/is_anonymous/g)?.length).toBe(4);
    expect(sql).not.toContain("TO anon USING (true)");
  });

  test("database constraints bound preference JSON structure and size", () => {
    for (const column of [
      "driving_priorities",
      "preferred_themes",
      "preferred_moods",
      "journey_occasions",
      "travel_companions",
      "detour_priorities",
    ]) {
      expect(sql).toContain(`jsonb_typeof(${column}) = 'array'`);
      expect(sql).toContain(`pg_column_size(${column}) <= 2048`);
      expect(sql).toContain(`jsonb_path_exists(${column}`);
    }
    expect(sql).toContain("jsonb_array_length(travel_companions) <= 4");
    expect(sql.match(/jsonb_array_length\(/g)?.length).toBe(6);
  });

  test("RevenueCat period state is service-role-only and ordering remains atomic", () => {
    expect(sql).toContain("period_type IN ('trial','intro','normal','promo','unknown')");
    expect(sql).toContain("revenuecat_event_at < EXCLUDED.revenuecat_event_at");
    expect(sql).toContain("FROM PUBLIC,anon,authenticated");
    expect(sql).toContain("TO service_role");
  });
});
