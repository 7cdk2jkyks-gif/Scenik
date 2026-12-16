# Guest identity safety sprint — implementation and verification

18 September 2026. **GUEST IDENTITY CONVERSION SAFE — READY FOR NON-PRODUCTION AUTH ACCEPTANCE.** This verdict covers the local email identity proof and mocked social-provider boundaries. It is not authorization to enable or deploy the feature in Production. Conversion remains disabled by default until explicit configuration enables it.

## 1. Supported architecture

Email conversion uses the authenticated `updateUser({ email })` operation (our server makes its public REST equivalent, `PUT /auth/v1/user` with the guest's JWT), then `verifyOtp({ email, token, type: "email_change" })`. Normal `signInWithOtp` remains blocked for guests. No new permanent account is created and no data is migrated.

For native Apple/Google, the installed Supabase SDK supports `linkIdentity({ provider, token, nonce, options: { captchaToken } })`. This sends the existing user's bearer token and `link_identity: true` to `/token?grant_type=id_token`. The new native credential-acquisition helper does not call `nativeSignIn`, `signInWithIdToken`, or the existing Google admin/magic-link fallback. Nonce mismatches fail closed.

Web Apple/Google use authenticated `linkIdentity({ provider, options: { redirectTo, skipBrowserRedirect: true } })`. The server verifies guest ownership, the existing write budget and Turnstile first. Supabase generates owner-bound OAuth state. On return, the app checks the pending owner and verifies the linked identity through `getUser` before showing success. The callback uses an explicit server-only `SCENIK_GUEST_LINK_ORIGIN` and `/auth`, with no client-selected origin or Production fallback; it does not add an auth chooser loop.

Email/native verification runs in a separate **in-memory Supabase client**, copied from the existing guest session. A response claiming B cannot be published to the main application's auth listeners or caches: verified user ID, session user ID and identity owner must all equal A before adoption. Supabase remains the authentication authority; the temporary client neither creates application credentials nor persists tokens.

References: [anonymous users](https://supabase.com/docs/guides/auth/auth-anonymous), [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), [JavaScript linkIdentity](https://supabase.com/docs/reference/javascript/auth-linkidentity). Installed SDK transport was also exercised directly with fake provider responses, rather than relying only on wrapper mocks.

## 2. Required Auth setting

OAuth linking requires **Manual identity linking enabled** (`GOTRUE_SECURITY_MANUAL_LINKING_ENABLED=true` for self-hosted Auth). Keep anonymous sign-ins and the Email provider enabled. Email confirmations remain enabled, email OTP length is 8, and secure email change remains enabled. Do not enable email autoconfirm to make conversion easier.

The pinned server source places the manual-linking guard on `/user/identities` and native ID-token linking; the authenticated email-update operation is supported separately. This task enabled the documented manual-linking setting only in the disposable backend. No Production setting was read remotely or changed.

## 3. Real local email result

A fresh PostgreSQL 17 cluster, version-pinned Supabase Auth **v2.195.0** built from official source, loopback Auth proxy and in-memory SMTP catcher were used. The Auth version matches the repository's cached version metadata; it is not a fresh Production inspection. No Docker or hosted test project was available. The downloaded official Go archive was SHA-256 checked before building. All test requests were restricted to `127.0.0.1`; no actual email, Apple, Google, Maps, RevenueCat or Turnstile provider was called.

Local settings: manual linking and anonymous/email auth enabled; confirmations enabled; secure email change enabled; 8-digit OTP; expiry 600 seconds. The local send interval was 1 second to keep synthetic tests bounded; Production's intended 60-second interval was not changed. Local Auth CAPTCHA was disabled because no external CAPTCHA provider was called; application CAPTCHA behavior was tested with deterministic responses.

The executable proof is `scripts/verify-guest-conversion-local.ts`. It hard-codes only the disposable loopback service/database addresses, uses a synthetic public key, rejects non-test fetch targets, and never uses an Auth admin endpoint. PostgreSQL access creates/inspects synthetic fixtures and expires a synthetic pending token for the expiry test. It never reassigns fixture owners or modifies user identity to manufacture success.

## 4–5. Apple and Google result

Both have implemented native and web linking paths. Native obtains a provider token with a cryptographic nonce, invokes supported linking on the in-memory candidate client, checks permanent A plus the appropriate identity, rechecks the active app owner, and adopts only A. Google conversion has **no audience-repair/admin fallback**: an unacceptable test-provider audience is a configuration failure.

Mocked installed-SDK tests prove the actual native HTTP payload, guest bearer header, CAPTCHA propagation, same-ID result and collision preservation for each provider. Web tests prove the installed SDK sends the verified caller's header to `/user/identities/authorize`, uses the intended provider/redirect and does not create a session at authorization start. Real provider consent, native plugin behavior, browser OAuth callback and provider configuration remain for non-production physical acceptance.

## 6. Same-user-ID evidence

The real local proof reported:

```json
{
  "authVersion": "v2.195.0",
  "beforeOwner": "8fd5c6ed-b7fa-4a26-91ae-ea83c5cc2c30",
  "afterOwner": "8fd5c6ed-b7fa-4a26-91ae-ea83c5cc2c30",
  "anonymousBefore": true,
  "anonymousAfter": false,
  "emailIdentityAttached": true,
  "duplicateUsersCreatedByConversion": 0,
  "unchangedOwnerFixtures": 7
}
```

These are disposable synthetic IDs, not customer identifiers. A separate synthetic permanent B was deliberately created to test collisions/account switching. User counts were compared before and after A's conversion; conversion created no extra user. No OTP, refresh token, access token, nonce or secret appears in this evidence.

## 7. Ownership evidence

Seven owner-bound fixture kinds represented profile, journey preferences, planner state, saved journey, saved search, achievement and subscription reference. Their complete sorted JSON snapshot was identical before/after conversion and every owner remained A. An RLS policy using `auth.uid()` allowed A to read its seven records and prevented A/B cross-reads. App planner-session tests separately proved no reset during conversion and no B access to A's planner state.

These are representative fixtures in an isolated table, **not a claim that a full copy of Production's schema was migrated or that real paid entitlements were exercised**. Existing application regression tests cover profile/preferences, saved data, subscription identity, native storage, deletion and account switching. The conversion code writes no application data, changes no owner column, and does not call purchases/restores. Successful app continuation uses the original UUID, preserving the existing account-scoped cache/planner and subscription identity boundaries.

## 8. Collision behavior and customer resolution

Local Auth rejected A's attempt to attach B's email; A remained anonymous with the same ID and fixtures, B remained intact, and the user count did not change. Apple/Google collision responses were tested through both wrapper and installed-SDK mocks. There is no automatic sign-in to B, merge, copy, overwrite or fallback.

Customer copy: “We couldn’t link this sign-in method. Your guest journeys are still here. Try another method or return to your journeys.” No B identity or account-existence details are displayed. Different failures use the same generic response. This does not claim to conceal all observable behavior of Supabase's underlying authenticated API.

The chooser offers another method and Return to your journeys. Failure help warns that signing out of a guest can make its journeys inaccessible. It does not silently sign out to resolve a collision. Recommended deliberate existing-account flow: retain the guest while choosing another unused identity, or return to the app and make an explicit decision to leave that guest before signing into another account. Automatic merging is out of scope and absent.

## 9. CAPTCHA and abuse controls

- Existing anonymous signup still propagates `captchaToken` and fails closed when required.
- Email linking requires an authenticated guest, the existing `account_write` server budget, and server-validated Turnstile before `PUT /user`.
- Web OAuth linking has the same server gate before the owner-bound authorization request.
- Native linking sends the challenge token to Supabase's supported `linkIdentity` ID-token operation.
- The conversion UI always requires a Turnstile challenge; missing provider/site-key configuration shows unavailable. Tokens are cleared and the widget is remounted after consumed attempts. The widget uses action `guest-conversion`.
- Siteverify checks success, exact allowed hostname and exact action; missing server secret/hostnames, denied challenge, provider outage or invalid response fails closed. Secrets are only used in `.server.ts`.
- The existing normal auth and guest-creation CAPTCHA configuration was not disabled or altered. No key was printed.

**Boundary limitation:** Supabase v2.195.0's raw authenticated `PUT /user` endpoint requires an authenticated user and applies provider rate limits, but does not itself have CAPTCHA middleware. The Scenik server gate protects Scenik's operation; it cannot make the publicly addressable Auth endpoint require CAPTCHA. Direct raw-API abuse should be included in non-production acceptance and rate-budget review. Claiming that the SDK supports `captchaToken` on `updateUser` would be false; this implementation does not do so.

Reference: [Supabase CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha), [rate limits](https://supabase.com/docs/guides/auth/rate-limits).

## 10. Failure and interruption recovery

Wrong/expired email OTPs were verified against the real local backend, leaving anonymous A intact. Mocked network/provider/CAPTCHA failure, cancelled Apple/Google and unexpected owner responses never adopted a candidate session. The active app owner is checked again after the native provider sheet closes, protecting an account switch while the app was backgrounded.

A durable marker stores only `{ ownerId, provider, startedAt }`, not email or auth material. It is a navigation hint, never proof of identity. On return/focus, `getUser` must prove permanent A with the expected identity; then the SDK refreshes the session. The real backend test completed verification in a detached client, reconstructed the app from its earlier guest session (simulated termination), and recovered permanent A successfully. Physical app suspension/termination remains a device acceptance step.

If verification has not completed, the guest remains usable and can re-enter email/request a new code. Failed operations do not clear guest state or planner data. Failure to remove a stale recovery hint does not misreport an already verified conversion as failed.

## 11. Account-switching result

Real local sequence: permanent A → logout → passwordless B → logout → passwordless A. IDs matched the intended owners. RLS returned zero A-owned records while B was active, then A's seven records after A returned. Application tests separately verify planner isolation and existing logout/native-cache/subscription identity behavior. No account-owned data is read from a pending marker.

## 12. Customer UX

Guest use remains available without premature conversion. The guest banner says **Keep my Scenik** and opens the same `/auth` destination. With the rollout flag enabled and the guest session restored, it renders one inline conversion chooser: Apple, Google, email. Email opens the code flow; success shows **Your Scenik is saved** and Continue to your journeys. Return to your journeys is always available before completion. No password UI, repeated auth-chooser navigation or automatic logout was added.

The controls retain labels, error alerts, numeric eight-digit AutoFill input, wrapping copy, flexible button/input heights and keyboard scrolling. This sprint provides the physical acceptance procedure below; it does not claim new physical VoiceOver/Dynamic Type evidence.

## 13–16. Verification

| Check                                 | Result                                                                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Focused new executable tests          | 42 passed across 3 files, including UX source contracts and callback-origin validation                                                                                                                                    |
| Real local Auth/PostgreSQL proof      | Passed: same A, email identity, unchanged seven fixtures, no duplicate, collision, wrong/expired OTP, RLS switching and interruption recovery                                                                             |
| Full neutral suite                    | 895 passed, 0 failed, 95 files; 2,140 assertions                                                                                                                                                                          |
| Requested regression domains          | Auth, onboarding, planner personalization, saved routes/searches, switching/deletion, CAPTCHA, subscription identity, native storage included                                                                             |
| Separate frozen routing               | 285 passed, 0 failed, 9 files                                                                                                                                                                                             |
| Frozen routing source                 | No task changes                                                                                                                                                                                                           |
| TypeScript                            | Passed after correcting the test fetch-stub type                                                                                                                                                                          |
| Changed-file ESLint                   | Passed                                                                                                                                                                                                                    |
| Full-source ESLint                    | Existing unrelated `no-empty` at `src/lib/navigation-reroute.server.test.ts:44`; six existing Fast Refresh warnings. Generated `ios/DerivedData/**` excluded to avoid its previously identified broken framework symlink. |
| Production web build                  | Passed                                                                                                                                                                                                                    |
| Generic iOS Debug + Release           | Both passed, signing disabled, no deployment                                                                                                                                                                              |
| Formatting / diff check / secret scan | Passed; no private credential or server CAPTCHA secret in public bundles                                                                                                                                                  |

The disposable Auth, mail/proxy and PostgreSQL processes were stopped after verification. Temporary fixtures and sanitized proof remain local for review.

Logs: `/tmp/scenik-guest-*.log`. The local integration proof is `/tmp/scenik-guest-backend/proof.log` while the temporary backend exists. Normal iOS builds still reference their existing hosted source, so they do not prove that a physical device is running these local web changes.

## 17. Exact sprint files

- `src/lib/guest-conversion.ts` — owner verification, candidate adoption, recovery and safe errors.
- `src/lib/guest-conversion.server.ts` — CAPTCHA-checked email operation and authenticated REST update.
- `src/lib/guest-conversion.functions.ts` — authenticated server wiring for email/web linking.
- `src/integrations/supabase/guest-candidate.ts` — in-memory public-client factory.
- `src/components/GuestAccountConversion.tsx` — opt-in conversion UI.
- `src/components/SupabaseCaptcha.tsx` — optional Turnstile action.
- `src/lib/native-auth.ts` — credential-only native acquisition for linking; existing sign-in implementation retained.
- `src/routes/auth.tsx` — gated guest conversion/restoration entry.
- `src/routes/_authenticated/route.tsx` — Keep my Scenik entry.
- `src/lib/guest-conversion.test.ts` — domain, failure, recovery, CAPTCHA and state tests.
- `src/lib/guest-conversion-sdk.test.ts` — installed SDK native/web transport tests.
- `src/lib/guest-conversion-ux.test.tsx` — UI/routing source contracts.
- `scripts/verify-guest-conversion-local.ts` — loopback-only real backend proof.
- `docs/guest-identity-conversion.md` — this report.
- `docs/passwordless-email-auth.md` — link to this follow-up report; historical results retained.

Existing passwordless work and unrelated dirty-worktree changes were preserved. Source hashes and a porcelain status snapshot were captured at sprint start. No existing auth/routing service was deployed and no migration file was added or modified.

## 18. Future settings and exact non-production acceptance procedure

Do these only in a separately authorized **non-production** environment first.

1. Provision/identify a disposable project with an unmistakably different project URL/reference. Use only synthetic test users and provider test accounts. Apply the app schema there under separate authorization if full-schema fixtures are required. Never reuse Production service credentials.
2. Enable anonymous signup, Email auth and manual identity linking. Keep Confirm email and secure email change on; set OTP length 8 and expiry 600 seconds. Use a 60-second send interval and deliberate conservative project/IP send/verify limits. Enable dedicated non-production Turnstile. Use OTP-only Confirm signup, Magic Link and Change Email templates containing `{{ .Token }}`. Do not autoconfirm.
3. Supply only the disposable project's public URL/key to the test web/native build. Set `VITE_SCENIK_GUEST_CONVERSION_ENABLED=true` and `SCENIK_GUEST_CONVERSION_ENABLED=true` in that test environment. Keep existing `VITE_SUPABASE_CAPTCHA_PROVIDER=turnstile`, public site key and required=true. Add server-only `SCENIK_GUEST_LINK_TURNSTILE_SECRET` for the same **test** widget and `SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES` as an explicit comma-separated test-host allowlist. The widget action must be `guest-conversion`. Preserve the existing abuse-control secret/budget setup. Missing settings must leave linking unavailable.
4. Set up test SMTP/local mail capture or a separately authorized non-production sender. This sprint configured only an in-memory loopback catcher. No Production SMTP, Resend, domain/DNS or Vercel setting was changed.
5. For web providers, set server-only `SCENIK_GUEST_LINK_ORIGIN` to the explicit HTTPS test origin (no path/query/hash), then configure dedicated Apple/Google test OAuth clients and the disposable Supabase callback. Allow the test application `/auth` return URL. For native, use test-appropriate bundle/client IDs and accepted token audiences, nonce enforcement and the existing Apple plugin security patch. Never enable an audience-bypass fallback.
6. Run the test app over an appropriate secure test origin on a physical iPhone. Verify the displayed build/environment before signing in. Do not point the canonical Production wrapper at a test server or vice versa.
7. **Email:** create guest A through Turnstile; record only its UUID. Seed/read owner-bound fixture rows for every real supported app table; record counts/hashes and subscription reference without making purchases. Keep my Scenik → email → complete challenge → send → 8-digit code → verify. Confirm server user ID A, `is_anonymous=false`, email identity `user_id=A`, one user row and unchanged fixture hashes. Confirm app planner/saved content and account ownership. Test wrong, expired, reused code, resend before/after 60 seconds, denied/replayed CAPTCHA, missing secret and network loss. Repeat with app backgrounded/terminated before and after backend verification.
8. **Apple:** new synthetic guest with fixtures → Keep my Scenik → challenge → native Apple test account. Confirm permanent same UUID with Apple identity and unchanged data. Cancel the sheet, fail nonce/audience validation, interrupt network/background/termination, and attempt a test Apple identity already bound to B. None may select B or use a normal sign-in fallback. Repeat the web redirect path and inspect the verified callback owner.
9. **Google:** repeat the Apple matrix using a Google test account. Include a token with an unacceptable audience; it must fail without calling the Google admin/magic-link sign-in bridge. Test both native and web return paths.
10. **Switching:** A converted → logout → B → logout → A. Check real table RLS, caches, planner state, native storage and subscription identity at each step. B sees none of A's records. No premium entitlement is granted from client state.
11. Check default/maximum Dynamic Type, VoiceOver focus/error announcements, software keyboard and code AutoFill. Confirm there is one chooser and a safe guest escape. Record pass/fail evidence without tokens, codes or customer data.
12. Review direct authenticated Supabase `/user` behavior and provider rate limits: the application Turnstile gate is not a global replacement for Supabase endpoint controls. Confirm the remaining platform behavior meets the accepted abuse policy before Production enablement.

**Production 2 later:** manual identity linking must be enabled if currently off; retain anonymous/email providers, confirmation semantics, eight-digit OTP, CAPTCHA and rate limits; configure OTP Change Email template as well as ordinary OTP templates. Validate Apple/Google accepted audiences and existing allowlists rather than weakening them. App rollout additionally needs the above server-only Turnstile and callback-origin settings and client/server feature flags in the appropriate future deployment. No setting was applied in this sprint. The feature flag is a rollout switch, not an auth/security authority.

## 19. Production mutations

**NONE.** No Production 2 call/configuration/migration/user mutation, no Production Vercel modification, no deployment, no real customer credentials/accounts, no stage/commit/push. Only the isolated disposable local database received migrations and synthetic records. No real provider was called by the verification harness.

## 20. Remaining priorities

- **P0:** None found in the implemented/tested boundaries. Unexpected candidate owner changes fail before app adoption; no data-copy path exists.
- **P1 Production release gate:** Execute real non-production native/web Apple/Google and live Turnstile acceptance, including callback owner, native audiences, provider collisions and direct Auth rate-limit behavior. Mocked provider results are not real-provider proof.
- **P1 Production release gate:** Run the full-schema physical matrix with real application tables and test subscription identity; the local ownership proof uses representative fixtures, not real paid accounts.
- **P2:** Physical VoiceOver/Dynamic Type/keyboard/AutoFill and actual suspension/termination evidence. Existing unrelated whole-repository lint issue remains.
- The normal guest blocker remains the default when the conversion flag is absent; only explicit non-production enablement should be used next.

## 21. Verdict

**GUEST IDENTITY CONVERSION SAFE — READY FOR NON-PRODUCTION AUTH ACCEPTANCE.** Email same-owner conversion is proven against a real isolated Supabase Auth instance. Native/social boundaries are implemented and mock-verified, with real-provider/physical acceptance explicitly pending. This is not a Production-ready verdict.
