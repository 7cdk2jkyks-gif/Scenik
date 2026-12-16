export type RouteGenerationErrorCode =
  | "rate_limited"
  | "usage_limit_reached"
  | "authentication_required"
  | "provider_unavailable"
  | "route_unavailable"
  | "invalid_request"
  | "timeout"
  | "unknown";

export function classifyRouteGenerationError(error: unknown): RouteGenerationErrorCode {
  const message = error instanceof Error ? error.message : "";
  if (/FREE_LIMIT_REACHED/.test(message)) return "usage_limit_reached";
  if (/RATE_LIMITED/.test(message)) return "rate_limited";
  if (/AUTHENTICATION_REQUIRED/.test(message)) return "authentication_required";
  if (/TIMEOUT/i.test(message)) return "timeout";
  if (/INVALID|VALIDATION|BAD_REQUEST/i.test(message)) return "invalid_request";
  if (/DIRECTIONS_FAILED|PROVIDER|UNAVAILABLE|API_ERROR/i.test(message))
    return "provider_unavailable";
  if (/ROUTE_|NO_ROUTE|NO_VALID_SCENIC_ROUTE/i.test(message)) return "route_unavailable";
  return "unknown";
}
