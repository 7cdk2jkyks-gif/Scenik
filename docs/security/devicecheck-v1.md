# Introductory journey: DeviceCheck V1

Local implementation; not deployed and migration not applied remotely.

## Authority and flow

Existing verified-account eligibility, mailbox controls, reservation, expiry,
request hashing, transactional history/consumption and result replay remain the
account authority. Subscribers bypass this path. Web/unsupported clients can
use subscriptions and existing journeys, but have no native evidence for a new
free generation. A client `platform: ios` assertion is never accepted.

The canonical iOS main frame obtains an ephemeral DCDevice token. Authenticated
preparation checks account availability, then the server queries Apple's
Production DeviceCheck endpoint. Bit 0 is the redeemed signal; bit 1 is untouched.
The signed, 60-second generation proof binds the authenticated user and request.
It is removed before route request hashing, routing, persistence and telemetry.
A redeemed response prevents free generation. An unused response permits the
existing account reservation/generation/completion path. No-result or failed
completion releases the account reservation and never sets a device bit.

Successful completion atomically records history, consumes the account allowance,
saves the replayable journey and inserts an encrypted reconciliation job. Only
then does the server attempt to set bit 0 true. A lost Apple response cannot
restore an allowance or hide the saved journey. Device writes are monotonic:
there is no clearing, reset or compensating device write.

## Unknown state and prior verification

Per the owner's clarified policy, first-time unknown/unavailable DeviceCheck
**does not** accept a client platform flag. It leaves the allowance untouched
and shows a retry/subscription explanation. A prior Apple-verified receipt,
server-signed and account-bound, permits account-only fallback for 30 days.
The native bridge stores it in non-synchronizing, device-only Keychain storage.
An outage never extends receipt expiry. A receipt already known to be redeemed
still denies redemption during an outage. An explicitly invalid Apple token is
rejected even if a receipt exists. No risk classification is shown to customers.

Receipts/proofs are bearer evidence of prior verification, not App Attest or
hardware-bound request signatures. Keychain compromise/first-party script
compromise and a stale unused receipt during an outage remain residual risks.
Changing account alone cannot transfer a receipt to the new account.

## Reconciliation, deletion and data minimization

The service-role-only/RLS-protected outbox has **no account/history foreign key,
account ID, email, location, stable device ID, fingerprint or IP identity**.
Account deletion cannot delete a pending job and never clears Apple's bits.
Pending tokens use AES-256-GCM with random IVs and authenticated context.
Only safe allowlisted classifications are recorded, never provider bodies.

Reconciliation runs after successful completion and during non-premium access
status/preparation requests. At most two jobs are leased per pass; SQL uses
`FOR UPDATE SKIP LOCKED`, 60-second leases, fenced acknowledgements and exponential
backoff capped at one hour. Retrying an ambiguous write sets the same bit true.
No immediate network retry loops. No unattended scheduler has been configured.

Only the original encrypted token can be retried. A new token is never silently
attached to an old job: DeviceCheck does not expose a stable device identifier.
Tokens are erased on confirmation, explicit invalidity, or after the 24-hour
retry window; terminal sanitized jobs expire after 30 days during reconciliation.
These are local retention bounds, **not claims about Apple's token lifetime**.
Expired/missing evidence remains `unresolved`, never falsely `reconciled`.
A token-free fallback has no safe device write to retry and records that fact.
If no app activity drives reconciliation, retries wait for later activity.
Cleanup also runs on activity, so these are eligibility/cleanup thresholds rather
than a guarantee of wall-clock deletion during complete inactivity.

The account allowance remains consumed on such successful journeys. A device
whose write never succeeds is not durably protected across account deletion;
that limitation is explicitly part of V1 outage/reconciliation risk.

## Accepted race

DeviceCheck query/update is not an atomic device claim. Two eligible accounts
on one device can both see unused and complete before either write is visible.
Tests explicitly demonstrate this residual race. Existing same-account/mailbox
concurrency protections remain effective. No atomic-device-redemption claim.

## Activation prerequisites (not changed by this task)

- Apply `20261006000100_introductory_devicecheck.sql` through the normal approved
  release process before running the new generation handlers.
- Server-only `DEVICECHECK_TEAM_ID`, `DEVICECHECK_KEY_ID`,
  `DEVICECHECK_PRIVATE_KEY` (ES256 Apple DeviceCheck key), and
  `DEVICECHECK_TOKEN_ENCRYPTION_KEY` (32 random bytes, standard Base64).
  Never add VITE/public equivalents. Preserve the encryption/signing key across
  deployments while pending tokens/receipts exist; rotation needs an explicit
  key-retention plan.
- Confirm bit 0 is reserved for this promotion across the developer's apps:
  DeviceCheck bits are per device/per developer, not per account.
- Package the updated canonical iOS wrapper. No native build, physical Apple
  request, credential setup, deployment or Production configuration was performed.

Apple API reference:
https://developer.apple.com/documentation/devicecheck/accessing-and-modifying-per-device-data
