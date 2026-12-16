import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const migration = await Bun.file(
  new URL(
    "../../supabase/migrations/20260911000100_owned_row_ceiling_and_report_policy.sql",
    import.meta.url,
  ),
).text();

describe("migration correction contracts", () => {
  test("separates heterogeneous records while retaining locks and ceilings", () => {
    const shared = migration.split(
      "CREATE OR REPLACE FUNCTION public.enforce_owned_route_copy_ceiling",
    )[0];
    expect(shared).not.toContain("NEW.copy_source_route_id");
    expect(shared).not.toContain("EXECUTE format");
    for (const cap of [
      "WHEN 'saved_searches' THEN 50",
      "WHEN 'road_reports' THEN 100",
      "WHEN 'route_comments' THEN 500",
    ])
      expect(shared).toContain(cap);
    expect(migration.match(/pg_advisory_xact_lock/g)?.length).toBe(2);
    expect(migration).toContain("DUPLICATE_CONTENT");
    expect(migration).toContain("existing_count >= 100");
    expect(migration).toContain("EXECUTE FUNCTION public.enforce_owned_route_copy_ceiling()");
    expect(migration).not.toMatch(/DISABLE TRIGGER|EXCEPTION WHEN/);
  });

  test("road-report insert excludes anonymous identities without changing read policies", () => {
    expect(migration).toContain('CREATE POLICY "Users insert own reports"');
    expect(migration).toContain("FOR INSERT TO authenticated WITH CHECK");
    expect(migration).toContain("auth.uid() = user_id");
    expect(migration).toContain(
      "COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false",
    );
    expect(migration).not.toContain("FOR SELECT");
  });

  test("schema-derived types accept both RPC signatures and enforce required limiter fields", () => {
    const filename = fileURLToPath(new URL("./__migration_contract_fixture.ts", import.meta.url));
    const source = `
      import type { Database } from "../integrations/supabase/types";
      type Functions = Database["public"]["Functions"];
      type Args = Functions["apply_revenuecat_subscription_event"]["Args"];
      const legacy = {
        p_event_id: "e", p_event_at: "now", p_user_id: "u", p_product_id: "p",
        p_entitlement_id: "e", p_store_transaction_id: "t", p_status: "active",
        p_current_period_start: null, p_current_period_end: null, p_cancel_at_period_end: false,
      } satisfies Args;
      const current = { ...legacy, p_period_type: "trial" } satisfies Args;
      type Bucket = Database["public"]["Tables"]["expensive_operation_buckets"]["Insert"];
      const bucket = {user_id: "u", operation: "route_generation", window_started_at: "now", request_count: 1} satisfies Bucket;
      // @ts-expect-error request_count has no database default
      const invalidBucket: Bucket = {user_id: "u", operation: "route_generation", window_started_at: "now"};
      const abuse = {signal_hash: "h", operation: "account_write", window_started_at: "now", request_count: 1} satisfies Database["public"]["Tables"]["abuse_operation_buckets"]["Insert"];
      const limiter = {p_signal_hash: "h", p_operation: "account_write", p_limit: 1, p_window_seconds: 60} satisfies Functions["consume_abuse_operation"]["Args"];
    `;
    const options: ts.CompilerOptions = {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const host = ts.createCompilerHost(options);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
      name === filename
        ? ts.createSourceFile(name, source, languageVersion, true)
        : getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile);
    const program = ts.createProgram([filename], options, host);
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")),
    ).toEqual([]);
  });
});
