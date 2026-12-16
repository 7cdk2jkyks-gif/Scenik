# Production 2 migration correction — 11 September 2026

**Database/schema blockers fixed locally. Overall requested validation verdict: NOT READY**, because the repository-wide TypeScript and full-source ESLint gates remain red outside this correction. Neither Production project was connected to or mutated.

## Root cause and correction

`enforce_owned_row_ceiling()` was introduced in `20260906000200_cost_abuse_remediation.sql`. Its line 62 referred to `NEW.copy_source_route_id` in an AND expression used for every attached table. That column exists only on `routes`, not `saved_searches`, `road_reports`, or `route_comments`. PostgreSQL accepts the generic trigger function at migration time but resolves the actual NEW record shape when a trigger executes; the absent-field reference then fails before a valid insert can complete.

The corrective migration retains `enforce_owned_row_ceiling()` for the three tables that share `user_id`, using explicit static table queries and the unchanged limits 50 / 100 / 500. The route trigger is reattached to `enforce_owned_route_copy_ceiling()`, which alone accesses `copy_source_route_id`. This keeps the same 100-copy limit, per-owner/table advisory-lock key, duplicate source rejection, and uncapped non-copy route behavior. No dynamic SQL, swallowed exceptions, global trigger disabling, or application workaround was introduced. Both functions have fixed search_path and restricted EXECUTE privileges.

The road-report INSERT policy now uses the release's established `auth.uid() = user_id AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false` predicate. Read/update/delete policies are unchanged. Legitimate non-anonymous owners and the existing service-role bypass continue working.

## Migration strategy and hashes

Added one forward corrective migration, numbered 30 after the existing 29. This preserves the audited historical chain and all three validated release hashes. None of the previous hashes is invalidated.

- New migration: `20260911000100_owned_row_ceiling_and_report_policy.sql`
- New SHA-256: `931bbedfd91c794c5df549dd4443a7580dd0550c4ac971aeb7990dd613224685`

| Existing migration                                   | Preserved SHA-256                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| 20260906000100_sprint_c_subscription_preferences.sql | `803976c53d7968d340a3b165cbbbf6b88e0851332d799ffc8ea6785a8e3375e5` |
| 20260906000200_cost_abuse_remediation.sql            | `0f44bdae15cee7fae07b7b8d256f6941587cd21c0e8e8111d2d8377a4aac9633` |
| 20260908000100_scenik_voice_preference.sql           | `ffe266aec1e0f5f07cb110dbc256e7baade4c51aa2536ee254eef60d4b3e7bb8` |

## Fresh replay and runtime evidence

A new PostgreSQL 17.11 temporary cluster replayed all 30 migrations from scratch, in filename order with one transaction per migration. It did not reuse the prior reconciliation database. All migrations succeeded. No extra extensions were required; the harness provides minimal Supabase Auth roles/functions and synthetic auth.users. Production 2 was previously reported as 17.6; this is PostgreSQL 17 local evidence, not a live hosted-platform test.

**68/68 database assertions passed.** Every INSERT used active, unmodified triggers; no fixture trigger bypasses were used. All 13 public tables retain RLS.

| Concurrency case                              | Attempts | Stored / successes | Expected rejected |
| --------------------------------------------- | -------: | -----------------: | ----------------: |
| Saved searches, 60 concurrent connections     |       60 |                 50 |                10 |
| Road reports, up to 60 concurrent connections |      110 |                100 |                10 |
| Comments, up to 60 concurrent connections     |      510 |                500 |                10 |

All excess writes failed with ROW_LIMIT_REACHED. Independent connections contend on the original per-owner advisory locks. Duplicate copied routes still fail with DUPLICATE_CONTENT; forged copy ownership is denied. Limiter cap behavior and route-generation reservation/exemption also pass.

## RLS attack matrix

| Case                                       | Saved searches     | Road reports       | Comments                   |
| ------------------------------------------ | ------------------ | ------------------ | -------------------------- |
| Valid non-anonymous owner INSERT/read      | PASS               | PASS               | PASS                       |
| Anonymous authenticated INSERT denied      | PASS               | PASS               | PASS                       |
| anon role INSERT denied                    | PASS               | PASS               | PASS                       |
| Cross-owner / forged user_id INSERT denied | PASS               | PASS               | PASS                       |
| Ownership reassignment denied              | PASS               | PASS               | PASS (UPDATE grant absent) |
| Owner UPDATE                               | PASS               | PASS               | Correctly denied as before |
| Cross-owner UPDATE                         | Zero affected rows | Zero affected rows | UPDATE grant absent        |
| Service-role INSERT                        | PASS               | PASS               | PASS                       |

