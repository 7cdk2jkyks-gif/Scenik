# Scenik first-launch welcome — ready for physical retest

**FIRST-LAUNCH WELCOME READY FOR PHYSICAL RETEST.** Implemented and verified locally; not deployed. No Production Supabase access, migrations, purchases, restores, external configuration changes, staging, commits or pushes occurred. No device installation was performed for this change.

## Previous problem and new experience

Signed-out users at the home entry saw “Take the Scenik route” and “Plan my drive” before learning what Scenik was or why it would ask preference questions. The onboarding itself also had two less-focused introduction screens.

The existing home URL now presents the onboarding experience for signed-out users after the existing session check. It initially shows a neutral opening state, preventing a flash of the product-home treatment. Authenticated home presentation and OAuth callback redirects remain unchanged. No routes or route-generation logic were added or changed.

## Final copy and CTA decisions

**Welcome to Scenik.**

Ordinary navigation asks:
“What’s the fastest way there?”

Scenik asks:
“What’s the better way there?”

With the time you have and the things you love, Scenik shapes a journey worth remembering.

CTA: **Continue** — advances immediately to the reason for personalisation, without implying a real drive, trial or purchase.

**Make Scenik yours.**

Every driver enjoys different roads.

A few quick choices about what you love will shape the journeys Scenik creates for you.

CTA: **Shape my Scenik** — begins the existing “What makes a drive worth taking?” question. This fits the product's existing language about shaping journeys and describes the investment more clearly than “Make it mine”.

Neither introductory screen collects account information, requests location, invokes a provider, shows question progress or advertises a subscription. Account creation remains after the existing preference investment and demonstration.

## State, returning users and replay

- The existing version-1 `welcome` and `idea` screen identifiers are reused. The version, preference values, validation, draft key, expiry, progress indices, persistence and ownership handoff are unchanged.
- Fresh signed-out state starts at Welcome. A valid saved draft resumes its existing screen. The introductory screens are not counted among the seven preference questions.
- Existing authenticated users retain the home/planner/product-policy path. Authenticated users deliberately opening onboarding skip introductory presentation when they have no later saved progress. Account/ready handoff screens are preserved when present.
- The Settings link carries only an in-app history-state hint, `onboardingEntry: "replay"`. Replay starts at the first question and its Back control cannot return to the first-launch introduction. It does not display preferences from an unrelated anonymous draft.
- That history hint is presentation only. It cannot grant access, authenticate a user, claim subscription activation, or bypass the existing validated account handoff. There is no `hasSeenWelcome` key or new local product authority.
- Existing replay persistence semantics are preserved; this change does not introduce a new preference-editing API or alter the existing keep-existing-account-preferences policy.

## Post-activation arrival

The required arrival already exists in the pricing screen: the existing purchase flow awaits `waitForServerPremium`; only the `active` result enters the “Welcome to Scenik. The road just opened up.” presentation. Its CTA enters `/plan`.

That logic and its copy are unchanged. The first-launch screen now introduces the idea; the existing post-activation screen remains the arrival into the real product. No purchase or trial was executed to verify it in this task. The existing activation and handoff tests passed and the relevant production files are byte-for-byte unchanged from the start of this task.

## Visuals, motion and accessibility

The two screens use existing cream, burnt-orange and dark-brown tokens, serif headings, restrained rounded controls and a simple decorative direct/scenic route motif. There is no photography or new image dependency. The line draws once, and the content settles subtly; CTAs never wait for animation.

`prefers-reduced-motion` explicitly disables the new animation, leaves the full route visible and avoids movement. This uses the same media-query path respected by iOS WebKit; no native motion or voice architecture changed. Onboarding transitions no longer request smooth programmatic scrolling.

Headings receive programmatic focus on transitions. Decorative SVGs are hidden from accessibility APIs. Buttons retain large tap targets, wrap with enlarged text, and screens use minimum height with normal document scrolling rather than a clipped fixed-height panel. Existing Dynamic Type text-adjust rules remain in force.

The existing consent dialog previously covered the welcome CTA on a fresh phone-sized browser. Its display is deferred while an introduction/opening screen is mounted, then restored on the first question. This is CSS presentation only: the consent key, grant/deny handlers, default opt-out behavior, analytics initialization and privacy notice text are unchanged.

## Analytics

Three existing-consent-gated events were added: `onboarding_welcome_viewed`, `onboarding_welcome_continued`, and `onboarding_personalization_started`. All use empty property schemas. Tests confirm that answers, identity, coordinates and arbitrary text are discarded. With unknown or denied consent, the existing capture wrapper does not send them. The introduction does not ask users to accept analytics.

## Verification results

