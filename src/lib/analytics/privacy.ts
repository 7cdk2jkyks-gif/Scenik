import { SCENIK_MOODS, SCENIK_THEMES } from "../journey-preferences";
import type { AnalyticsEventName } from "./events";

type Validator = (value: unknown) => string | number | boolean | undefined;
type EventSchema = Readonly<Record<string, Validator>>;

const oneOf = (values: readonly string[]): Validator => {
  const allowed = new Set(values);
  return (value) => (typeof value === "string" && allowed.has(value) ? value : undefined);
};
const finite =
  (min: number, max: number): Validator =>
  (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
      ? value
      : undefined;
const boolean: Validator = (value) => (typeof value === "boolean" ? value : undefined);
const preference = (values: readonly string[]): Validator => {
  const allowed = new Set(values);
  return (value) => {
    if (typeof value !== "string") return undefined;
    const entries = value.split(",").map((entry) => entry.trim());
    return entries.length > 0 &&
      entries.length <= 15 &&
      entries.every((entry) => allowed.has(entry))
      ? value
      : undefined;
  };
};

const source = oneOf([
  "nav_header",
  "settings",
  "community_list",
  "community_detail",
  "plan",
  "pricing_page",
  "pricing_page_native",
  "start_address_picker",
]);
const status = oneOf(["active", "trialing", "past_due", "canceled", "expired", "paused"]);
const environment = oneOf(["live", "sandbox"]);
const billingPeriod = oneOf(["monthly", "annual", "unknown"]);
const EMPTY: EventSchema = {};
const SOURCE = { source } as const;

const EVENT_SCHEMAS: Record<AnalyticsEventName, EventSchema> = {
  tour_started: { version: finite(1, 100), replay: boolean },
  tour_completed: { version: finite(1, 100) },
  tour_skipped: { version: finite(1, 100) },
  education_hint_completed: {
    hint: oneOf(["mood-v1", "theme-v1", "extra-time-v1", "drive-time-v1"]),
  },
  user_signed_up: { method: oneOf(["email", "apple", "google", "guest"]) },
  user_signed_in: { method: oneOf(["email", "apple", "google", "guest"]) },
  user_signed_out: SOURCE,
  account_deleted: EMPTY,
  onboarding_welcome_viewed: EMPTY,
  onboarding_welcome_continued: EMPTY,
  onboarding_personalization_started: EMPTY,
  onboarding_started: { source: oneOf(["internal_preview"]) },
  onboarding_question_completed: { step: finite(1, 7) },
  driving_profile_created: { question_count: finite(1, 7) },
  demo_started: EMPTY,
  demo_completed: { outcome: oneOf(["completed"]) },
  narration_preview_played: { source: oneOf(["bundled_preview"]) },
  signup_started: { source: oneOf(["onboarding"]) },
  signup_completed: { source: oneOf(["onboarding"]) },
  paywall_viewed: { source: oneOf(["onboarding", "settings", "pricing"]) },
  plan_selected: { plan: billingPeriod },
  trial_purchase_started: {
    plan: billingPeriod,
    platform: oneOf(["ios", "android", "web"]),
  },
  store_transaction_completed: {
    plan: billingPeriod,
    platform: oneOf(["ios", "android", "web"]),
  },
  premium_server_activated: {
    plan: billingPeriod,
    platform: oneOf(["ios", "android", "web"]),
  },
  activation_timeout: {
    plan: billingPeriod,
    platform: oneOf(["ios", "android", "web"]),
  },
  first_premium_route_started: EMPTY,
  first_premium_route_completed: EMPTY,
  route_generated: {
    scenic_score: finite(0, 100),
    mood: preference(SCENIK_MOODS),
    theme: preference(SCENIK_THEMES),
    extra_minutes: finite(0, 240),
    waypoint_count: finite(0, 70),
    stops_count: finite(0, 8),
    distance_meters: finite(0, 10_000_000),
    duration_seconds: finite(0, 604_800),
    route_type: oneOf(["fastest", "scenic"]),
  },
  route_generation_failed: {
    error_code: oneOf([
      "rate_limited",
      "usage_limit_reached",
      "authentication_required",
      "provider_unavailable",
      "route_unavailable",
      "invalid_request",
      "timeout",
      "unknown",
    ]),
  },
  route_started: {
    scenic_score: finite(0, 100),
    distance_meters: finite(0, 10_000_000),
    duration_seconds: finite(0, 604_800),
    waypoint_count: finite(0, 70),
    mood: preference(SCENIK_MOODS),
    theme: preference(SCENIK_THEMES),
  },
  route_completed: {
    scenic_score: finite(0, 100),
    completion_percent: finite(0, 100),
    distance_meters: finite(0, 10_000_000),
    duration_seconds: finite(0, 604_800),
    waypoint_count: finite(0, 70),
  },
  route_abandoned: {
    scenic_score: finite(0, 100),
    completion_percent: finite(0, 100),
    distance_meters: finite(0, 10_000_000),
  },
  location_error: {
    reason: oneOf(["permission_denied", "unavailable"]),
    source,
  },
  route_saved: {
    scenic_score: finite(0, 100),
    waypoint_count: finite(0, 70),
    mood: preference(SCENIK_MOODS),
    theme: preference(SCENIK_THEMES),
  },
  route_deleted: EMPTY,
  route_shared: EMPTY,
  route_unshared: EMPTY,
  share_link_copied: EMPTY,
  community_route_saved: { scenic_score: finite(0, 100) },
  route_liked: SOURCE,
  route_unliked: SOURCE,
  comment_posted: EMPTY,
  comment_deleted: EMPTY,
  community_feed_sorted: { sort_by: oneOf(["new", "top", "rated"]) },
  route_rated: { rating: finite(0, 5), source },
  route_feedback_submitted: { rating: oneOf(["excellent", "average", "poor"]) },
  premium_checkout_opened: {
    price_id: oneOf(["scenik_premium_monthly_v2", "scenik_premium_annual_v2"]),
    billing_period: billingPeriod,
    plan: oneOf(["scenik_premium"]),
    source,
    platform: oneOf(["ios", "android", "web"]),
  },
  premium_checkout_error: {
    error_code: oneOf(["RC_PURCHASE_UNAVAILABLE", "CHECKOUT_OPEN_FAILED"]),
    billing_period: billingPeriod,
    platform: oneOf(["ios", "android", "web"]),
  },
  premium_subscription_restored: { found: boolean, status, environment },
  premium_subscription_canceled: { plan: oneOf(["scenik_premium"]), source },
  premium_subscription_resumed: { plan: oneOf(["scenik_premium"]) },
  premium_subscription_created: {
    billing_period: billingPeriod,
    status,
    environment,
  },
  premium_subscription_updated: {
    status,
    cancel_at_period_end: boolean,
    environment,
  },
  premium_subscription_canceled_webhook: {
    environment,
    billing_period: billingPeriod,
  },
  premium_trial_started: { billing_period: billingPeriod, status, environment },
  free_limit_reached: SOURCE,
  premium_gate_hit: { feature: oneOf(["multi_stop"]) },
};

export function sanitizeAnalyticsProperties(
  event: AnalyticsEventName,
  properties?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!properties) return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, validator] of Object.entries(EVENT_SCHEMAS[event])) {
    const value = validator(properties[key]);
    if (value !== undefined) result[key] = value;
  }
  return Object.keys(result).length ? result : undefined;
}

export function analyticsPathTemplate(pathname: string): string {
  const clean = pathname.split(/[?#]/, 1)[0] || "/";
  const staticPaths = new Set([
    "/",
    "/auth",
    "/community",
    "/delete-account",
    "/plan",
    "/pricing",
    "/privacy",
    "/refund",
    "/routes",
    "/settings",
    "/terms",
  ]);
  if (staticPaths.has(clean)) return clean;
  if (/^\/community\/[^/]+$/.test(clean)) return "/community/:id";
  if (/^\/u\/[^/]+$/.test(clean)) return "/u/:id";
  if (/^\/routes\/[^/]+$/.test(clean)) return "/routes/:id";
  return "/unknown";
}
