# Onboarding → planner personalisation handoff

This supersedes the missing-default-handoff finding in the earlier personalisation audit. Local implementation only: no deployment, Production database access, migrations, provider configuration, purchase/restore, staging, commit or push.

## Previous gap and correction

Onboarding persisted preferences but the real planner started with empty moods/themes and 30 minutes. The manual planner already had meaningful routing consumers. The new handoff initializes those existing controls from the account's canonical selections; the routing request and its downstream implementation are unchanged.

[onboarding.functions.ts](/Users/joelewis/Developer/scenik/src/lib/onboarding.functions.ts) adds a read-only `getMyPlannerDefaults` server function. Existing authentication middleware supplies the verified owner. It selects only preferred_moods, preferred_themes and preferred_extra_time from that owner's journey_preferences row. Its response includes the verified owner ID and a normalized three-field projection. It does not read a local draft, entitlement flags, measured added time, or any unrelated onboarding preference.

[planner-defaults.ts](/Users/joelewis/Developer/scenik/src/lib/planner-defaults.ts) validates the projection and enforces response-owner matching. The route loader awaits the account read before interactive planner controls mount. It skips the read when an active owner-scoped planner session exists. Cancelled/wrong-owner responses are discarded; missing rows, read errors or invalid fields yield safe neutral defaults. Route/preload stale times are zero so an earlier preload cannot intentionally become a long-lived account-default cache.

[PlanPage](/Users/joelewis/Developer/scenik/src/routes/_authenticated/plan.tsx) takes the resulting defaults only at mount. The route entry keys the page by authenticated user ID, resetting component state on an owner transition. Account-default prop changes during an existing mount do not reinitialize controls. No default-hydration effect or generation call was added.

The tradeoff is one authenticated preference read on a genuinely fresh route entry before controls appear. A slow read can delay entry; a rejected read falls back safely. Current same-session navigation skips that read. Normal route loading/cancellation owns the wait; no background response is allowed to overwrite interactive edits.

## Precedence and lifecycle

1. Current explicit same-session planner state wins, including deliberately cleared moods/themes and a zero-minute allowance.
2. Existing validated durable planner/cache restoration retains its established priority over initial account defaults. Its existing revision check prevents a late restored cache from overwriting an edit or newly generated journey.
3. Only a genuinely fresh planner without that state uses account onboarding defaults.
4. Missing/invalid/unavailable account data falls back to empty mood/theme selections and a requested allowance of 30 minutes.

The existing layout effect still records planner state in the owner-scoped in-memory session. No new persistent client preference store was introduced. A fresh new session for a returning user reads stored defaults without replaying onboarding. A reload with a valid protected cached journey restores that journey; it is not treated as a new blank plan.

A→B isolation uses three boundaries: the server queries context.userId, the loader rejects an owner ID different from its authenticated context, and the page is keyed by user ID. Existing readPlannerSession invalidates state on an owner change; existing logout clears planner/session caches. An in-flight A response cannot seed B. Same-user explicit edits persist through rerenders and navigation.

## Fields and summary consistency

- **Mood:** all unique supported canonical selections are retained, in order. No new mapping or selection cap is introduced; the planner supports the existing canonical list. Unknown/non-string values are discarded; supported legacy values such as Relaxed remain supported.
- **Theme:** the same canonical theme taxonomy is reused, preserving multi-selection and order. Unsupported aliases such as Heritage are discarded rather than becoming a new routing label; Historic remains canonical.
- **Allowance:** only onboarding's supported numeric values 10, 20, 30, 45 and 60 are projected; otherwise 30. This is the requested allowance, never measured added time. Explicit planner adjustments, including zero, win through the existing session path.

For valid persisted onboarding preferences, the arrays shown by Your Scenik are the same arrays loaded into a fresh planner, not just their first item. The requested allowance matches the summary's “Up to … min”. The earlier illustrative sketch still displays the first mood/theme and uses a fixed example result; that separate demo limitation was not changed here. Failed persistence, unavailable account data or an existing journey correctly prevents a claim that the summary must override current state.

Before authentication the existing validated draft remains unchanged. Only after canonical authentication and successful owner-bound persistence can the real planner read these account defaults. Arbitrary pre-auth local storage is never used by the new loader. If account preferences already exist, the canonical handoff retains them, and those retained preferences supply the fresh planner.

## Contrasting-profile and cost proof

The updated audit fixture reuses A = Peaceful / Forest / 30 minutes and B = Adventurous / Coastal / 60 minutes, with their differing dormant profile fields. Real draft validation and owner-bound handoff fixtures persist the answers; the new projection produces different fresh planner selections and request inputs.

The mounted PlanPage test supplies each account response, observes the actual session-backed controls and verifies **zero transport calls at mount** in the deterministic fixture. Only explicit form submission calls planScenicRoute, with the profile's actual mood/theme/extra_minutes. It then edits the mood and allowance, rerenders with different account defaults and remounts: the edits and existing generated journey remain intact.

This adds one database preference read, not a Google Routes/Places request. Existing manual generation receives different initial values when the user chooses Generate; as with manual selection, different allowances may consume different work within existing ceilings. There are no added provider calls from hydration, automatic route previews, new provider sequences, evidence budgets or API ceilings. The existing location/navigation behaviour was not changed.

