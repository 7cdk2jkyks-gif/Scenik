import { afterEach, describe, expect, test } from "bun:test";
import { deleteAccountAtAuthoritativeBoundary } from "./account-deletion";
import { clearAchievementProgress } from "./journey-achievements";

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("account deletion authority", () => {
  test("uses auth deletion as the single cascade boundary and hides provider errors", async () => {
    const source = await Bun.file(new URL("./account.functions.ts", import.meta.url)).text();
    expect(source).toContain("deleteAccountAtAuthoritativeBoundary");
    expect(source).not.toContain("Promise.all");
    expect(source).not.toContain('.from("routes").delete()');
  });

  test("fails closed, permits retry, and targets only the verified owner", async () => {
    const calls: string[] = [];
    let fail = true;
    const deleteUser = async (owner: string) => {
      calls.push(owner);
      return { error: fail ? new Error("private provider detail") : null };
    };
    await expect(
      deleteAccountAtAuthoritativeBoundary({ verifiedUserId: "A", deleteUser }),
    ).rejects.toThrow("ACCOUNT_DELETION_FAILED");
    fail = false;
    await expect(
      deleteAccountAtAuthoritativeBoundary({ verifiedUserId: "A", deleteUser }),
    ).resolves.toEqual({ ok: true });
    expect(calls).toEqual(["A", "A"]);
    expect(calls).not.toContain("B");
  });

  test("local achievement cleanup removes only the deleted account", () => {
    const values = new Map<string, string>([
      ["scenik.achievements.v1.A", "A"],
      ["scenik.achievements.v1.B", "B"],
    ]);
    globalThis.localStorage = {
      removeItem: (key: string) => void values.delete(key),
    } as Storage;
    clearAchievementProgress("A");
    expect(values.has("scenik.achievements.v1.A")).toBe(false);
    expect(values.get("scenik.achievements.v1.B")).toBe("B");
  });

  test("every account-owned table migration uses auth-user cascade", async () => {
    const files = [
      "../../supabase/migrations/20260614094315_03267d00-f6cc-4d12-991c-33e463f0b8f9.sql",
      "../../supabase/migrations/20260620164753_32a448bf-dd30-41f1-bbc2-1448cfe95255.sql",
      "../../supabase/migrations/20260622172559_d3e16e1f-7d25-47b0-91d8-837bf6e9be42.sql",
      "../../supabase/migrations/20260624175214_98620e2d-4d5e-4864-a6a0-c3a3f564b3af.sql",
      "../../supabase/migrations/20260704121515_e6466596-5a25-4747-8ade-73fe3bd1981b.sql",
      "../../supabase/migrations/20260825000100_atomic_cost_controls.sql",
      "../../supabase/migrations/20260906000100_sprint_c_subscription_preferences.sql",
      "../../supabase/migrations/20260926000100_journey_history_education_state.sql",
    ];
    const sql = (
      await Promise.all(files.map((file) => Bun.file(new URL(file, import.meta.url)).text()))
    ).join("\n");
    const ownedTables = [
      "routes",
      "saved_searches",
      "road_reports",
      "profiles",
      "route_likes",
      "route_comments",
      "route_ratings",
      "subscriptions",
      "route_generations",
      "user_badges",
      "journey_preferences",
      "journey_history",
      "product_education_state",
      "expensive_operation_buckets",
    ];
    for (const table of ownedTables) {
      const declaration = sql.match(
        new RegExp(`CREATE TABLE(?: IF NOT EXISTS)? public\\.${table} \\([\\s\\S]*?\\n\\);`, "i"),
      )?.[0];
      expect(declaration, table).toContain("ON DELETE CASCADE");
    }
  });
});