| Check                                                                                          | Result                                                                                                                                             |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| New welcome/state/copy/privacy/accessibility tests                                             | 10 passed                                                                                                                                          |
| Focused onboarding, auth, subscription, Dynamic Type, narration, planner and cost-abuse suites | 153 passed across 21 files                                                                                                                         |
| Full neutral regression, network blocked                                                       | 780 passed, 0 failed, 78 files                                                                                                                     |
| Frozen routing                                                                                 | 285 passed, 0 failed, 9 files                                                                                                                      |
| Production web build                                                                           | Passed after the final UI change                                                                                                                   |
| Generic iOS Debug build                                                                        | Passed, signing disabled; normal Scenik/Main storyboard, no audition flag                                                                          |
| Changed-file ESLint                                                                            | Passed                                                                                                                                             |
| Changed-file Prettier                                                                          | Passed                                                                                                                                             |
| `git diff --check`                                                                             | Passed                                                                                                                                             |
| Full ESLint                                                                                    | Existing generated Xcode/dependency and unrelated source failures: 7,969 errors, 12 warnings                                                       |
| Full Prettier                                                                                  | 15 existing unrelated files need formatting                                                                                                        |
| Additional TypeScript no-emit diagnostic                                                       | Not clean: existing route search typing and missing Bun test declarations; the new Bun tests inherit the existing test-type limitation             |
| Provider-call/customer terminology scan                                                        | No provider/auth/location calls or payment/AI terminology in the introduction component                                                            |
| Routing/security scope scan                                                                    | Canonical onboarding schema, auth logic, OAuth redirect effect, route tree, route generation, pricing, planner and subscription controls unchanged |

The new focused test file is `src/lib/onboarding-welcome.test.tsx`. The neutral harness links the current source outside the repository's Bun configuration, blocks `fetch`, and runs with ElevenLabs spending disabled. Logs are under `/tmp/scenik-welcome-*`.

The browser used local placeholder backend settings, disabled provider spending, and blocked external HTTPS requests. Observed checks:

- Fresh home renders Welcome, with only Continue and no question progress.
- Continue renders Make Scenik yours; Shape my Scenik opens question 1 of 7.
- Reload resumes the existing introduction position.
- An isolated replay history-state fixture opens question 1, without a Back control into Welcome.
- At 320px and 184% root text enlargement, content and CTA scroll normally and horizontal scroll width remains 320px.
- Reduced-motion computed animation is `none`; focus moves to the current heading.
- No browser errors or server-function requests were observed during those checks.

Desktop Chromium text enlargement is a layout stress test, not a substitute for physical iOS Dynamic Type or VoiceOver acceptance.

## Exact files changed by this task

1. `src/components/onboarding/OnboardingIntroduction.tsx` — two presentation screens and neutral opening state.
2. `src/components/onboarding/OnboardingExperience.tsx` — presentation entry selection, existing-state integration, focus and immediate scrolling.
3. `src/lib/onboarding-welcome.ts` — presentation-only selection helpers and typed replay hint.
4. `src/lib/onboarding-welcome.test.tsx` — ten focused tests.
5. `src/routes/index.tsx` — signed-out home presentation, preserving existing auth and OAuth logic.
6. `src/routes/_authenticated/settings.tsx` — replay hint on the existing onboarding link.
7. `src/components/ConsentBanner.tsx` — CSS marker only, for deferring its display during the introduction.
8. `src/lib/analytics/events.ts` — three bounded event names.
9. `src/lib/analytics/privacy.ts` — empty schemas for those names.
10. `src/styles.css` — introduction layout, route motif, motion and consent-display treatment.
11. `docs/first-launch-welcome-retest.md` — this report.

Pre-existing working-tree changes, including the Apple voice audition utility, were preserved. Native source, migrations and external configuration were not changed in this task.

## Physical retest

Use a normal local/development iOS build pointed at a local or approved non-production host. The currently installed Apple voice audition build does not display this web experience. The generic build produced here was not installed and still uses the normal shell configuration; do not use the production hosted URL to test these undeployed changes.

Prepare a fresh **test-only** local origin/session with no authenticated test user and no version-1 onboarding draft. Do not clear real account data or use Production Supabase. Use the existing development-build workflow to connect the native shell to the local host. Account/payment steps require an already-approved non-production test environment; otherwise stop at the account screen. Do not simulate access by changing local storage.

1. Launch: see **Welcome to Scenik**, not the planner-home treatment. Explain what it offers in your own words.
2. Tap **Continue**: see **Make Scenik yours** and understand why the choices matter.
3. Tap **Shape my Scenik**: begin question **1 of 7**. The existing consent prompt may now appear; declining must not prevent onboarding.
4. Complete the seven existing questions. Check selection limits and optional companions.
5. Continue through driving style/result → illustrative comparison/demo → Journey Sketch → static demo result → narration preview.
6. Check that account creation still comes after that investment and uses the existing consent/auth handoff.
7. In the approved non-production environment only, continue account → paywall/test trial → server-confirmed activation. Verify pending/failed activation cannot enter the arrival screen.
8. On confirmed access, see **Welcome to Scenik. The road just opened up.** Enter the real planner/home.
9. Relaunch with the existing subscriber session: do not replay the first-launch introduction. Check the current non-subscriber policy with a separate authenticated test account.
10. From Settings, choose **Personalise my Scenik**: begin questions directly, without the Welcome introduction. Check a different test account does not inherit anonymous replay answers.
11. Repeat introduction navigation with VoiceOver, maximum iOS Dynamic Type and Reduce Motion. Confirm focus, scrolling, tap targets, visible complete route motif and no animation delay.

## Remaining P0/P1/P2

- **P0:** None found in the scoped change.
- **P1:** None found in local verification. The live account/purchase/activation flow was intentionally not exercised under the no-Production/no-purchase constraints.
- **P2:** Physical VoiceOver/Dynamic Type/reduced-motion and emotional arrival acceptance remain pending. Existing repository-wide lint/formatting and type-check debt remain outside this scope.

**Does it feel like the user has ARRIVED somewhere after subscribing?**