## Unused question recommendations

| Question          | Recommendation                       | Reason                                                                                                                                                                                 |
| ----------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drive priorities  | KEEP FOR NEXT PERSONALISATION SPRINT | Clear near-term purpose in deterministic discovery ordering / separately approved route-character preferences. It remains prose-only today; keep only with a funded consumer plan.     |
| Detour priorities | KEEP FOR NEXT PERSONALISATION SPRINT | Clear discovery-selection purpose using already verified evidence. Merge overlapping choices with drive priorities if possible; do not claim places are hidden/quiet without evidence. |
| Occasion          | REMOVE FROM V1 ONBOARDING            | No current consumer; speculative future recommendations do not justify a required first-launch question.                                                                               |
| Companions        | REMOVE FROM V1 ONBOARDING            | No current consumer or complete verified-amenity model; optional does not by itself earn its place.                                                                                    |

These are recommendations only. No question, canonical option, scoring rule or new consumer for these four fields was changed.

## Verification

| Gate                                         | Result                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Focused defaults/audit/mounted planner tests | 14 passed across 3 files                                                                                                  |
| Full neutral regression                      | 811 passed, 0 failed; 84 files; 1755 expectations; external fetch blocked                                                 |
| Separate frozen-routing suite                | 285 passed, 0 failed; 9 files                                                                                             |
| Full TypeScript                              | 0 diagnostics                                                                                                             |
| Full-source ESLint (src plus schema checker) | 0 errors, 6 documented existing Fast Refresh warnings                                                                     |
| Changed-file Prettier                        | PASS                                                                                                                      |
| git diff --check                             | PASS                                                                                                                      |
| Production web build                         | PASS with local placeholder credentials and provider spending disabled                                                    |
| Generic iOS Debug (unsigned)                 | BUILD SUCCEEDED                                                                                                           |
| Generic iOS Release (unsigned)               | BUILD SUCCEEDED                                                                                                           |
| Provider-call scan                           | No Routes/Places/fetch/generation dependency in defaults hydration; only the authenticated Supabase preference read added |
| Routing diff scan                            | Routing/scoring/construction/selection/evidence/provider implementation hashes unchanged, including routes.functions.ts   |
| Secret scan                                  | No JWT/private-key/Supabase-secret/password-bearing DB-URI matches in task changes                                        |
| Database/native freeze                       | All migrations, generated Supabase types, Capacitor configuration and native source unchanged                             |

The initial mounted-test selector was corrected to use the actual remove-button title. A formatting pass accidentally used temporary-directory defaults; the repository formatting was reapplied and full-source lint rerun successfully. Neither correction changed product behaviour.

Executable coverage includes canonical mood/theme/allowance transfer, malformed/missing preferences, explicit cleared-state precedence, owner/abort/read-failure handling, session/generated/restored precedence, requested versus measured time, A→B/logout behaviour, returning fresh sessions, contrasting-profile requests, mounted edit/rerender/remount protection and zero hydration transport/provider work. Existing auth handoff, restoration, subscription, cost-abuse, native storage and frozen routing tests remain part of regression.

## Exact files changed

- [docs/onboarding-planner-handoff.md](/Users/joelewis/Developer/scenik/docs/onboarding-planner-handoff.md)
- [src/lib/onboarding-personalisation-audit.test.ts](/Users/joelewis/Developer/scenik/src/lib/onboarding-personalisation-audit.test.ts)
- [src/lib/onboarding.functions.ts](/Users/joelewis/Developer/scenik/src/lib/onboarding.functions.ts)
- [src/lib/planner-defaults.test.ts](/Users/joelewis/Developer/scenik/src/lib/planner-defaults.test.ts)
- [src/lib/planner-defaults.ts](/Users/joelewis/Developer/scenik/src/lib/planner-defaults.ts)
- [src/routes/-traffic-display-only.test.tsx](/Users/joelewis/Developer/scenik/src/routes/-traffic-display-only.test.tsx)
- [src/routes/\_authenticated/plan.tsx](/Users/joelewis/Developer/scenik/src/routes/_authenticated/plan.tsx)

All routing/scoring/evidence/provider implementation files, migrations, generated Supabase types, Capacitor/native configuration and unrelated release work remain unchanged relative to task start. The earlier audit remains a historical report; this document and the updated executable audit test record the newly implemented handoff.

## Remaining limitations and verdict

No new P0/P1 found within this handoff scope after verification. P2: dormant questions remain pending the recommendations above; the illustrative onboarding result is still fixed; six existing Fast Refresh warnings remain. Missing/unavailable preferences intentionally produce neutral fallback rather than blocking use with an error. This is local executable verification, not a Production or physical-device end-to-end proof. The canonical hosted wrapper and website still use deployed code until a separately authorized deployment/cutover.

Final scope check confirmed exactly the seven listed files changed. Temporary test links, logs and Xcode derived data were removed after verification.

Production mutations: **NONE**.

**ONBOARDING PERSONALISATION NOW REACHES REAL PLANNER**
