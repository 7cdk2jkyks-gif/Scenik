# Scenik V1 passwordless email auth — implementation and release report

Follow-up: the guest identity sprint now proves same-owner email conversion locally and implements gated social linking. See [guest identity conversion](guest-identity-conversion.md) for the current guest-conversion status; the original sprint results below are retained as history.
Local implementation: 18 September 2026. **Verdict: NOT READY.** The ordinary email OTP flow is implemented and locally validated. Guest identity conversion is intentionally blocked rather than replacing its owner. Hosted email delivery, real existing-user identity reuse, and physical iOS accessibility verification remain release gates. No production service was mutated.

## 1. Previous architecture and affected inventory

- `src/routes/auth.tsx`: standalone and onboarding email/password form, sign-in/signup toggle, six-character password minimum, confirmation-link toast, CAPTCHA for signup, Apple/Google and guest choices. Signup previously navigated even when Supabase returned no session.
- `src/lib/auth-attempt-coordinator.ts`: `signUp` and `signInWithPassword` wrapper; shared same-frame concurrency lock and guest/social executors.
- `src/lib/auth-hardening.ts`: email error mapping previously revealed an existing account and included password/confirmation guidance.
- `src/lib/web-auth.ts`, `native-auth.ts`, `native-auth-transition.ts`, native Google bridge and Apple security patch: OAuth return intent, allowlisted callback, native identity exchange and canonical session restoration. These implementations remain unchanged.
- `src/components/onboarding/OnboardingExperience.tsx`, `onboarding-domain.ts`, `onboarding.functions.ts`: authenticated preference handoff, owner-bound persistence, then draft removal. Unchanged.
- `src/routes/_authenticated/route.tsx`, `authenticated-route-entry.ts`, `offline-cache.ts`, `planner-session.ts`, planner defaults and loaders: owner activation, cache isolation, defaults and logout cleanup. Only the guest account-link destination changed.
- Guest accounts are real Supabase anonymous users, not a local pseudo-login. The old “Create an account” link reopened ordinary authentication and could replace the anonymous owner.
- No separate forgot-password, reset-password, confirm-password, password-reset server function or password recovery route was found in current customer code. Provider capabilities were not deleted.
- Affected tests: coordinator, auth hardening, cost-abuse economic simulations, onboarding route source contracts; new OTP boundary/integration tests. Privacy copy no longer recommends a Scenik password.

## 2. New architecture

The existing public Supabase client sends `signInWithOtp({ email, options: { shouldCreateUser: true, captchaToken } })`. It verifies `verifyOtp({ email, token, type: "email" })`. No privileged credential, custom token issuer, database identity lookup, custom email sender, or parallel auth state was introduced. Verification must return a non-anonymous user and matching session user before navigation.

## 3. Email-entry UX

Account choices are Apple, Google, email and guest. Email opens a dedicated screen with “Email address”, “We’ll send you a code to continue.” and “Send code”. Existing onboarding consent handoff remains. Email is trimmed/lowercased, syntax/length validated, and the existing disposable-domain policy retained. Back returns to account choices.

## 4. OTP-entry UX

“Check your email”, masked recipient, one labelled eight-digit input, Verify, Resend code, Change email. Uses numeric input mode, `autocomplete="one-time-code"`, preserves leading zeroes, strips non-digits, and keeps OTP only in component memory. Eight digits match the Production 2 inspection supplied in the request; this task did not independently inspect or modify that project. The configuration contract must be reconfirmed before release.

## 5. Send, verify and continuation

Requests share the existing auth-attempt lock. Request success only opens code entry; it never navigates as authenticated. Successful verification uses Supabase's existing session persistence/events, marks native auth completion when applicable, and uses the existing bounded return path. Onboarding returns to its authenticated handoff, validates/persists preferences and removes the draft only after success. Planner entry continues through the existing owner activation and fresh-default loaders. No routing/provider computation was added.

## 6. Resend behavior