Preferences owner isolation, anonymous exclusion, owner update, ownership reassignment denial, invalid JSON/value/size constraints, and the voice-choice constraint also pass. service_role-only EXECUTE checks pass for both RevenueCat signatures, both limiters, reservation RPC, and both ceiling functions.

## Account deletion and RPC compatibility

Real synthetic fixture INSERTs seed all account-owned tables, including copied routes. Deleting one auth user cascades profiles, routes and copies, saved searches, road reports, comments, ratings, likes, route_generations, user_badges, subscriptions, journey_preferences, and expensive_operation_buckets. Interactions by another user on the deleted user's route also disappear, while the other user and route survive.

`abuse_operation_buckets` remains signal-hash-owned with no auth-user FK, and is outside that cascade by design. Its existing opportunistic retention behavior is unchanged. No remote Auth deletion or Storage behavior was exercised.

Both RevenueCat server signatures remain intact: the legacy 10-input signature and the 11-input period_type signature. Both are service-role-only. Legacy invocation succeeds; the new path persists trial period_type; stale and duplicate deliveries are rejected; equal-time expired state outranks active. No defaults were added that could make the SQL overloads ambiguous. Hosted PostgREST dispatch was not run.

## Generated type reconciliation

The installed environment has no Docker executable for the usual local Supabase generation path. Instead, the new table and limiter declaration were derived from the actual corrected PostgreSQL catalog, and existing declarations were reconciled and checked against it. No remote generator or Production connection was used.

- Added all four `abuse_operation_buckets` Row/Insert/Update fields from catalog types/nullability/defaults.
- Added `consume_abuse_operation` from catalog argument names/types and boolean result.
- Required `expensive_operation_buckets.Insert.request_count`, which is NOT NULL without a default.
- Represented RevenueCat's two function shapes as one union-valued property, each with its own Args and Returns. This preserves both real overloads without duplicate identifiers or pretending the old server signature disappeared.

`check-supabase-schema.cjs` reports MATCH for 13 tables, 109 columns, their nullability/required inserts, and all non-trigger RPC signatures/defaults/scalar returns. The generated declarations compile independently. The focused type fixture accepts both overloads and the abuse declarations, and checks that omitting request_count is a compile error. No duplicate RPC diagnostics remain.

## Application regression and builds

| Check                                                                  | Result                                                                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| New migration/type contract tests                                      | 3 passed                                                                                  |
| Focused migrations/account deletion/RevenueCat including new contracts | 34 passed                                                                                 |
| Full neutral suite, fetch disabled                                     | 797 passed, 0 failed; 81 files, 1694 expectations                                         |
| Frozen routing subset within that run                                  | 285 passed, 0 failed; 9 files                                                             |
| Production web build                                                   | PASS; build-time credentials replaced with local placeholders, provider spending disabled |
| Generic iOS Debug, arm64, signing disabled                             | BUILD SUCCEEDED; no device installation                                                   |
| Schema-derived consistency / isolated types compile                    | MATCH / PASS                                                                              |
| Changed TS/CJS ESLint                                                  | PASS                                                                                      |
| Changed supported-file Prettier                                        | PASS                                                                                      |
| Python harness syntax                                                  | PASS                                                                                      |
| Full-source ESLint                                                     | FAIL: 47 errors, 6 warnings in unchanged files                                            |
| Repository TypeScript                                                  | FAIL: 139 diagnostics; no errors in generated types                                       |
| Routing content/diff scan                                              | No routing/app behavior file changed by this task                                         |
| Targeted secret scan of changed source                                 | No JWT, private-key, Supabase secret-key, or password-bearing DB-URI matches              |
| git diff --check                                                       | PASS                                                                                      |

Full neutral coverage includes cost-abuse, account deletion, subscriptions/RevenueCat, onboarding/preferences, auth, route saving, narration, native storage, and frozen routing. Tests ran in a temporary neutral directory with source links and blocked fetch; no provider calls were made. The Xcode build needed access to local caches/public package repositories after sandboxed resolution failed, but did not change external settings or deploy.

