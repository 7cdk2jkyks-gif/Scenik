# Safe physical Google Maps test environment — 12 September 2026

## 1. Exact rejection and local key identity

Physical capture on King Joe’s Iphone returned **RefererNotAllowedMapError**, followed by the generic gm_authFailure notification previously labelled GOOGLE_MAP_AUTH_REJECTED. Google defines this as an unauthorized referrer for the supplied key: [Maps JavaScript error reference](https://developers.google.com/maps/documentation/javascript/error-messages#referer-not-allowed-map-error).

The isolated local test uses `VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY` from the ignored `.env.production` file. Its SHA-256 fingerprint begins `e57948c797a5c0bf`. An in-memory equality check verified that this exact value was present in the temporary client bundle. No key value was printed. The test loader supplies that value directly; it does not invoke the application's server key endpoint or Supabase.

This is a **Maps JavaScript API HTTP-referrer authorization failure**, not a missing local environment value, missing native bridge, native iOS bundle restriction error, or reported API-enablement error. The observed error does not prove the key has no additional restrictions/issues. The local key's exact Google Cloud key-resource association was not independently matched by revealing its value; the named browser-key configuration below is therefore a separate read-only inventory finding, not a claimed cryptographic identity match.

## 2. Physical origin/referrer

Captured from the iPhone WebView:

| Field | Observed value |
|---|---|
| Origin | `http://192.168.1.213:4319` |
| Referrer received by same-origin diagnostic endpoint | `http://192.168.1.213:4319/` |
| document.referrer | empty — top-level wrapper navigation |
| Referrer policy | browser default |
| isSecureContext | **false** |
| Google error | **RefererNotAllowedMapError** |

The raw outbound HTTP header sent to Google's endpoint was not packet-captured. The observed origin/referrer and Google's explicit referrer rejection establish the failure category; an empty document.referrer does not mean requests to Google omit a Referer header.

The non-secure context is also unsuitable for reliable testing of Scenik's actual browser `watchPosition` path. Browser geolocation requires a secure context: [Geolocation API](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API). A native-only GPS preview would not validate that same path.

## 3. Read-only production browser-key restriction summary

Google Cloud project `scenik-503216`, key named **Scenik Browser Maps Key**. No Show key, Save, Rotate, Delete, Create or restriction-changing action was performed.

Purpose: browser Google Maps access. Application restriction: **Websites / HTTP referrers**.

Allowed referrers shown in the console:

- `https://goscenik.com/*`
- `https://www.goscenik.com/*`
- `https://scenik-git-main-scenik.vercel.app/*`
- `https://scenik-weld.vercel.app/*`
- `http://localhost:8080/*`

The LAN origin is absent. This existing list was not altered.

Allowed APIs: **35** — Address Validation API; Aerial View API; Air Quality API; Directions API; Distance Matrix API; Geocoding API; Geolocation API; Isochrones API; Map Management API; Map Tiles API; Maps 3D SDK for Android; Maps 3D SDK for iOS; Maps Elevation API; Maps Embed API; Maps Grounding Lite API; Maps JavaScript API; Maps Platform Datasets API; Maps SDK for Android; Maps SDK for iOS; Maps Static API; Navigation Connect API; Navigation SDK; Places Aggregate API; Places API; Places API (New); Places UI Kit; Pollen API; Roads API; Route Optimization API; Routes API; Solar API; Street View Publish API; Street View Static API; Time Zone API; Weather API.

This is much broader than the proposed physical map-only test needs. It is an audit finding, not permission to tighten or otherwise change production in this task.

The six-key inventory did not identify a dedicated development key. The narrower candidate named **API key 2** permits Maps JavaScript API and Places API (New), but is website-restricted to `goscenik.com`; it is not a verified test-origin key. Other key names alone do not establish safe development use. No existing key was repurposed.

## 4–5. Safest architecture and dev-key requirement

Recommended combination: **dedicated development browser key + dedicated HTTPS static preview**. A new key is required unless an independently verified equivalent development key is supplied later.

Use the current working-tree `ActiveNavigationDialog`, `ActiveNavigationMap`, `ScenicMap` and heading presenter. Serve a tiny static harness and approved precomputed route fixtures. Do not deploy the full release batch, authenticated app, Supabase integrations, purchase screens or server functions. Use real WebView GPS/course through the application's existing map component. No production account is needed.

Only Google Maps JavaScript requests are needed for the map/marker test. Geometry is a Maps JavaScript library, not a reason to authorize Routes, Geolocation, Roads or Places services. A test-specific loader should load only the required geometry library; it should not inherit the existing optional Places library or silently fall back to a production key.

## 6. Exact manual setup — requires separate approval/execution

Nothing below has been created or deployed.

1. Provision a separate static preview project in the user's hosting account. Proposed project name: **scenik-nav-physical-test-20260912**. Proposed exact hostname: **https://scenik-nav-physical-test-20260912.vercel.app**. This hostname has **not** been allocated or verified as available/owned. First verify the actual assigned hostname belongs to the user's new isolated project; do not authorize someone else's existing hostname or use a wildcard for all Vercel previews.
2. In a billing-enabled Google Cloud project with **Maps JavaScript API** enabled, create a key named **Scenik Navigation Physical DEV 20260912**. The existing Scenik billing project can hold a separately restricted key; a dedicated test project gives stronger administrative separation but entails additional explicitly approved setup. Do not change production key restrictions or application provider budgets.
3. Set **Application restrictions → Websites**. If the proposed hostname is successfully allocated to the user's project, the exact sole referrer entry is:

   `https://scenik-nav-physical-test-20260912.vercel.app/*`

   If the provider assigns a different hostname, substitute that exact owned hostname before creating/using the key. The restriction cannot be finalized safely until an owned HTTPS origin exists. Do not add `*`, `https://*.vercel.app/*`, production domains, arbitrary LAN ranges or unrestricted referrers.
4. Set **API restrictions → Restrict key → Maps JavaScript API only**. Do not choose None. Do not choose iOS application restrictions for this JavaScript/WebView map. Do not add Places, Routes, Roads, Google Geolocation or Navigation SDK APIs for the marker test. If a later test genuinely requires a separate API, review that separately first.
5. Store the value as **VITE_SCENIK_MAPS_TEST_BROWSER_KEY** in `/Users/joelewis/Developer/scenik/.env.maps-physical.local`, mode **0600**, or in the isolated preview project's environment configuration. This path was verified to match the repository's Git-ignore rules. Do not paste the value into chat or a source file. This proposed variable is dedicated to the test builder and is not currently consumed by the production application.
6. Configure the test builder to require that variable and fail when absent; no fallback to `.env.production`, `GOOGLE_API_KEY` or the production browser key. Browser keys necessarily reach the generated browser bundle, so security comes from the exact referrer/API restrictions. No server credentials or environment files should be published.
7. Publish only the inspected static harness output to the isolated preview after explicit approval. No production promotion, domain alias, Supabase environment, service-role key, RevenueCat/Paddle configuration or purchase flow. Set `Referrer-Policy: strict-origin-when-cross-origin` and `Permissions-Policy: geolocation=(self)`. Permit only necessary Google Maps network resources; disallow application backend/purchase endpoints in the test build.
8. Verify HTTPS certificate validity, exact origin, `isSecureContext === true`, map authorization and actual browser GPS on the iPhone before driving. A temporary copied/signed wrapper may target that exact origin; leave repository canonical Capacitor configuration unchanged.
9. After testing: delete/revoke the dedicated Google key, remove it from local/preview environments, delete the isolated preview deployment/project, remove temporary local artifacts and reinstall the canonical wrapper. Revocation should make any leftover generated bundle's key unusable. No secret rotation of production is required for this isolated test key.

Do not create a key briefly unrestricted and then distribute it. Set both restriction types before use. See [Google Maps security guidance](https://developers.google.com/maps/api-security-best-practices).

## 7. Why HTTPS is preferable

The observed LAN HTTP context is not secure and is rejected by the key. Adding LAN HTTP to a development key alone would address only authorization, not reliably validate WebView GPS. LAN access also disappears when driving out of the local network. A stable, narrowly restricted HTTPS preview supports mobile data and avoids weakening production or trusting ad hoc local certificates. It is a separate, reversible preview deployment—not permission to deploy the release batch.

## 8. Physical acceptance plan after authorization

1. Verify exact HTTPS origin, secure context, restricted dev key, successful map load and real browser GPS updates; ensure no production backend traffic.
2. Stationary: one orange neutral marker, no duplicate blue location dot; accuracy circle retained; End and restart work.
3. With a passenger operating the test, check moving arrow, straight road, left/right turns, roundabout, stop and resume. Compare real course and display orientation; verify no jitter, full-circle wrap or confidently wrong stationary heading.
4. Rotate/manipulate the actual map and check no double bearing. Test a precomputed route replacement to exercise map/session replacement. This does not certify a live rerouting algorithm or authorize new provider calls; a true end-to-end reroute needs a separately approved non-production route environment.
5. Tap End immediately, during progress and after replacement; confirm speech/GPS cleanup, retained route fixture and one session after restart. Force quit/reopen and confirm no hidden navigation resumes.
6. Record pass/fail for each case without exposing API keys or uploading personal GPS traces. Only then consider the driving acceptance gate satisfied.

No successful map or driving test occurred in this task; the physical run was diagnostic only.

## 9–11. Security, final state and verdict

- Production Google key restrictions unchanged by this task: **YES**. Console access was read-only; no key value was revealed.
- No unrestricted key created: **YES**; no key of any kind created.
- No Google key literal added to repository source. The existing ignored key was used only in the temporary diagnostic client bundle; this is not a new public deployment.
- Production mutations: **NONE**. No Supabase/Production 2 access, release deployment, routing/scoring/budget/auth/purchase changes, staging, commit or push.
- Repository canonical Capacitor source remains `https://www.goscenik.com`.
- Physical canonical wrapper successfully restored to `https://www.goscenik.com`. Temporary diagnostic server stopped.

**GOOGLE MAPS TEST ENVIRONMENT STILL BLOCKED** until an owned HTTPS preview and a properly restricted development key are approved and provisioned. The exact failure and a reversible setup path are now documented; production restrictions must not be weakened to bypass the gate.

Evidence retained locally: `/tmp/scenik-map-environment/physical-diagnostics.json`, `key-identity.json` (hash only), and `production-key-audit.json` (restriction metadata only). No key values are included in this report or those evidence files.
