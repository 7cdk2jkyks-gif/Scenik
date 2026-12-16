import { configuredPaddleProductIds } from "./provider-identifiers.server";

export type SubscriptionTrustRecord = {
  user_id: string;
  provider: string;
  environment: string;
  status: string;
  product_id: string;
  entitlement_id?: string | null;
  current_period_end?: string | null;
  period_type?: string | null;
};

const APPLE_PRODUCT_IDS = ["com.GoScenik.premium.monthly", "com.GoScenik.premium.annual"];
const APPLE_ENTITLEMENT_IDS = ["premium"];

function configuredSet(name: string, fallback: readonly string[] = []): ReadonlySet<string> {
  const configured = process.env[name]
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return new Set(configured?.length ? configured : fallback);
}

function statusAuthorizes(record: SubscriptionTrustRecord, nowMs: number): boolean {
  if (typeof record.current_period_end !== "string" || !record.current_period_end.trim())
    return false;
  const endMs = parseCanonicalEntitlementTimestamp(record.current_period_end);
  if (!Number.isFinite(endMs) || endMs <= nowMs) return false;
  return ["active", "trialing", "past_due", "canceled"].includes(record.status);
}

const EXPLICIT_ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

export function parseCanonicalEntitlementTimestamp(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  const match = EXPLICIT_ISO_TIMESTAMP.exec(value);
  if (!match) return Number.NaN;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number((fraction ?? "").padEnd(3, "0") || "0");
  if (hour > 23 || minute > 59 || second > 59) return Number.NaN;
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day ||
    calendar.getUTCHours() !== hour ||
    calendar.getUTCMinutes() !== minute ||
    calendar.getUTCSeconds() !== second ||
    calendar.getUTCMilliseconds() !== millisecond
  )
    return Number.NaN;
  if (zone !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return Number.NaN;
  }
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function subscriptionAuthorizesPremium(input: {
  record: SubscriptionTrustRecord;
  verifiedUserId: string;
  production?: boolean;
  nowMs?: number;
}): boolean {
  const { record } = input;
  if (record.user_id !== input.verifiedUserId) return false;
  if (!statusAuthorizes(record, input.nowMs ?? Date.now())) return false;
  const production =
    input.production ??
    (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production");
  if (production && record.environment !== "live") return false;
  if (!production && !["live", "sandbox"].includes(record.environment)) return false;

  if (record.provider === "paddle") {
    // Production has no friendly-name fallback: configure immutable Paddle
    // Product or Price IDs explicitly (comma-separated).
    return configuredPaddleProductIds(process.env.SCENIK_PADDLE_PRODUCT_IDS).has(record.product_id);
  }
  if (record.provider === "apple") {
    return (
      configuredSet("SCENIK_REVENUECAT_PRODUCT_IDS", APPLE_PRODUCT_IDS).has(record.product_id) &&
      !!record.entitlement_id &&
      configuredSet("SCENIK_REVENUECAT_ENTITLEMENT_IDS", APPLE_ENTITLEMENT_IDS).has(
        record.entitlement_id,
      )
    );
  }
  return false;
}

export function recordsAuthorizePremium(input: {
  records: readonly SubscriptionTrustRecord[];
  verifiedUserId: string;
  production?: boolean;
  nowMs?: number;
}): boolean {
  return input.records.some((record) => subscriptionAuthorizesPremium({ ...input, record }));
}
