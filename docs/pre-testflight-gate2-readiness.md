# Scenik Pre-TestFlight Gate 2 readiness

Evidence date: 6 September 2026. This is a technical product inventory and manual review worksheet, not legal advice.

## Factual data and provider inventory

| Area                                      | Processed and purpose                                                                                                                            | Location / identity / retention                                                                 | External party                                                     | Disclosure status                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------- |
| Account and profile                       | Email, auth identity, optional display name/bio, preferences, Terms state; authentication and personalisation                                    | Supabase, account-bound, until deletion subject to provider/legal records                       | Supabase; Apple/Google when selected                               | Corrected                                                      |
| Journey planning                          | Typed origin/destination, geocoded coordinates, required stops, moods/themes, extra time, route geometry, distance/duration, evidence and scores | Server request; saved routes are account-bound in Supabase; current planner result is in-memory | Google Maps Platform; Overpass for road data                       | Corrected                                                      |
| Current location                          | Precise foreground fixes for current-location selection, progress and navigation                                                                 | In-session; not a server-side location-history product                                          | Apple/Capacitor location services; Google route services as needed | Corrected; verify device prompt                                |
| Onboarding/preferences                    | Selected journey preferences and progress                                                                                                        | Pre-auth draft in browser/session storage; account-bound profile after handoff                  | Supabase after sign-in                                             | Corrected at user-facing level                                 |
| Community/UGC                             | Public routes, profile text/avatar URL metadata, comments, ratings, likes and reports                                                            | Account-bound Supabase records until deletion/moderation, subject to shared-content handling    | Supabase                                                           | Terms cover ownership/licence/reporting; legal review remains  |
| Subscription/payment                      | Product, provider, status, period and entitlement metadata; no full card data                                                                    | Account-bound server records; provider retains transaction records                              | Apple/StoreKit and RevenueCat on iOS; Paddle on web                | Corrected                                                      |
| Analytics                                 | Consented allow-listed events and coarse context                                                                                                 | PostHog only when configured and consented; no autocapture/replay                               | EU-hosted PostHog                                                  | Corrected                                                      |
| Premium speech (dormant until configured) | Only the bounded spoken maneuver, narration, or authenticated Settings preview line; no account identity, coordinates, or route payload          | Ephemeral server processing with bounded, short-lived audio cache                               | ElevenLabs, with immediate local-device speech fallback            | Privacy/App Store disclosures require review before activation |
| Abuse/security                            | Pseudonymous HMAC-derived signals, rate-limit counters and request metadata                                                                      | Server-side security processing; account-bound where authenticated                              | Hosting/database infrastructure                                    | Corrected at appropriate level                                 |
| Protected native cache                    | Latest authorized journey and owner state                                                                                                        | Account-bound encrypted native file/Keychain context; fail-closed, no plaintext fallback        | Local iOS storage                                                  | Corrected at appropriate level                                 |
| Browser/device storage                    | Auth/session state, consent, onboarding draft, preferences and achievements                                                                      | Local/session storage; device-scoped unless account ownership is enforced                       | Supabase auth library and browser/device                           | Corrected                                                      |
| Marketing                                 | No marketing email/SMS program or marketing opt-in                                                                                               | None                                                                                            | None                                                               | No marketing-consent implication found                         |
| Deletion                                  | Auth identity and Scenik-controlled account data through server-authorized cascade; local sensitive state cleared                                | Permanent account action; billing-provider records/cancellation are separate                    | Supabase, Apple/Paddle records remain governed by provider         | Corrected                                                      |

## AI runtime classification

- Route generation, scenic scoring, route selection, evidence, explanations, and narration: **no active AI/LLM calls**.
- `generateScenicRoute`, `getWaypointFacts`, `recommendThemes`, and their shared AI text helper in `ai-gateway.server.ts`: **dead/unused launch architecture**. Public server wrappers return deterministic fallback values.
- `getSpeedLimitKmh`: **active runtime**, but uses Overpass road data rather than an AI provider.
- AI-related test doubles: **test only**.

## Apple App Privacy worksheet