Whole-project TypeScript failures include an unresolved JourneySketchStage type, the existing Paddle Checkout declaration, missing Bun test typings, older test expectations, and required auth-route search parameters. Full-source ESLint findings include AddressAutocomplete explicit-any declarations and existing formatting across UI/integration files. These files match the task-start content hashes. The new Bun test shares the existing missing-Bun-types project setup; it passes in Bun and its embedded schema fixture passes TypeScript. No lint fixes or broad unrelated source changes were applied. An initial `eslint .` traversal was stopped after the bounded full `src` plus checker lint completed; the full-source result above is the reported gate.

## Repeat locally

```sh
python3 scripts/validate-migration-chain.py --schema-output /tmp/scenik-schema.json --report-output /tmp/scenik-db-results.json
node scripts/check-supabase-schema.cjs /tmp/scenik-schema.json
```

The Python harness accepts only a local PG17 binary directory (PG_BIN), ignores inherited PG connection variables, and creates a private Unix-socket cluster with TCP listening disabled. It stops/removes that cluster in finally. Schema/test output paths are explicit caller-owned outputs and should be removed after review. No Production URL, password, project ref, or Supabase link is consumed.

## Exact task changes

1. `supabase/migrations/20260911000100_owned_row_ceiling_and_report_policy.sql` — forward trigger and INSERT-policy correction.
2. `src/integrations/supabase/types.ts` — schema-derived declaration reconciliation.
3. `src/lib/migration-correction.test.ts` — durable SQL/type contract regression tests.
4. `scripts/validate-migration-chain.py` — repeatable local-only fresh replay, runtime attacks, concurrency and cascade validation.
5. `scripts/check-supabase-schema.cjs` — catalog/type consistency checker.
6. `docs/production2-migration-correction.md` — this report.

All other pre-existing working-tree edits were preserved. Historical migrations and frozen-routing files are unchanged relative to task start. Nothing was staged, committed, or pushed.

## Isolation, cleanup and verdict

Production 2 mutation confirmation: **NONE**. No connection to either Supabase project occurred. Vercel/Auth/RevenueCat/Storage external configuration was unchanged. No deployment occurred.

The disposable PostgreSQL cluster was stopped and removed by the harness. Temporary neutral test files, catalog/test JSON exports, build scratch directory and logs are removed after their results are summarized here. Durable validation scripts/tests above are intentionally retained as regression coverage. No Homebrew PostgreSQL service was started or changed.

Remaining P0: none identified. The three database/schema P1 blockers are fixed and their targeted checks pass. Remaining P1 validation gate: repository-wide TypeScript still fails. Remaining P2 gate: unrelated full-source lint/formatting debt. Hosted Supabase behavior was deliberately not exercised; controlled full reconciliation still precedes any future apply.

**Final verdict: NOT READY** for the entire requested all-checks-green gate. The migration corrections are implemented and locally validated; do not apply them remotely in this task.

## Exact database assertion matrix

