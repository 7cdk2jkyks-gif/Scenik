import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

describe("cost-abuse migration", () => {
  test("keeps signals opaque and the atomic limiter service-role-only", async () => {
    const sql = await readFile(
      "supabase/migrations/20260906000200_cost_abuse_remediation.sql",
      "utf8",
    );
    expect(sql).toContain("signal_hash text NOT NULL CHECK");
    expect(sql).not.toMatch(/ip_address|email_address|device_fingerprint|raw_token/i);
    expect(sql).toContain("ON CONFLICT (signal_hash, operation, window_started_at) DO UPDATE");
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION public.consume_abuse_operation");
    expect(sql).toContain("TO service_role");
  });

  test("installs atomic owner ceilings and duplicate-copy suppression", async () => {
    const sql = await readFile(
      "supabase/migrations/20260906000200_cost_abuse_remediation.sql",
      "utf8",
    );
    for (const table of ["saved_searches", "road_reports", "route_comments", "routes"]) {
      expect(sql).toContain(`${table}_owned`);
    }
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("DUPLICATE_CONTENT");
    expect(sql).toContain("copy_source_route_id");
  });
});