The client displays 60 seconds, matching the Supabase default per-email request interval and the proposed release setting. The timer begins at request attempt, including uncertain failures. Change email/back does not reset it. A fresh CAPTCHA widget/token is required for another send when CAPTCHA is configured. Supabase Auth independently enforces per-email, project and IP limits, so page reloads or timer manipulation cannot remove server protection. A stricter live platform setting can still reject after the UI timer; the fixed rate-limit message fails safely. The current live interval was not inspected.

## 7. Existing email users

The same request supports new and existing identities. There is no signup/sign-in branch based on account existence and no account lookup. Supabase documents that an email identity supports password and passwordless sign-in. The real SDK with a fake HTTP transport verifies the `/otp` → `/verify` contract and retention of an existing canonical user ID. This is **not** a live Supabase identity-reuse proof. A disposable non-production confirmed password account must be tested against a real Auth instance before release; compare user ID, identity count and owned records before/after. Also test an unconfirmed disposable account. No users were deleted, recreated or merged.

## 8. Guest upgrade

**Blocked, with a visible explanation and Return to your journeys action.** Both send and verify check the active Supabase session and refuse ordinary email sign-in for an anonymous owner. Social choices similarly refuse to replace a guest; choosing guest again reuses an active session. Guest data and entitlement ownership are not reassigned.

The supported future conversion is `updateUser({ email })`, then `verifyOtp({ email, token, type: "email_change" })`, retaining the anonymous user's ID. Supabase documents manual identity linking as a prerequisite. The installed SDK's `updateUser` accepts no CAPTCHA token, unlike the current signup and new OTP-send path. This task does not silently substitute an unprotected email-send path. Validate the authenticated linking endpoint's abuse controls and a supported CAPTCHA enforcement strategy before implementing/enabling conversion. Configuration alone does not complete this work. An email already owned by another account must fail generically while retaining the guest; merging owners requires a separate explicit policy and implementation.

## 9. Removed password surfaces

Removed customer password field/minimum, sign-in/signup toggle, password API wrapper, confirmation-link success toast, and password/account-enumerating error messages. There are no new dead routes. The privacy security paragraph now refers to email verification and securing the email account. The support page's general advice not to send secrets remains appropriate.

## 10. CAPTCHA

Existing public provider/site-key/required configuration is retained. Send passes the challenge token through the public Supabase SDK. Required challenges fail closed when absent; missing widget configuration is visibly unavailable. Tokens are cleared and widgets remounted after send attempts, including failures. Guest creation retains CAPTCHA; retries also refresh it. Verification continues through Supabase's rate-limited verification endpoint. No secret or public CAPTCHA key was printed or changed. Live Turnstile/SMTP integration was not exercised.

## 11. Security result

No OTP logging or persistent OTP storage was added. Email is not sent to analytics. Unknown, existing-account, missing-account and confirmation errors use the same generic message; invalid/expired codes and rate limits have fixed messages. No service-role or CAPTCHA secret was added client-side. Existing auth authority, RLS, logout, owner cache and planner isolation tests passed. A→B and logout behavior remain covered by the full suite. Anonymous owner replacement is blocked, not merged. Source/client-output secret-pattern and known-private-environment-value scans passed; these are targeted scans, not a credential-history audit.

## 12. Accessibility result

Browser-verified: email screen, invalid email constraint, code screen, recipient masking, expiry/error feedback, resend expiry and restart, Change email preserving cooldown, accessible control labels and no captured browser console errors. At a 390×450 CSS-pixel viewport, body width stayed 390 with scrollable content, representing limited space with a keyboard. Inputs and email-flow buttons use flexible heights, at least 44px targets, wrapping copy, alert semantics, associated labels and keyboard/AutoFill attributes.

**Not verified on a physical device:** default/max iOS Dynamic Type, actual software keyboard, VoiceOver announcements/focus and Mail/SMS code AutoFill. A constrained desktop viewport and source assertions are not substitutes for these tests. Existing Dynamic Type mapping regressions passed. These checks remain required.

## 13–16. Verification results

