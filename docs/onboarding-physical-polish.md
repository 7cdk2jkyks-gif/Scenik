# Onboarding physical findings — corrections and verification

Later physical evidence and canonical-wrapper cleanup are recorded in [Compact summary and auth-button results](onboarding-summary-auth-physical-results.md). The pending statuses below describe the earlier test round.

Status: presentation corrections implemented; physical acceptance and exact Apple failure reproduction remain pending. No deployment, Production Supabase operation, migration, purchase, restore, external configuration change, staging, commit or push.

## Presentation corrections

Welcome now says “Scenik asks: ‘What’s the best way there?’”. Its route comparison remains. Make Scenik yours has no route graphic; three quiet decorative text chips give it a separate composition.

The shell uses one minimum viewport height and flex-distributed remaining space rather than independently estimated child viewport heights. It has no fixed-height clipping or vertical overflow suppression: content exceeding the viewport still grows and scrolls. CSS suppresses boundary overscroll on onboarding. Native content insets are `never` because the web screens already own safe-area padding, and native WKWebView/scroll-view background is cream (`#fbf0e0`) rather than the potentially black system background. Capacitor already disables native bounce; this remains unchanged. These changes require the rebuilt native wrapper and physical verification of safe areas beyond onboarding as well.

New onboarding offers Adventurous, Peaceful, Romantic, Joyful, Reflective and Curious. Mood cards have a 56 px minimum height at the default root size; they grow with text. The five original driving-priority options and their card sizing are unchanged. Selected legacy moods are appended when resuming/editing an existing draft so users can see and remove their actual stored selections.

The summary now uses a semantic description list containing selected values only, omitting empty categories. It has one Edit preferences action; the repeated mood/theme/time selectors are removed. The illustrative demo still derives its existing defaults and route sketch from preferences, without live route calls. No new questionnaire or routes were introduced.

## Canonical mood proof

`src/lib/journey-preferences.ts` retains every canonical mood and its discovery/search and evidence-scoring interpretation. Relaxed contributes natural/coastal/historic evidence, Energetic contributes active/adventure evidence, and Nostalgic contributes discovery/cultural evidence. `src/lib/scenic-score.ts` also uses Relaxed/Energetic in tags, and `src/lib/journey-timeline.ts` retains relaxed discovery terms. These files are byte-identical to task start.

Only `ONBOARDING_MOOD_OPTIONS` is shortlisted. `onboardingPreferencesSchema` continues to validate against the full `SCENIK_MOODS`. Tests prove Relaxed, Energetic and Nostalgic still parse and retain canonical interpretation. Storage version and keys are unchanged; no migration.

## Apple pre-presentation investigation

Captured physical console sessions for `com.GoScenik` on King Joe’s Iphone. The first launch found the temporary LAN server unavailable. After restarting the isolated server, device logs confirm the WKWebView loaded `http://192.168.1.213:4317`, Vite connected, and signed-out session restoration completed. No Apple button tap or provider attempt has yet appeared in these captured sessions. Therefore the screenshot’s exact failure cannot honestly be attributed to a concrete stage yet, and it is not classified as an OAuth callback failure.

Proven code defect corrected: native `ensureInit()` required both Google client IDs before initializing either provider. It now initializes only the requested provider and caches initialization per provider. Apple uses `SocialLogin.initialize({ apple: {} })`, independently of Google configuration. Google retains the same required IDs. The installed plugin implementation supports independent initialization; no dependency or external settings changed.

Another boundary under investigation: Apple nonce hashing requires `crypto.subtle.digest`, which may be unavailable on an HTTP LAN origin. Added an explicit fail-closed check and categorical `secure_crypto_unavailable` log before the provider call. Nonce randomness, SHA-256 hashing, provider nonce and Supabase exchange/verification remain intact; no insecure fallback was introduced.

Development-only preflight logs record provider, native/iOS detection, plugin availability, secure-context/digest availability and Google-configuration presence as booleans, never tokens or account data. Initialization and nonce failure stages log separately. Existing native-sheet and Supabase-stage logs distinguish actual provider presentation from later exchange.

Read the signed local build’s entitlements with `codesign`: `com.apple.developer.applesignin = [Default]` is present. Missing Apple capability is not supported by this build’s evidence. No signing/provisioning settings were changed. Provider presentation and successful authentication remain unproven until a physical attempt is captured. The user was asked to cancel any native sheet and not complete sign-in against the isolated test backend.

