# Isolated HTTPS physical navigation test — 12 September 2026

Status: setup in progress; no new physical map or driving verification yet.

## Infrastructure

- Separate Vercel project: `scenik-nav-physical-test-20260912` (Scenik team).
- Stable test-only hostname: https://scenik-nav-physical-test-20260912.vercel.app
- Verified Preview deployment: `dpl_5ioVsEKz2inUefx8ygRYycKZJ2PH`.
- Alias explicitly assigned to that Preview. Authenticated HTTP check returned 200; deployment protection retained.
- Vercel automatically classified the first deployment of this new project as production despite `--target preview`. That initial deployment (`dpl_4ZDg57Aex3dibHJZ6DPQpph2own5`) contains only the keyless test harness. A second deployment is confirmed Preview. No customer project/domain was deployed or modified.
- Local artifact directory: `/tmp/scenik-https-physical-20260912`.
- Six-file upload reviewed before deployment. No repository environment files, embedded Google key, production-key fallback, or Supabase URL in the bundle. Vercel link generated a local OIDC environment file; it was removed before upload and `.env*` excluded.

## Pending development key

Requested creation: `Scenik Maps Physical Dev`, Google project `scenik-503216`.

- Website allowlist must contain only `https://scenik-nav-physical-test-20260912.vercel.app/*`.
- API allowlist must contain only Maps JavaScript API.
- Value belongs only in the separate test project's Preview environment variable `SCENIK_PHYSICAL_PREVIEW_MAPS_BROWSER_KEY`.
- Endpoint refuses to return a key unless VERCEL_ENV is preview. No value has been printed or placed in source.
- User confirmed the Google console creation form supports both restrictions before saving. Creation and preview variable entry are pending user action because this session's browser interface exposes page reads without documented interaction controls.
- Do not enable other APIs or change production key restrictions.

## Scope and safeguards

The bundle imports the current working-tree ActiveNavigationMap and ActiveNavigationDialog. Its isolated loader requests geometry only; no Places library, account connection, route generation, or backend calls. Maps requires an explicit Start tap. The displayed GPS accuracy observes the component's existing watch and records no coordinates. The accuracy-display update is built locally and will be included in the next deployment after key configuration.

This harness can verify stationary marker, real GPS, safe-area End, and reopen. It cannot prove real-route rerouting/missed-turn semantics. Driving checks remain pending; the user is available for stationary testing only.

Google's documented Maps load quota is per project (https://developers.google.com/maps/documentation/javascript/usage-and-billing). Do not lower a shared production project quota to constrain this test. No quota change or hard per-key spending cap has been established. Safeguards so far: protected preview, explicit map start, Maps-only loader, no backend/Places calls. Restriction and unauthorized-origin checks still required after key entry.

## Native state

Canonical source configs remain https://www.goscenik.com. Apple native security patch check passes. Phone is available via CoreDevice. Last installed binary remains the patched canonical wrapper from `/tmp/scenik-apple-security/release-canonical.app`; no installation this task yet.

Prepared temporary app copy: `/tmp/scenik-https-physical-20260912/preview.app`, targeting the HTTPS test hostname, with temporary native logging enabled for startup URL evidence. It has not been signed or installed. Restore using the patched canonical bundle after physical testing.

## Verification so far

- Isolated navigation bundle builds.
- Reviewed upload excludes keys and source environment files.
- HTTPS authenticated page request: 200.
- Focused navigation/presentation/planner tests: 13 pass, 0 fail, 54 assertions.
- Physical secure context, Google authorization, rejection on another origin, marker/accuracy/End/reopen: pending.
- Pull-away, left/right turns, roundabout, stops, slow manoeuvres, heading wrap, rotated map, route overlay visibility, missed turn/rerouting: not physically tested.

## Separate release finding

**PRODUCTION GOOGLE KEY API RESTRICTION AUDIT**: named production browser key reports 35 allowed APIs. Follow-up security hardening; no tightening in this task. Existing key remains untouched.

Retain the isolated preview temporarily while setup/retesting is pending. Revoke the development key and delete the test project when validation is complete. No customer Production, Supabase, Auth, payments, storage, routing, staging, commit, or push changes.

Verdict pending completion: **NAVIGATION ARROW STILL REQUIRES CORRECTION** (required acceptance evidence remains outstanding; this does not establish a new arrow defect).

## Continuation: development key configured

