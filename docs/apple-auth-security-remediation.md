# Apple native credential remediation — 12 September 2026

## Result and limits

The dependency's Apple token logging and plaintext credential cache are removed. The physical Release authorization sheet opened and cancellation completed. The old Apple UserDefaults entry was present before testing and absent after initialization and in the final Release startup check. No Supabase session was created or production service queried.

**Final verdict: NOT READY for the requested unqualified client-audit sign-off.** The security correction is implemented and tested, but a successful real Apple-to-Supabase session exchange, nonce rejection by the service, and real account switching were not exercised. Those require an approved non-production auth environment; this task explicitly prohibited touching either production Supabase project. Automated auth regressions pass. Do not interpret the cancellation-path runtime scan as a successful-token runtime test.

## 1–3. Root cause, logging inventory and persisted fields

Dependency: `@capgo/capacitor-social-login` **8.3.38**, `ios/Sources/SocialLoginPlugin/AppleProvider.swift`. All original log calls below are inside the Alamofire-enabled implementation, with **no DEBUG boundary**, so they execute in both Debug and Release when their branch is reached.

Original upstream line locations (before this patch):

| Lines | Output / risk |
|---|---|
| 129 | Retrieval error interpolation |
| 152 | Entire serialized idToken/refreshToken/accessToken state |
| 157, 164, 170, 176, 184 | Serialization/retrieval status messages |
| 194 | Entire retrieved token dictionary |
| 289 | Decoded identity-token payload, potentially including user, email and nonce claims |
| 356 | User JSON serialization status |
| 375 | HTTP status |
| 380, 387 | Redirect URL and query items, potentially credentials/state/client secret |
| 470, 475 | Redirect parsing status |
| 482 | Arbitrary response body |
| 484 | Empty-response status |
| 491 | Raw networking error |
| 563, 565, 566 | Full access, refresh and identity tokens |
| 564 | Token expiry |
| 567 | Apple user identifier |
| 585 | Full networking response debug description |

No additional NSLog/debugPrint/os_log/Logger/helper logging was found in this Apple implementation or its SocialLoginPlugin bridge. All AppleProvider print calls were removed, including categorical ones. Error descriptions that interpolated arbitrary server/error payloads were replaced with fixed descriptions; native authorization errors preserve the numeric cancellation/failure code without userInfo.

Original UserDefaults fields:

- `AppleProviderSharedPrefs_0eda2642`: JSON containing **idToken**, **refreshToken**, **accessToken** — credential material. The canonical empty-redirect path saved the ID token and empty strings for the others. Redirect/token-exchange branches could store all three.
- `AppleUserInfo`: Apple user identifier → givenName/familyName. This is personal profile information, not a credential. Retained to preserve Apple's one-time name delivery fallback and per-user separation. It is not a preference and is not logged.
- Authorization code: returned in the response (or legacy accessToken response field); no separate durable code store found.
- Nonce: assigned to ASAuthorization request and potentially exposed by the old decoded-payload log; no separate nonce store found. Native ASAuthorization is not a browser OAuth callback; no newly introduced state/redirect verification is claimed. The old methods named persistState/retrieveState refer to token caching, not OAuth state.

## 4–7. Durable correction