| Check                                                | Result                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Focused OTP/auth/cost-abuse/onboarding tests         | 39 passed, 0 failed, 5 files                                                                                                                                                                                            |
| Full neutral suite, external fetch blocked           | 853 passed, 0 failed, 92 files                                                                                                                                                                                          |
| Included regression domains                          | Auth, onboarding, planner personalization, account switching/deletion, subscriptions, native storage, CAPTCHA, cost-abuse and routing                                                                                   |
| Separate frozen-routing suite                        | 285 passed, 0 failed, 9 files                                                                                                                                                                                           |
| Frozen production routing files vs task-start hashes | No changes                                                                                                                                                                                                              |
| TypeScript                                           | Passed                                                                                                                                                                                                                  |
| ESLint on every changed TS/TSX file                  | Passed                                                                                                                                                                                                                  |
| Whole-repository ESLint                              | Blocked by a broken generated iOS framework path; with `ios/DerivedData/**` excluded, one pre-existing `no-empty` error at `src/lib/navigation-reroute.server.test.ts:44` and six existing Fast Refresh warnings remain |
| Production web build                                 | Passed                                                                                                                                                                                                                  |
| Generic iOS Debug, signing disabled                  | Passed                                                                                                                                                                                                                  |
| Generic iOS Release, signing disabled                | Passed                                                                                                                                                                                                                  |
| Changed-file formatting                              | Passed                                                                                                                                                                                                                  |
| `git diff --check`                                   | Passed                                                                                                                                                                                                                  |
| Targeted secret scan                                 | Passed                                                                                                                                                                                                                  |

Build/test logs are `/tmp/scenik-otp-*.log`. iOS builds compile the existing wrapper and do not demonstrate that its hosted production URL runs the new local web code. No Capacitor production URL was changed. Neutral test transport rejects external fetch; the SDK test injects its own fake response transport. Browser tests used localhost dummy Auth with no real account or email. The Xcode build required approved access to normal local package/compiler caches.

## 17. Exact task files

1. `src/routes/auth.tsx`
2. `src/routes/_authenticated/route.tsx`
3. `src/routes/privacy.tsx`
4. `src/lib/email-otp.ts` — new
5. `src/lib/email-otp.test.ts` — new
6. `src/lib/auth-attempt-coordinator.ts`
7. `src/lib/auth-attempt-coordinator.test.ts`
8. `src/lib/auth-hardening.ts`
9. `src/lib/auth-hardening.test.ts`
10. `src/lib/cost-abuse-economic.test.ts`
11. `src/routes/-onboarding-preview.test.ts`
12. `docs/passwordless-email-auth.md` — new

The workspace already had extensive tracked and untracked work. Task-start source hashes were used to distinguish these changes. No unrelated source changes were made and no files were staged.

## 18. Production 2 configuration plan — future authorized work only

These are target settings, not claims about current values. Validate in a disposable non-production Auth instance first.

| Setting                                | Required target/action                                                                                                                                                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email provider                         | **Enabled**. Do not disable the shared Email provider to remove password UX; OTP depends on it. Leave provider password capabilities untouched.                                                          |
| Allow new users to sign up             | Enabled for V1 new-account OTP. Client uses `shouldCreateUser: true`.                                                                                                                                    |
| Confirm email                          | **Enabled**. OTP verification supplies proof of possession; do not disable email confirmation to suppress an extra link.                                                                                 |
| Email OTP length                       | **8**, retain/reconfirm the inspected value. Client contract is `EMAIL_OTP_LENGTH = 8`.                                                                                                                  |
| Email OTP expiry                       | Proposed release target **600 seconds**. This also affects other email-token workflows; validate those effects before applying.                                                                          |
| Email send minimum interval            | **60 seconds** per email. If already stricter, preserve it and align the UI constant before release.                                                                                                     |
| Project/IP send and verify rate limits | Preserve all existing stricter limits. Inspect/export exact current values first; do not increase them merely to make a test pass. Set any SMTP-volume budget deliberately within existing abuse policy. |
| Magic Link email template              | Replace link-based body with the code template below.                                                                                                                                                    |
| Confirm signup email template          | Use the same code template, covering new/unconfirmed identities; verify the new-user branch on the deployed Auth version. No second application-level confirmation is sent.                              |
| Anonymous sign-ins                     | Preserve existing state; do not disable while guest sessions exist.                                                                                                                                      |
| Manual identity linking                | Required for a future guest conversion path. Do not enable solely expecting this blocked implementation to start converting guests. Validate controls and implement the owner-preserving path first.     |
| Change Email template                  | When guest linking is implemented, use `{{ .Token }}` for `email_change`; preserve secure email-change semantics for permanent users.                                                                    |
| CAPTCHA                                | Keep Turnstile enabled in Supabase, retain the stored private secret, existing public site key and required=true. Validate domain coverage for web/native hosted origins.                                |
| Apple/Google                           | No provider, callback, scope or extra Scenik email-verification change.                                                                                                                                  |
| Redirect URLs, Vercel and native URL   | No change required for typed email OTP; preserve existing OAuth allowlists.                                                                                                                              |

