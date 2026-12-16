/** Only classify known diagnostics. Never display raw server/account error text. */
export function memoriesAccessFeedback(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "SCENIK_SUBSCRIPTION_REQUIRED")
    return "The server did not confirm an eligible Premium subscription for this account. Journey Memories requires server-confirmed Premium.";
  if (
    message.startsWith("Unauthorized:") ||
    message === "MEMORIES_ACCOUNT_REQUIRED" ||
    message === "MEMORIES_ACCOUNT_CHANGED"
  )
    return "Your signed-in account could not be confirmed. Sign in again before using Journey Memories.";
  if (message === "MEMORIES_PREFERENCE_OFF")
    return "Journey Memories is off or its consent needs renewing. Enable it in Settings, then reopen.";
  if (message === "MEMORIES_PERMISSION_DENIED")
    return "The database denied access to the Memories preference. Permissions or account isolation need investigation; Premium has not been inferred.";
  if (
    [
      "MEMORIES_UNAVAILABLE",
      "MEMORIES_SAVE_FAILED",
      "MEMORIES_ACCESS_UNAVAILABLE",
      "SHARING_ACCESS_UNAVAILABLE",
      "ABUSE_LIMIT_UNAVAILABLE",
    ].includes(message)
  )
    return "The server could not read or save the required account data. Access remains unconfirmed; this is not confirmation of missing Premium.";
  if (message === "ABUSE_RATE_LIMITED") return "Too many requests. Wait before trying again.";
  if (error instanceof TypeError && /fetch|network|load failed/i.test(message))
    return "The request could not reach the server. Check your connection and try again.";
  return "The request failed and access could not be confirmed. Retry; if it continues, the request diagnostics need investigation.";
}
