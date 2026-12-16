const ACCEPTED_EVENT_STATUS = {
  INITIAL_PURCHASE: "active",
  RENEWAL: "active",
  PRODUCT_CHANGE: "active",
  CANCELLATION: "canceled",
  UNCANCELLATION: "active",
  EXPIRATION: "expired",
  BILLING_ISSUE: "past_due",
} as const;

const DEFAULT_APPLE_PRODUCTS = ["com.GoScenik.premium.monthly", "com.GoScenik.premium.annual"];
const DEFAULT_ENTITLEMENTS = ["premium"];

function configured(name: string, fallback: readonly string[]): ReadonlySet<string> {
  const values = process.env[name]
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return new Set(values?.length ? values : fallback);
}

function finiteTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export type TrustedRevenueCatEvent = {
  eventId: string;
  eventAt: string;
  eventAtMs: number;
  userId: string;
  productId: string;
  entitlementId: string;
  transactionId: string;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  periodType: "trial" | "intro" | "normal" | "promo" | "unknown";
};

function trustedPeriodType(value: unknown): TrustedRevenueCatEvent["periodType"] {
  if (value === "TRIAL") return "trial";
  if (value === "INTRO") return "intro";
  if (value === "NORMAL") return "normal";
  if (value === "PROMOTIONAL") return "promo";
  return "unknown";
}

export function trustedRevenueCatEvent(payload: unknown): TrustedRevenueCatEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const event = (payload as { event?: unknown }).event;
  if (!event || typeof event !== "object") return null;
  const value = event as Record<string, unknown>;
  const status = ACCEPTED_EVENT_STATUS[value.type as keyof typeof ACCEPTED_EVENT_STATUS];
  const eventAtMs = finiteTimestamp(value.event_timestamp_ms);
  const purchasedAtMs = finiteTimestamp(value.purchased_at_ms);
  const expirationAtMs = finiteTimestamp(value.expiration_at_ms);
  const entitlementIds = Array.isArray(value.entitlement_ids)
    ? value.entitlement_ids.filter((item): item is string => typeof item === "string")
    : [];
  const approvedEntitlements = configured(
    "SCENIK_REVENUECAT_ENTITLEMENT_IDS",
    DEFAULT_ENTITLEMENTS,
  );
  const entitlementId =
    entitlementIds.find((item) => approvedEntitlements.has(item)) ??
    (typeof value.entitlement_id === "string" && approvedEntitlements.has(value.entitlement_id)
      ? value.entitlement_id
      : null);
  const transactionId =
    typeof value.original_transaction_id === "string" && value.original_transaction_id
      ? value.original_transaction_id
      : null;
  if (
    !status ||
    typeof value.id !== "string" ||
    !value.id ||
    !eventAtMs ||
    !uuid(value.app_user_id) ||
    value.environment !== "PRODUCTION" ||
    (value.store !== "APP_STORE" && value.store !== "MAC_APP_STORE") ||
    typeof value.product_id !== "string" ||
    !configured("SCENIK_REVENUECAT_PRODUCT_IDS", DEFAULT_APPLE_PRODUCTS).has(value.product_id) ||
    !entitlementId ||
    !transactionId
  )
    return null;

  return {
    eventId: value.id,
    eventAt: new Date(eventAtMs).toISOString(),
    eventAtMs,
    userId: value.app_user_id,
    productId: value.product_id,
    entitlementId,
    transactionId,
    status:
      trustedPeriodType(value.period_type) === "trial" && status === "active" ? "trialing" : status,
    periodStart: purchasedAtMs ? new Date(purchasedAtMs).toISOString() : null,
    periodEnd: expirationAtMs ? new Date(expirationAtMs).toISOString() : null,
    cancelAtPeriodEnd: value.type === "CANCELLATION",
    periodType: trustedPeriodType(value.period_type),
  };
}

const STATUS_PRECEDENCE: Readonly<Record<string, number>> = {
  active: 0,
  past_due: 1,
  canceled: 2,
  expired: 3,
  trialing: 0,
};

export type RevenueCatOrderingState = {
  eventId: string;
  eventAtMs: number;
  status: string;
  userId?: string;
};

/** Equal-time events converge on the most restrictive state; equal states use
 * event identity only as a deterministic, provider-issued final tie-break. */
export function shouldApplyRevenueCatEvent(
  current: RevenueCatOrderingState | null,
  incoming: RevenueCatOrderingState,
): boolean {
  if (!incoming.eventId || !Number.isFinite(incoming.eventAtMs) || incoming.eventAtMs <= 0)
    return false;
  if (!(incoming.status in STATUS_PRECEDENCE)) return false;
  if (!current) return true;
  if (incoming.eventId === current.eventId) return false;
  if (!Number.isFinite(current.eventAtMs)) return true;
  if (incoming.eventAtMs !== current.eventAtMs) return incoming.eventAtMs > current.eventAtMs;
  const incomingRank = STATUS_PRECEDENCE[incoming.status];
  const currentRank = STATUS_PRECEDENCE[current.status] ?? 0;
  if (incomingRank !== currentRank) return incomingRank > currentRank;
  return incoming.eventId > current.eventId;
}

export async function processTrustedRevenueCatEvent(
  event: TrustedRevenueCatEvent,
  dependencies: {
    userExists(userId: string): Promise<boolean>;
    readCurrent(transactionId: string): Promise<RevenueCatOrderingState | null>;
    apply(event: TrustedRevenueCatEvent): Promise<boolean>;
  },
): Promise<boolean> {
  if (!(await dependencies.userExists(event.userId))) return false;
  const current = await dependencies.readCurrent(event.transactionId);
  if (current && current.userId !== event.userId) {
    throw new Error("RevenueCat ownership reconciliation required");
  }
  if (!shouldApplyRevenueCatEvent(current, event)) return false;
  return dependencies.apply(event);
}

/** TRANSFER has no transaction-level authority. Reconcile both customers before
 * applying it; never acknowledge a transfer as an unsupported successful event. */
export function revenueCatTransferNeedsReconciliation(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const event = (payload as { event?: Record<string, unknown> }).event;
  return !!event && event.type === "TRANSFER" && event.environment !== "SANDBOX";
}

export function revenueCatPermanentUserExists(
  user: { is_anonymous?: boolean } | null,
  error: { status?: number } | null,
): boolean {
  if (error && error.status !== 404) throw error;
  return !error && !!user && !user.is_anonymous;
}