- User saved the Preview variable; `vercel env ls` independently confirms Secret, Preview only. No value retrieved or printed.
- Google console independently confirms key `Scenik Maps Physical Dev`, resource `068e7978-37c4-4820-bc99-76b43f5a05a4`, with exactly one website pattern (`https://scenik-nav-physical-test-20260912.vercel.app/*`) and exactly Maps JavaScript API.
- Redeployed current test bundle including accuracy display to Preview `dpl_AxwXQKBwgjCHk4AKPpR9aZoRPrtL`, and reassigned the stable test alias.
- Signed and installed the prepared HTTPS wrapper on King Joe’s Iphone (installation sequence 1888). Launch succeeded, but CoreDevice console disconnected before startup URL could be captured. Startup log proof remains pending.
- Current installed phone target is temporarily the test HTTPS hostname, not canonical. Canonical repository configuration is unchanged. Restore after stationary test.
- User physical screen confirmation and unauthorized-origin execution test pending.

## Stationary completion and final report

The dated continuation below supersedes earlier pending setup and installed-target statements.

| Item | Result |
|---|---|
| 1. HTTPS architecture | Separate Vercel project serving an isolated bundle of the current working-tree navigation components, with a Preview-only configuration endpoint. No route-generation/account backend. |
| 2. Preview hostname | `scenik-nav-physical-test-20260912.vercel.app`; stable alias assigned to Preview `dpl_AxwXQKBwgjCHk4AKPpR9aZoRPrtL`. |
| 3. Development key created | YES; user-created, independently inspected in Google Cloud. |
| 4. Application restriction | Exactly `https://scenik-nav-physical-test-20260912.vercel.app/*`. |
| 5. API restriction | Maps JavaScript API only. |
| 6. Production key unchanged | YES by this task; inventory still shows its existing 35-API restriction count. No production key mutation performed. |
| 7. Secure context | Desktop directly observed true; physical user answered “all works” to explicit secure-context/marker/warning/End/reopen check. No numeric physical GPS accuracy supplied. |
| 8. Google authorization | Physical user confirmed map and marker appear. Direct unapproved-origin browser test at `http://127.0.0.1:4328` returned `RefererNotAllowedMapError`. First iframe attempt timed out and was not counted. |
| 9. Stationary marker | User-confirmed stable orange marker, no duplicate blue dot or warning in the bundled acceptance question. |
| 10. Driving | NOT TESTED; stationary availability only. |
| 11. Left/right/roundabout | NOT TESTED physically. |
| 12. Low speed | Stationary only; moving low-speed manoeuvres remain untested. |
| 13. Reroute | NOT TESTED. Isolated test has no real route-generation/rerouting flow. |
| 14. Duplicate blue dot | User-confirmed absent during stationary test. |
| 15. End/reopen | User answered “all works” to End and subsequent Start/map-reopen test. Focused offline lifecycle coverage passes. |
| 16. Final installed target | Patched canonical bundle reinstalled successfully (sequence 1896), with embedded server URL `https://www.goscenik.com`. Canonical source files remain unchanged. |
| 17. Cleanup recommendation | Retain restricted development key and isolated preview temporarily for retesting. Revoke key/delete project after remaining validation. No local key file; direct rejection test used ephemeral memory only. Local test browser and loopback server closed. |
| 18. Production hardening | Separate **PRODUCTION GOOGLE KEY API RESTRICTION AUDIT** remains open (35 APIs). No tightening performed. |
| 19. P0/P1/P2 | No new P0 demonstrated. P1 release-verification gap: driving/turns/rotation/reroute evidence absent. P2 evidence gap: required native startup URL log not captured; console transport failed. P2 follow-up: production key API audit and no independent per-key spending cap established. |
| 20. Production mutations | Customer Production mutations: NONE. Explicit infrastructure caveat: Vercel auto-created a keyless initial deployment labelled production inside the separate temporary project; current test alias targets Preview. Development project/key/env/deployments were created as authorized. |
| 21. Verdict | **NAVIGATION ARROW STILL REQUIRES CORRECTION** — stationary verification succeeds, but requested complete physical acceptance remains outstanding; this is not evidence of a newly observed arrow defect. |

Native startup URL log requirement remains unmet: first console attempt disconnected after launch; retry also produced an error without the startup URL. Target evidence is the signed/installed bundle configuration plus physical HTTPS page confirmation, not the requested native log line.

Focused checks: 13 tests pass, 54 assertions; Apple native patch check passes; isolated browser build succeeds. Repository source algorithms unchanged. No full suite or generic iOS rebuild rerun because only temporary test infrastructure/report were changed, and the existing patched signed Release bundle was reused and its temporary copy re-signed. `git diff --check` passes.
