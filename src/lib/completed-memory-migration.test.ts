import { test, expect } from "bun:test";
const sql = await Bun.file(
  new URL("../../supabase/migrations/20261030000100_completed_memory_metrics.sql", import.meta.url),
).text();
test("nullable completion metrics preserve owner lock, first-write semantics and service-only authority", () => {
  expect(sql).toContain(
    "completed_scenic_score integer CHECK (completed_scenic_score BETWEEN 0 AND 100)",
  );
  expect(sql).toContain(
    "measured_navigation_seconds integer CHECK (measured_navigation_seconds >= 0)",
  );
  expect(sql).toContain("WHERE id = p_id AND user_id = p_user_id AND started_at IS NOT NULL");
  expect(sql).toContain("FOR UPDATE");
  expect(sql).toContain("IF first_completion THEN");
  expect(sql).toContain("public.transition_journey_history(");
  expect(sql).toContain("FROM PUBLIC, anon, authenticated");
  expect(sql).toContain("TO service_role");
  expect(sql).not.toContain("DISABLE ROW LEVEL SECURITY");
  expect(sql).not.toContain("SET planned_duration_s");
  expect(sql).not.toContain("DEFAULT 0");
});