Suggested subject for both ordinary OTP templates: **Your Scenik sign-in code**.

```html
<h2>Your Scenik code</h2>
<p>Enter this code in Scenik to continue:</p>
<p style="font-size: 28px; letter-spacing: 4px">{{ .Token }}</p>
<p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>
```

Do not include `{{ .ConfirmationURL }}` alongside the code. Ensure text and HTML parts agree. Template expiry copy must match the configured expiry. Test confirmed existing, unconfirmed existing, new, expired, reused and superseded codes, plus account collisions and server cooldown, before approving release.

## 19. Required Resend configuration — not performed

Verify the selected sending domain in Resend using its supplied DNS records (SPF/DKIM; add an appropriate DMARC policy). Use a verified Scenik sender, e.g. `auth@goscenik.com` only if that domain/address is approved and verified, with sender name `Scenik`. Create a sending credential restricted to that domain where supported. Configure Supabase Auth custom SMTP with host `smtp.resend.com`, port **465**, username **resend**, and the Resend API key as SMTP password. Store that credential only in Supabase SMTP configuration, never in Vite, client code or this report. No Vercel Resend environment variable or separate app email sender is needed for this SMTP architecture. Keep delivery/link tracking off for auth messages and verify delivery, bounce handling and rate budgets. Configure templates in Supabase, which continues to generate and validate every OTP.

## 20. Production mutations

**NONE.** No Production 2 configuration/user/data mutations, Vercel changes, Resend setup, deployment, staging, commit or push. No real OTP was sent. Local builds, local fake Auth, source edits and public documentation reads only.

## 21. Remaining priorities

- **P0:** None discovered in the implemented local flow; live verification remains outstanding.
- **P1:** Guest upgrade is unavailable pending supported identity linking plus validated abuse/CAPTCHA enforcement. This is implementation work, not only production configuration.
- **P1 release gate:** Real non-production Auth validation of new/existing/unconfirmed identities, templates, eight-digit codes, server rate limits, Turnstile and canonical owner preservation. Mock evidence does not prove deployed-provider behavior.
- **P2 release gate:** Physical iOS maximum/default Dynamic Type, VoiceOver, real keyboard and AutoFill verification.
- **P2 existing repository issue:** Whole-source ESLint's unrelated empty catch and generated-framework traversal failure; task files are clean.

## 22. Final verdict

**NOT READY.** The ordinary email OTP implementation is ready for review, but the complete requested V1 experience cannot yet be certified ready for production configuration.

Primary references checked during implementation:

- [Supabase passwordless email](https://supabase.com/docs/guides/auth/auth-email-passwordless)
- [Supabase users and supported sign-in methods](https://supabase.com/docs/guides/auth/users)
- [Anonymous identity conversion and collisions](https://supabase.com/docs/guides/auth/auth-anonymous)
- [Supabase rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Resend SMTP with Supabase](https://resend.com/docs/send-with-supabase-smtp)