| Apple category       | Collected / linked / tracking                                                                                                       | Purpose                                   | Confidence                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------- |
| Contact info: email  | Yes / linked / no tracking                                                                                                          | Account functionality, support            | CONFIDENT                               |
| User ID              | Yes / linked / no tracking                                                                                                          | Authentication, entitlement, security     | CONFIDENT                               |
| Precise location     | Processed for requested navigation; collection classification needs Apple-form interpretation / linked during session / no tracking | App functionality                         | REQUIRES MANUAL/LEGAL REVIEW            |
| User content         | Yes / linked / no tracking                                                                                                          | Community and saved-journey functionality | CONFIDENT                               |
| Purchases            | Subscription metadata yes / linked / no tracking                                                                                    | Entitlement and app functionality         | CONFIDENT                               |
| Search/journey data  | Typed locations and journey choices yes / linked when saved or authenticated / no tracking                                          | App functionality                         | CONFIDENT                               |
| Usage data           | Only if PostHog configured and consented / may be linked / no tracking                                                              | Analytics                                 | CONFIDENT, confirm Production key state |
| Diagnostics/security | Request metadata and pseudonymous security signals / may be linked / no tracking                                                    | Fraud prevention/security, reliability    | REQUIRES MANUAL/LEGAL REVIEW            |

No advertising SDK, cross-app tracking, Meta Pixel, Google Analytics, contact-list, health, biometric, microphone, or photo-library collection was found.

## Apple age-rating factual inputs

- User-generated content: yes (public routes, profiles, comments, ratings, reports); reporting/moderation paths exist.
- Location/navigation: yes. Purchases/subscriptions: yes.
- Unrestricted web access: no general-purpose browser was found; limited external legal/payment links exist.
- Gambling, contests, violence, sexual content, alcohol/drugs, advertising: no product feature found.
- Current stated minimum age: 16. Technical DOB/age gate: none.
- **REQUIRES MANUAL/LEGAL REVIEW:** select the App Store rating and assess whether under-16 wording/enforcement is sufficient for a UGC product.

## Subscription review checklist

- Product IDs: `com.GoScenik.premium.monthly`, `com.GoScenik.premium.annual`; entitlement `premium`; offering `default`.
- Repository has monthly/annual selection, localized StoreKit/RevenueCat metadata, Restore Purchases, manage/cancel paths, auto-renew copy, Terms and Privacy links.
- Seven-day language is conditional on verified store eligibility and duration.
- Account deletion explicitly does not cancel Apple/Paddle billing.
- Manual App Store Connect checks: one subscription group; product localizations and availability; current prices; seven-day introductory-offer eligibility; annual product review status; review screenshot and notes; agreements, tax and banking active.

## Version, signing and capability evidence

- Bundle ID `com.GoScenik`; marketing version `1.0`; build `1`; team `QNPUA597Z2`; automatic signing.
- Sign in with Apple entitlement, location usage description, and StoreKit/RevenueCat dependency are present. The repository text does not independently expose an In-App Purchase capability marker, so confirm the capability remains visible on the App target in Xcode before archive.
- Increment the build number before the next TestFlight upload; decide whether marketing version remains 1.0.

## Export-compliance factual worksheet

- System HTTPS/TLS protects provider and service traffic.
- Native protected journey cache uses AES-GCM and iOS Keychain/file protection.
- Server abuse controls use HMAC-derived fingerprints.
- Provider SDKs may use platform transport encryption.
- **REQUIRES MANUAL/LEGAL REVIEW:** Apple export-compliance classification, exemption eligibility, and any required documentation. This worksheet does not answer Apple's encryption questions.

## Legal and manual blockers

- **LEGAL REVIEW REQUIRED:** GDPR legal bases, retention periods, international-transfer terms, statutory refund/withdrawal wording, age/consent sufficiency, UGC licence/removal process and copyright process.
- **LEGAL REVIEW BEFORE PUBLIC COMMUNITY SCALE:** moderation, infringement notices, repeat abuse/infringement handling, and public-profile expectations.
- Confirm `support@goscenik.com` receives mail before deployment.
- Reconcile App Store privacy answers, age rating, subscription metadata, export compliance, review notes/screenshots, agreements/tax/banking.
- Physical-device accessibility pass: Dynamic Type, VoiceOver order and labels, contrast, keyboard/focus behavior, reduced motion, legal-page scrolling, FAQ expansion, paywall, Restore Purchases, and deletion confirmation.
