# Email OTP configuration — local correction, hosted activation pending

Scenik requests `signInWithOtp({ email, options: { shouldCreateUser: true, captchaToken } })`
and verifies the entered eight digits with `verifyOtp({ email, token, type: "email" })`.
The API name does not select code versus link delivery: the email template does.

The local Supabase configuration now sets `auth.email.otp_length = 8` and uses
`supabase/templates/email-otp.html` for BOTH Confirmation and Magic Link emails.
The template renders `{{ .Token }}` without `ConfirmationURL` or `TokenHash`.
This covers new and existing email accounts; verification stays inside Scenik.
CAPTCHA, SMTP, rate limits and the existing safe retry handling are unchanged.

## Redirect/deep-link audit

- Canonical wrapper: bundle identifier `com.GoScenik`, server `https://www.goscenik.com`.
- Its registered URL scheme in `ios/App/App/Info.plist` is `goscenik`, not the bundle ID.
- The email's optional `goscenik://auth` link opens the installed Scenik wrapper;
  it contains no credential and does not consume the OTP. The user returns to the
  pending code-entry screen. On a cold launch the user may need to open email
  sign-in again; no session is created by opening this link.
- AppDelegate forwards URL opens to Capacitor. There is no app-level Supabase
  magic-link/session callback consumer. Therefore do NOT switch the email back
  to a verification link merely by adding a native redirect: it would not
  complete in-app authentication. No such flow is required by token entry.
- Native Apple/Google sign-in uses native identity tokens; web OAuth keeps its
  existing web return path. These flows are not changed by this correction.
- Local redirect allowlist includes the exact native return URL and canonical
  web `/auth` URL, with no wildcard redirect. No hosted allowlist was inspected
  or modified in this local-only task.

## Hosted activation (not performed)

On Production 2 `kfvbqoldaiwcjboyqydo`, the Confirmation and Magic Link template
bodies must both be replaced with this reviewed template and the eight-digit OTP
setting checked. Do not push the whole local config: its project_id/site_url are
local/legacy settings, not a Production deployment target. No email was sent.
Until the hosted templates are applied in a separately authorized configuration
step, Production will continue sending its current link email.

Reference: https://supabase.com/docs/reference/javascript/auth-signinwithotp
