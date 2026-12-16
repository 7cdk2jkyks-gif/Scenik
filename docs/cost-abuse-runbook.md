# Cost-abuse operations

## Emergency provider-spend stop

Trigger when provider calls or cost rise unexpectedly, an automated attack is suspected, or a
provider budget alert fires.

1. Set the server-only Production variable `SCENIK_PROVIDER_SPEND_DISABLED=true`.
2. Redeploy or reload the server environment as Vercel requires.
3. Confirm route generation, reverse geocoding, and speed lookup return
   `PROVIDER_SPEND_DISABLED`, and that their external-call counters fall to zero.
4. Confirm authentication, account access, saved journeys, and Community remain available.
5. Investigate categorical abuse logs, provider dashboards, and WAF activity. Do not collect raw
   addresses, IPs, tokens, user IDs, or route content.
6. Remove or set the variable to `false` only after the cause and containment are understood.

The switch must never use a `VITE_` name or be exposed to browser code.

## Required deployment order

1. Apply `20260906000200_cost_abuse_remediation.sql` after a recoverable database backup exists.
2. Create a random server-only `SCENIK_ABUSE_HASH_SECRET` of at least 32 characters.
3. Configure CAPTCHA and provider/WAF limits below.
4. Deploy the application code.
5. Verify limiter health with synthetic, non-provider requests before opening traffic.

Deploying the code before the migration and hash secret intentionally fails protected operations
closed.

## Supabase Auth configuration

- Require email confirmation.
- Enable either Supabase-supported Cloudflare Turnstile or hCaptcha. Configure the matching public
  site key as `VITE_SUPABASE_CAPTCHA_SITE_KEY`, provider as
  `VITE_SUPABASE_CAPTCHA_PROVIDER`, and set `VITE_SUPABASE_CAPTCHA_REQUIRED=true` only when the
  dashboard challenge is active. Keep the CAPTCHA secret only in Supabase.
- Start with 5 signup/anonymous-auth attempts per IP per hour, a 60-second confirmation resend
  cooldown, 5 password-reset emails per IP per hour, and 5 OTP/magic-link emails per IP per hour.
  Revisit using false-positive and abuse data.
- No resend, password-reset, OTP, invite, or email-sending magic-link UI currently exists. Admin
  `generateLink` in native Google authentication creates a link token but does not send email.
- Anonymous auth is used by “Continue as guest”; do not disable it without a product decision.

## Vercel WAF starting rules

Apply per source IP, with managed challenge before denial where supported:

| Surface                                   | Starting rate | Burst/action                      | False-positive note             |
| ----------------------------------------- | ------------: | --------------------------------- | ------------------------------- |
| Native Google exchange server function    |     30/10 min | burst 6, challenge then deny      | carrier NAT may share IPs       |
| Community/Profile public server functions |       120/min | burst 30, throttle                | offices and link previews       |
| Route/reverse/speed server functions      |        30/min | burst 10, deny obvious automation | paid household/NAT users        |
| Public price/browser metadata             |       120/min | burst 30, throttle                | pricing campaigns/link scanners |

TanStack multiplexes server functions through `__server`; match the server-function identifier/header
or request body in a tested preview rule rather than applying a blanket limit to every `__server`
request. Do not rate-limit static pages.

## Provider budgets and alerts

- Google Routes, Places, and Geocoding: separate API-key restrictions and daily quotas. Start with
  `max(2 × forecast daily use, one normal peak day)` capped at the maximum affordable daily spend;
  alert at 50%, 75%, 90%, and 100%. Routes remain at six, Places at fifteen, and geocodes at ten per
  generated journey in application code.
- Vercel and Supabase: alerts at 50%, 75%, 90%, and 100% of affordable monthly function,
  bandwidth, database, egress, MAU, and Auth-email budgets; alert separately on rate-limit denials.
- Email provider: daily hard cap based on forecast confirmed signups plus a small retry margin;
  alert at the same four thresholds.
- Paddle and RevenueCat: alert on request/webhook anomalies and transaction discrepancies; never
  authorize access from client state.
- Analytics: cap ingestion and alert on event-volume deviation. Abuse events must remain categorical.
- Overpass has no paid Scenik quota; retain the local timeout/rate limit and stop calls during abuse.
- Any future AI provider must be behind authoritative subscription access, the emergency switch,
  per-account and network limits, and a hard provider budget before launch.
