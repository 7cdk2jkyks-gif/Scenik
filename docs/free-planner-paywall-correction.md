# Free planner / paywall timing correction

Implemented locally as an addendum to the onboarding and subscription redesign. No deployment, production configuration change, live purchase, test webhook, migration, or Git staging/commit/push was performed.

## 1. Why the paywall appeared too early

`PlanPage` redirected every resolved non-subscriber to `/pricing` on mount. Separate legacy controls locked moods and themes before generation. Theme choices also depended on a corridor recommendation query.

## 2. New entitlement boundary

Authenticated users now enter and configure `/plan` freely. The existing final journey CTA calls `planScenicRoute`. Its unchanged Production orchestration reads the authenticated user's server-owned subscription before any rate-limit reservation, generation budget reservation, geocoding, Routes, Places, or exploration callback. A `SCENIK_SUBSCRIPTION_REQUIRED` response stores the configured intent and opens `/pricing?from=planner`.

## 3. Free planner capabilities

Origin, current location, destination, stops, every canonical mood and theme, and the existing extra-time slider remain editable. Account onboarding defaults still populate an idle planner. Random selection uses the complete canonical lists. No routing or extra-time algorithm changed.

Free-user address inputs are plain editable inputs: Google/Places autocomplete is disabled. Device coordinates are retained locally; the server's address resolver accepts validated coordinate literals when generation is subsequently authorized. Theme configuration no longer makes a recommendation request. Existing Community, shared-route and settings access is unchanged.

## 4. Premium-only boundary

New live generation still requires server authority. Existing map presentation in the planner requires resolved premium access. Navigation entry also requires the existing server entitlement authorization before opening; paid narration remains gated. Premium users use the same generation CTA without an added paywall.

## 5. Provider-call evidence

The mounted real `PlanPage` test configures a non-subscriber's inputs and asserts zero server-function transport calls and zero provider callbacks. It submits twice in the same turn through the real `executeRouteGenerationOrchestration`: one entitlement request, zero provider callbacks, one contextual paywall navigation. A separate real address-input test types a location and waits past the debounce, asserting zero Google Maps loads.

Existing provider-boundary, metering, abuse-control and entitlement tests also pass with network access disabled by the test preload. These are executable local tests, not observations of live Production provider billing.

## 6. State preservation

The owner-bound draft includes origin, destination, stops, moods, themes and requested extra minutes. In-session planner state remains in memory. A minimal checkout draft is additionally retained in tab-scoped sessionStorage for web checkout reloads, with a one-hour expiry; it contains no credentials, generated routes or entitlement decision. Storage failure falls back to memory. Signing out clears it, and an owner mismatch deletes the prior owner's intent.

Contextual Not now returns to `/plan`, disarms automatic continuation and retains the configuration. The ordinary onboarding subscription screen still returns home.

## 7. After purchase

The existing native purchase/restore authority remains unchanged. Contextual pricing waits for fresh server-confirmed premium access and verifies the same current auth owner before arming continuation. Web checkout carries only bounded `from=planner` and `checkout=success` markers; neither grants access. The planner consumes the intent once before submission and re-enters the same server gate.

A synchronous busy guard suppresses rapid duplicate submissions. Deferred intent consumption survives React StrictMode effect replay without duplicate requests. Reopening the planner does not replay a consumed intent. Denial returns to the paywall; other failures retain the controls and require an explicit retry.

## 8. Verification

- Full suite: **915 passed, 0 failed**, 100 files, 2,273 assertions; live network forbidden.
- Mounted planner covers local location/editing, onboarding defaults, all preference categories, denial/paywall, Not now remount, activation continuation, rapid duplicate taps, StrictMode and subsequent remount.
- Draft tests cover preservation, account isolation, logout, expiry, malformed storage, checkout reload and one-use consumption.
- Real autocomplete test verifies no provider loader for free input.
- Coordinate parser verifies accepted coordinates and invalid geographic bounds.
- TypeScript: PASS.
- ESLint on changed files: PASS.
- `git diff --check`: PASS.
- Isolated Node 24 Production web build: PASS. Synthetic server-secret canaries absent from all 67 public build files.
- No new physical iPhone or real App Store/Paddle transaction test was performed for this addendum. The prior sprint's unsigned iOS builds are documented in the original report; these changes affect the web application and do not install a wrapper.

## 9. Authority regression

SHA-256 comparison against the sprint baseline confirms no changes to `routes.functions.ts`, route-generation orchestration/metering, subscription/product entitlement, RevenueCat client/authority/webhook, provider-cost boundary, route selection, Scenic Score, journey mode or corridor exploration. Existing subscription, sandbox-rejection, abuse, budget and routing regressions pass in the full suite. The address-resolver addition only recognizes locally captured coordinate literals; routing/scoring algorithms and +5/+10 behavior are unchanged.

Ready for owner review; not deployed.
