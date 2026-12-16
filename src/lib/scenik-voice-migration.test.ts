import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

describe("Scenik voice preference migration", () => {
  test("adds one constrained owner-profile preference without weakening RLS", async () => {
    const sql = await readFile(
      "supabase/migrations/20260908000100_scenik_voice_preference.sql",
      "utf8",
    );
    expect(sql).toContain("ALTER TABLE public.profiles");
    expect(sql).toContain("DEFAULT 'voice_1'");
    expect(sql).toContain("CHECK (scenik_voice IN ('voice_1', 'voice_2'))");
    expect(sql).not.toContain("DISABLE ROW LEVEL SECURITY");
    expect(sql).not.toContain("GRANT");
  });
});