| Assertion                                                                                                                                                                        | Result |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| saved_searches owner insert/read                                                                                                                                                 | PASS   |
| saved_searches anonymous JWT denied                                                                                                                                              | PASS   |
| saved_searches anon role denied                                                                                                                                                  | PASS   |
| saved_searches cross-owner/forged user_id denied                                                                                                                                 | PASS   |
| saved_searches service-role insert                                                                                                                                               | PASS   |
| saved_searches ownership reassignment denied                                                                                                                                     | PASS   |
| saved_searches owner update allowed                                                                                                                                              | PASS   |
| saved_searches cross-owner update filtered                                                                                                                                       | PASS   |
| road_reports owner insert/read                                                                                                                                                   | PASS   |
| road_reports anonymous JWT denied                                                                                                                                                | PASS   |
| road_reports anon role denied                                                                                                                                                    | PASS   |
| road_reports cross-owner/forged user_id denied                                                                                                                                   | PASS   |
| road_reports service-role insert                                                                                                                                                 | PASS   |
| road_reports ownership reassignment denied                                                                                                                                       | PASS   |
| road_reports owner update allowed                                                                                                                                                | PASS   |
| road_reports cross-owner update filtered                                                                                                                                         | PASS   |
| route_comments owner insert/read                                                                                                                                                 | PASS   |
| route_comments anonymous JWT denied                                                                                                                                              | PASS   |
| route_comments anon role denied                                                                                                                                                  | PASS   |
| route_comments cross-owner/forged user_id denied                                                                                                                                 | PASS   |
| route_comments service-role insert                                                                                                                                               | PASS   |
| route_comments ownership reassignment denied                                                                                                                                     | PASS   |
| route_comments update remains forbidden                                                                                                                                          | PASS   |
| preferences owner isolation                                                                                                                                                      | PASS   |
| preferences anonymous exclusion                                                                                                                                                  | PASS   |
| preferences owner update                                                                                                                                                         | PASS   |
| preferences ownership reassignment denied                                                                                                                                        | PASS   |
| preferences invalid preferred_extra_time                                                                                                                                         | PASS   |
| preferences invalid onboarding_version                                                                                                                                           | PASS   |
| preferences invalid preferred_moods                                                                                                                                              | PASS   |
| preferences invalid travel_companions                                                                                                                                            | PASS   |
| preferences invalid driving_priorities                                                                                                                                           | PASS   |
| voice constraint                                                                                                                                                                 | PASS   |
| all public tables RLS                                                                                                                                                            | PASS   |
| anon EXECUTE reserve_route_generation(uuid,integer,boolean)                                                                                                                      | PASS   |
| authenticated EXECUTE reserve_route_generation(uuid,integer,boolean)                                                                                                             | PASS   |
| service_role EXECUTE reserve_route_generation(uuid,integer,boolean)                                                                                                              | PASS   |
| anon EXECUTE consume_expensive_operation(uuid,text,integer,integer)                                                                                                              | PASS   |
| authenticated EXECUTE consume_expensive_operation(uuid,text,integer,integer)                                                                                                     | PASS   |
| service_role EXECUTE consume_expensive_operation(uuid,text,integer,integer)                                                                                                      | PASS   |
| anon EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean)               | PASS   |
| authenticated EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean)      | PASS   |
| service_role EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean)       | PASS   |
| anon EXECUTE enforce_owned_row_ceiling()                                                                                                                                         | PASS   |
| authenticated EXECUTE enforce_owned_row_ceiling()                                                                                                                                | PASS   |
| service_role EXECUTE enforce_owned_row_ceiling()                                                                                                                                 | PASS   |
| anon EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,text)          | PASS   |
| authenticated EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,text) | PASS   |
| service_role EXECUTE apply_revenuecat_subscription_event(text,timestamp with time zone,uuid,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,text)  | PASS   |
| anon EXECUTE consume_abuse_operation(text,text,integer,integer)                                                                                                                  | PASS   |
| authenticated EXECUTE consume_abuse_operation(text,text,integer,integer)                                                                                                         | PASS   |
| service_role EXECUTE consume_abuse_operation(text,text,integer,integer)                                                                                                          | PASS   |
| anon EXECUTE enforce_owned_route_copy_ceiling()                                                                                                                                  | PASS   |
| authenticated EXECUTE enforce_owned_route_copy_ceiling()                                                                                                                         | PASS   |
| service_role EXECUTE enforce_owned_route_copy_ceiling()                                                                                                                          | PASS   |
| RevenueCat legacy callable                                                                                                                                                       | PASS   |
| RevenueCat period persists                                                                                                                                                       | PASS   |
| RevenueCat stale and duplicate rejected                                                                                                                                          | PASS   |
| RevenueCat equal-time order                                                                                                                                                      | PASS   |
| abuse limiter cap                                                                                                                                                                | PASS   |
| expensive limiter cap                                                                                                                                                            | PASS   |
| generation reservation cap                                                                                                                                                       | PASS   |
| copied route duplicate rejected                                                                                                                                                  | PASS   |
| copied route forged owner denied                                                                                                                                                 | PASS   |
| saved_searches concurrent ceiling                                                                                                                                                | PASS   |
| road_reports concurrent ceiling                                                                                                                                                  | PASS   |
| route_comments concurrent ceiling                                                                                                                                                | PASS   |
| auth deletion cascades all 12 tables including copies; other user survives                                                                                                       | PASS   |
