import { canonicalVerifiedUserId } from "./verified-user-id.server";

export type OwnerTestingEvent = {
  eventId: string;
  eventAt: string;
  userId: string;
  transactionId: string;
  kind: "grant" | "revoke" | "expire";
  purchasedAt: string;
  expiresAt: string;
};
const stamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
const identifier = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 512 &&
  !/[\x00-\x20]/.test(value);

/** Only call behind the existing RevenueCat webhook authentication boundary.
 * Aliases, subscriber attributes and SDK CustomerInfo never establish ownership. */
export function parseOwnerTestingEvent(
  payload: unknown,
  now = Date.now(),
): OwnerTestingEvent | null {
  const event = (payload as { event?: Record<string, unknown> } | null)?.event;
  if (!event || typeof event !== "object") return null;
  const kind =
    event.type === "NON_RENEWING_PURCHASE"
      ? "grant"
      : event.type === "CANCELLATION"
        ? "revoke"
        : event.type === "EXPIRATION"
          ? "expire"
          : null;
  const owner = canonicalVerifiedUserId(event.app_user_id);
  if (
    !kind ||
    !owner ||
    event.app_user_id !== owner ||
    event.environment !== "PRODUCTION" ||
    event.store !== "PROMOTIONAL" ||
    event.period_type !== "PROMOTIONAL" ||
    !Array.isArray(event.entitlement_ids) ||
    event.entitlement_ids.length !== 1 ||
    event.entitlement_ids[0] !== "owner_testing" ||
    !identifier(event.product_id) ||
    !event.product_id.startsWith("rc_promo_") ||
    !identifier(event.id) ||
    !identifier(event.original_transaction_id) ||
    !stamp(event.event_timestamp_ms) ||
    event.event_timestamp_ms > now + 60_000 ||
    !stamp(event.purchased_at_ms) ||
    !stamp(event.expiration_at_ms) ||
    event.expiration_at_ms <= event.purchased_at_ms ||
    event.purchased_at_ms > event.event_timestamp_ms ||
    (kind === "grant" && event.expiration_at_ms <= now)
  )
    return null;
  return {
    eventId: event.id,
    eventAt: new Date(event.event_timestamp_ms).toISOString(),
    userId: owner,
    transactionId: event.original_transaction_id,
    kind,
    purchasedAt: new Date(event.purchased_at_ms).toISOString(),
    expiresAt: new Date(event.expiration_at_ms).toISOString(),
  };
}

export async function processOwnerTestingWebhook(input: {
  authorization: string | null;
  expected: string | undefined;
  payload: unknown;
  now?: number;
  permanentUserExists(userId: string): Promise<boolean>;
  apply(event: OwnerTestingEvent): Promise<boolean>;
}): Promise<{ received: true; applied: boolean } | null> {
  if (!input.expected || input.authorization !== `Bearer ${input.expected}`) return null;
  const event = parseOwnerTestingEvent(input.payload, input.now);
  if (!event || !(await input.permanentUserExists(event.userId)))
    return { received: true, applied: false };
  return { received: true, applied: await input.apply(event) };
}

/** Called only with an authenticated server context. No client flags or paid
 * subscription records are accepted or changed by this separate capability. */
export async function readOwnerTestingAuthorization(
  userId: string,
  query: (owner: string) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<boolean> {
  const owner = canonicalVerifiedUserId(userId);
  if (!owner || owner !== userId) return false;
  try {
    const { data, error } = await query(owner);
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function ownerTestingAuthorized(userId: string): Promise<boolean> {
  return readOwnerTestingAuthorization(userId, async (owner) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin.rpc("owner_testing_authorized", { p_user_id: owner });
  });
}