The [current upstream AppleProvider source](https://raw.githubusercontent.com/Cap-go/capacitor-social-login/main/ios/Sources/SocialLoginPlugin/AppleProvider.swift) still contained the token logging and UserDefaults cache when reviewed. No compatible fixed upgrade was verified. No existing repository patch mechanism was present. A small maintained patch was therefore added, with no dependency upgrade or broad fork.

- `patches/capacitor-social-login-8.3.38-apple-security.patch` contains the reviewable source diff.
- `patches/apple-security-manifest.json` pins the version and exact before/after source hashes.
- `scripts/apply-apple-security-patch.cjs` applies only to the exact reviewed source, is idempotent, and fails on drift.
- Root `postinstall` applies it for normal dependency installation; `prebuild` checks it. Before direct Xcode builds or installations using disabled lifecycle scripts, run `node scripts/apply-apple-security-patch.cjs --check`. Never bypass a failed check. Future upgrades require a new review and manifest.
- Fresh upstream-source reapplication, repeat application and deliberate drift rejection all passed. Installed node_modules changes are generated from this tracked patch, not the sole copy of the fix.

Scenik uses the login result immediately in `supabase.auth.signInWithIdToken`, and does not use Apple getAuthorizationCode/isLoggedIn cached-provider APIs. Its durable account/session is owned by Supabase. No separate durable Apple credential store is required, so no new Keychain entry was introduced.

The provider now purges the old UserDefaults entry at construction, initialization, login, completion and logout. It does not read/migrate the old token contents or assign new token values to the provider's retained fields. The one-shot response remains available to the existing bridge callback. Completion is cleared before callback delivery. Logout is idempotent without a cached token. The plugin's unused cached Apple-token APIs consequently no longer supply an old token; Scenik's auth/logout/account-switching paths are unchanged.

Existing nonce preparation, native request, Supabase exchange, onboarding intent, redirect guards, entitlement handling and account ownership code were not edited. No extra redirect, network request, Keychain store, Capacitor Preferences credential write or client entitlement was added. Returned Swift/JavaScript token values necessarily live through callback/exchange; secure memory zeroization is not claimed.

## 8–10. Auth, Release logs and storage evidence

- Physical device: King Joe’s Iphone; isolated **Release-compiled, development-signed** wrapper. No Supabase/session calls in its temporary web page. User confirmed native Apple sheet opened and was cancelled.
- Captured console scan: previous Apple token-log patterns and JWT-like contents absent for launch/cancellation. Successful-token runtime path remains untested.
- Final generated Swift source hash matches the reviewed patch. Generic Debug and Release both compile successfully.
- Release bundle scan: previous Apple persist/retrieve/token/user/redirect log strings absent. No private-secret pattern, exact local secret, or server canary found after classifying 114 broad `sk_…` substring hits as embedded native identifiers.
- Physical preferences: old Apple credential entry **present before**, **absent after Apple initialization/cancellation**, **absent at final patched Release startup**. Copied device preferences were inspected without printing values and then deleted; only categorical evidence retained.
- Native executable test uses the installed provider's actual storage/finish methods with synthetic inputs and an isolated preferences suite. Legacy deletion, no new persistence, nil retained credentials, success delivery, failure delivery and completion release passed.
- Only remaining Apple UserDefaults write is the name fallback dictionary. Existing secure journey Keychain and Supabase session storage boundaries were unchanged. No exhaustive dump of the device Keychain or WebKit storage was performed; this evidence is specifically for the Apple provider cache.

## 11. Local secret permissions

`.env.new-supabase` and `.env.new-supabase.backup`: **0600**, contents unchanged by hash comparison, both still Git-ignored. Neither file's contents were printed or staged.

## 12. Manual Google browser-key checklist

No Google Console change was made. In the live key's credential settings, manually verify:

- Application restriction is **Websites / HTTP referrers**, restricted to intended production origins (including `https://www.goscenik.com/*`; add other origins only if genuinely used).
- No unrestricted wildcard or unnecessary development/preview origin is permitted on the production key.
- API restriction is **Restrict key**, listing only the browser APIs actually used, such as Maps JavaScript API and the required Places service. Do not grant server-only Routes or unrelated APIs simply because they are enabled in the project.
- Check usage metrics by credential to confirm expected APIs/referrers and investigate unexpected use. Keep server and browser keys separate.

Reference: [Google Maps API security guidance](https://developers.google.com/maps/api-security-best-practices). Referrer behavior in WebViews must be checked before changing restrictions; this task made no external change.

## 13–15. Verification

- Focused auth/web-auth/native Apple/onboarding/storage/subscription/RevenueCat/cost-abuse selection: **175 passed**, 22 files, 691 assertions.
- Full neutral suite: **822 passed**, 86 files, 1,815 assertions; network disabled.
- Synthetic native storage/completion test: **PASS**.
- TypeScript: **PASS**.
- ESLint: **0 errors**, six existing fast-refresh warnings.
- Production web build: **PASS**, synthetic public settings and disabled spending flags.
- Generic iOS Debug and Release: **BUILD SUCCEEDED**, including final startup cleanup change.
- Patch reproducibility, generated-source hash check, bundle scan, token-log scan, and `git diff --check`: **PASS**.

Tests do not establish a real successful provider exchange or live account switching. The first new static guard was corrected to distinguish the response DTO's refreshToken assignment from retained provider state; the final suite passes.

## 16. Exact task changes

Repository source:

- `package.json`
- `patches/capacitor-social-login-8.3.38-apple-security.patch` (new)
- `patches/apple-security-manifest.json` (new)
- `scripts/apply-apple-security-patch.cjs` (new)
- `scripts/test-apple-security-storage.py` (new)
- `src/lib/apple-provider-security.test.ts` (new)
- `docs/apple-auth-security-remediation.md` (new)

Generated/ignored local changes: patched node_modules AppleProvider.swift; owner-only permissions on the two ignored secret files. Existing unrelated working-tree changes were preserved. No lockfile dependency resolution changes.

## 17–19. External state, remaining issues and verdict

**Production mutations: NONE.** No deployments, Supabase calls, migrations, Google/Auth/RevenueCat configuration changes, staging, commits or pushes. Only the explicitly tested Apple authorization sheet was opened and cancelled.

P0: none identified. P1 logging/plaintext-cache defect: corrected in the local patched build. Remaining acceptance gap: real successful Apple/Supabase exchange and live account switching, including successful-token runtime evidence. P2 Google live key restrictions: manual verification remains. P2 local file permissions: corrected.

Final installed phone target: final patched canonical wrapper successfully installed, targeting `https://www.goscenik.com`. It was not launched against production. The isolated local preview server was stopped.

**NOT READY** for unqualified final acceptance until the outstanding real success-path validation is completed in an approved environment.