Apple and Google failures now use one inline error surface: `reportStageFailure` no longer also emits a toast. Preparing/opening status is hidden while an error is present. Existing cancellation classification, session handling and auth locks are unchanged.

## Verification

Browser tests used 393 × 852, isolated local state and placeholder backend credentials. They do not substitute for physical iOS evidence.

| Screen/check                                                    | Result                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------- |
| Welcome, default                                                | document height 852 = viewport 852, no overflow                     |
| Make Scenik yours, default                                      | 852/852; no route graphic                                           |
| First five-option question, default                             | 852/852                                                             |
| Six moods, with simulated 62 px top / 34 px bottom safe padding | 852/852 after compact-card correction                               |
| Selected-summary fixture                                        | 852/852; zero questionnaire controls; only four supplied categories |
| Page two, 184% root text enlargement                            | height 1318; width remains 393                                      |
| Summary, 184% root text enlargement                             | height 1481; width remains 393                                      |
| Browser errors                                                  | None                                                                |
| Focused tests                                                   | 147 passed, 0 failed, 16 files                                      |
| Frozen routing                                                  | 285 passed, 0 failed, 9 files                                       |
| Full neutral suite, fetch blocked                               | 787 passed, 0 failed, 79 files                                      |
| Production web build after final changes                        | Passed                                                              |
| Generic iOS Debug and temporary LAN Debug                       | Passed                                                              |
| Generic iOS Release                                             | Passed                                                              |
| Changed-file lint/format and git diff --check                   | Passed                                                              |

Maximum physical Dynamic Type is still pending; browser root-font enlargement is an accessibility stress test, not proof of iOS maximum Dynamic Type.

## Installed target and physical checklist

Updated development binary is installed on King Joe’s Iphone and targets `http://192.168.1.213:4317`. It contains the safe-area/background corrections. Both repository configuration files remain canonical: `https://www.goscenik.com`. A corrected canonical binary is saved at `/tmp/scenik-polish-canonical.app`. The local server uses placeholder Supabase credentials/loopback backend URL, with provider and ElevenLabs spending disabled. No external account actions were performed.

Pending physical checks:

1. At default text size, Welcome/short screens stay stable when fitting and show no black top/bottom boundaries; genuine overflow still scrolls.
2. Page two has no route graphic; mood choices are materially shorter; summary contains selections only.
3. At maximum Dynamic Type, long content and CTAs remain reachable by scrolling without clipping.
4. Tap Apple once with capture running; report sheet versus error. Cancel any sheet. Verify one error/status surface. Repeat Google only to verify presentation, without completing sign-in.
5. After physical testing, restore the installed canonical binary and stop the server. Until then, do not confuse its LAN target with the canonical repository configuration.

## Files changed this follow-up

- `capacitor.config.ts` and `ios/App/App/capacitor.config.json`: native safe-area/background settings; canonical URL retained.
- `src/styles.css`: viewport layout, overscroll styling, page-two motif and semantic summary styles.
- `src/components/onboarding/OnboardingIntroduction.tsx`: exact copy and separate page-two visual.
- `src/components/onboarding/OnboardingExperience.tsx`: selected-only summary/Edit and shortlisted mood presentation including legacy selections.
- `src/components/onboarding/OnboardingSelectionSummary.tsx`: new selected-value description list.
- `src/components/onboarding/PreferenceSelector.tsx`: optional compact mood sizing.
- `src/lib/onboarding-domain.ts`: presentation shortlist only; schema unchanged.
- `src/lib/onboarding-welcome.test.tsx`: updated copy assertion.
- `src/lib/onboarding-physical-polish.test.tsx`: six presentation/compatibility/auth-boundary checks.
- `src/lib/native-auth.ts`: independent provider initialization, secure-crypto guard and bounded diagnostics.
- `src/routes/auth.tsx`: single social-auth error/status surface.
- `docs/onboarding-physical-polish.md`: this report.

P0: none identified. P1: physical acceptance and concrete Apple failure reproduction are outstanding. P2: verify all native safe-area surfaces after changing inset ownership. Routing/scoring, payments, subscriptions, entitlement logic, callback security and existing stored values remain unchanged.
