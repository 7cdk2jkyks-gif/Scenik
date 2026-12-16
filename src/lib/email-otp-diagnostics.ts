export type OtpStage = "preflight" | "session_validation" | "otp_request";
export type OtpFailure = {
  stage: OtpStage;
  classification:
    | "session_validation"
    | "captcha_auth_rejection"
    | "rate_limit"
    | "otp_request_error"
    | "network_unknown";
  code: string;
  status?: number;
};

// Allowlist only: never forward messages, arbitrary codes, response bodies or nested errors.
const safeCodes = new Set([
  "captcha_failed",
  "over_email_send_rate_limit",
  "over_request_rate_limit",
  "email_provider_disabled",
  "signup_disabled",
  "email_address_not_authorized",
  "email_address_invalid",
  "validation_failed",
  "bad_jwt",
  "not_admin",
  "unexpected_failure",
  "request_timeout",
  "session_not_found",
  "refresh_token_not_found",
]);
export function classifyOtpFailure(error: unknown, stage: OtpStage): OtpFailure {
  const value =
    error && typeof error === "object" ? (error as { code?: unknown; status?: unknown }) : {};
  const status =
    typeof value.status === "number" &&
    Number.isInteger(value.status) &&
    value.status >= 400 &&
    value.status <= 599
      ? value.status
      : undefined;
  const code =
    typeof value.code === "string" && safeCodes.has(value.code) ? value.code : "unclassified";
  const classification =
    status === 429 || code.startsWith("over_")
      ? "rate_limit"
      : stage === "session_validation"
        ? "session_validation"
        : stage === "preflight" ||
            code === "captcha_failed" ||
            status === 401 ||
            status === 403 ||
            code === "signup_disabled" ||
            code === "email_provider_disabled"
          ? "captcha_auth_rejection"
          : status
            ? "otp_request_error"
            : "network_unknown";
  return { stage, classification, code, ...(status ? { status } : {}) };
}

export type OtpRetry = { kind: "success" | "rate_limit" | "uncertain" | "none"; seconds: number };
export function otpRetryPolicy(
  failure?: OtpFailure,
  retryAfter?: string | null,
  now = Date.now(),
): OtpRetry {
  if (!failure) return { kind: "success", seconds: 60 };
  if (failure.classification === "rate_limit") {
    // Retry-After must come from an actual response header, never from error-message parsing.
    const delay = retryAfter
      ? /^\d+$/.test(retryAfter)
        ? Number(retryAfter)
        : (Date.parse(retryAfter) - now) / 1000
      : NaN;
    return {
      kind: "rate_limit",
      seconds: Number.isFinite(delay) && delay > 0 ? Math.ceil(delay) : 60,
    };
  }
  if (
    failure.stage === "otp_request" &&
    (failure.classification === "network_unknown" ||
      (failure.status ?? 0) >= 500 ||
      failure.status === 408)
  )
    return { kind: "uncertain", seconds: 30 };
  return { kind: "none", seconds: 0 };
}
