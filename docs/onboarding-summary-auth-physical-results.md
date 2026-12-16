# Compact summary and physical auth-button results

The requested summary and auth tap paths are physically verified on King Joe’s Iphone. OAuth completion is not claimed: both social providers stop before presentation for specific isolated-LAN limitations. Nothing was deployed, and no Production Supabase operation, migration, account creation, purchase, external configuration change, staging, commit or push was performed.

## Summary before and after

The previous summary rendered seven full-width bordered rows plus introductory copy, a sample-stop graphic and separate actions. With all seven categories populated, a 393 × 852 browser viewport and simulated 62 px top/34 px bottom safe areas, its document height was **1,058 px**, and the primary CTA occupied **950–998 px**: entirely below the fold.

The revised card groups Mood and Theme in two columns when readable, gives Extra time one clear line group, and places the remaining selected preferences in a compact secondary section with one divider. Secondary category names remain available to assistive technology without adding visual rows. Empty categories and unselected values are omitted. Removed redundant summary intro/stop graphic; the route sketch remains on its existing next screen. The dominant primary CTA is followed by the secondary Edit preferences text action. No sticky positioning, reduced text size or fixed-height clipping was introduced.

With the **same answers and safe-area fixture**, document height is **852 px** and the primary CTA occupies **624–672 px**, fully visible without scrolling. At 184% browser root-text enlargement, content grows to **1,463 px**, keeps a 393 px width without horizontal overflow, and the CTA can be scrolled into view. The auto-fit primary grid reflows to one column when needed. This browser stress test is separate from actual iOS maximum Dynamic Type.

Physical confirmation: the user answered **“yes all good”** to default-size CTA visibility and maximum Dynamic Type scrolling/reachability without clipping or horizontal overflow. Existing native cream background and web-owned safe-area handling remain unchanged. Static onboarding headings no longer draw an outline when focused programmatically; focus remains available to screen readers and interactive controls keep their keyboard focus treatment.

## Physical button traces and exact outcomes

The user confirmed terms had been checked in the original report. Capture was reconnected after a transient device connection reset and the temporary local server restarted. The enabled-button traces below show the current behavior; they do not prove the cause of an earlier unrecorded no-op.

| Method | Device trace                                                                                                                                                               | Physical observation / cause                                                                                                                                                                                                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email  | Terms true; email hit rectangle; button disabled=false; BUTTON target; handler receives email; native iOS auth page mounts                                                 | User confirmed **“yes opens it”**: email/password UI is visible, with no provider chooser. No current wiring failure reproduced; email has no OAuth dependency.                                                                                                                                               |
| Apple  | Terms true; enabled BUTTON hit; Apple handler; auth page; native Apple invocation; native=true, ios=true, pluginAvailable=true; SocialLogin initialization succeeds        | User reported **“error”**. `secureContext=false`, `nonceDigestAvailable=false`, then `stage=nonce`, `reason=secure_crypto_unavailable`. HTTP LAN origin lacks the digest API needed for nonce preparation. Failure is **before the Apple sheet**, not a callback failure. Nonce security remains fail-closed. |
| Google | Terms true; enabled BUTTON hit; handler; storage_saved; navigation_started; auth destination with Google/onboarding intent; native Google invocation; navigation_completed | User confirmed **“yes error page”**. Bridge/native detection succeed. Both Google client-configuration presence booleans are false; initialization then fails. This isolated local test environment has no Google client IDs. Failure is **before provider presentation**, not a callback failure.            |

No successful provider authentication or Supabase token exchange was attempted. The local backend was a placeholder loopback URL, with provider and ElevenLabs spending disabled. Sign in with Apple entitlement had already been verified in the signed wrapper. No redirect allowlist, nonce verification, auth security, provider configuration or external account setting was relaxed to make the test pass.

### No-op safeguards and immediate feedback

The original handler returned for unchecked terms, synchronously wrote sessionStorage and ignored the navigation promise. With terms checked, the current physical captures show actual handler and route execution, so intercepted taps/disabled buttons were not reproduced in these attempts. The exact historical cause remains unproven.

The action now immediately displays a method-specific Opening status, prevents concurrent taps, awaits navigation, and shows one clear inline error on rejection. Optional storage failure cannot silently prevent navigation: the requested method-specific auth page still opens, with terms visibly unchecked for renewed consent. Consent reads are pure; cleanup occurs after React commits rather than inside a state initializer. The existing pressed-scale feedback is retained, including reduced-motion behavior. No generic provider chooser is added to email, Apple or Google method-specific routes.

Development-only pointer diagnostics record acceptedTerms, button-method hit rectangles, disabled state and target tag. Action logs record storage/navigation stages; destination logs record only bounded method/intent. No coordinates, tokens, email addresses or user preference contents are logged. Production bundling removes the development trace bodies.

## Verification

- Full neutral regression: **794 passed, 0 failed, 80 files**, fetch blocked.
- Final focused onboarding/auth/Dynamic Type tests: **89 passed, 0 failed, 11 files**.
- Added seven functional auth-navigation boundary tests: method/intent preservation for all three methods, pure consent reads, storage denial, navigation failure, unchecked terms, and preview return intent.
- Existing presentation tests verify selected-only summary and legacy mood compatibility.
- Production web build: passed; final post-type-adjustment verification recorded in `/tmp/scenik-summary-build-verified.log`.
- Changed-file ESLint, Prettier and `git diff --check`: passed.
- TypeScript diagnostic: the changed production files are clean after explicitly supplying the optional OAuth-error search field. Repository-wide checking still reports unrelated existing errors and missing Bun test declarations; no global-clean claim.
- Native source/configuration is unchanged in this follow-up; reused the previously verified Debug wrapper, including canonical URL, cream background and web safe-area ownership.

Browser fixture data was synthetic, and browser checks were explicitly kept separate from user-confirmed physical results. Screenshot: `scenik-summary-compact.png` in the task visualization directory. Logs: `/tmp/scenik-summary-*`.

## Cleanup and final installed target

Reinstalled and launched the saved corrected canonical wrapper, bundle ID `com.GoScenik`, on King Joe’s Iphone. **Final installed server target: `https://www.goscenik.com`.** Both repository configuration files also retain that exact URL. The temporary LAN server was stopped and browser verification session closed. The hosted site does not contain these uncommitted web changes; no deployment was performed.

## Files changed in this follow-up

- `src/components/onboarding/OnboardingSelectionSummary.tsx`: compact primary/secondary selected-preferences card.
- `src/components/onboarding/OnboardingExperience.tsx`: compressed summary/action grouping and visible, traced auth navigation lifecycle.
- `src/styles.css`: compact reflowing summary styles and border-free static heading focus.
- `src/lib/onboarding-auth-navigation.ts`: new consent-storage and method-specific navigation boundary.
- `src/lib/onboarding-auth-navigation.test.ts`: seven functional regression tests.
- `src/routes/auth.tsx`: pure consent initialization, post-commit cleanup, visible consent fallback and bounded destination diagnostics.
- `src/routes/-onboarding-preview.test.ts`: updated source assertions for the extracted navigation boundary.
- `docs/onboarding-summary-auth-physical-results.md`: this report.
- `docs/onboarding-physical-polish.md`: link to these later physical findings.

Prior routing/scoring, native launch, subscription/payment, mood compatibility, welcome copy/page-two motif, native background, duplicate-error and startup-polish changes are preserved. No native or external configuration was changed in this follow-up.

Remaining: full Apple/Google authentication on an approved configured secure environment is outside this isolated test result. The prior unrecorded no-op cannot be assigned a historical root cause; all three requested current physical action paths are now verified.
