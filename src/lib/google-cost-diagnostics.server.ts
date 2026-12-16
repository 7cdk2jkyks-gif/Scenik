import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

type Kind = "computeRoutes" | "nearbySearch";
const MAX_KEYS = 256;
const MAX_COUNT = 1_000_000;
const attempts = new AsyncLocalStorage<{
  id: string;
  secret: Buffer;
  keys: Set<string>;
  submissions: Record<Kind, number>;
  duplicates: Record<Kind, number>;
  truncated: boolean;
  closed: boolean;
}>();

export function googleCostAttemptId() {
  return attempts.getStore()?.id;
}

/** Observe exact effective bodies/masks only; never cache results or change requests. */
export function recordGoogleSubmission(kind: Kind, init: RequestInit) {
  const state = attempts.getStore();
  if (!state || state.closed) return;
  try {
    if (state.submissions[kind] === MAX_COUNT) state.truncated = true;
    else state.submissions[kind]++;
    const mask = new Headers(init.headers).get("X-Goog-FieldMask") ?? "";
    const digest = createHmac("sha256", state.secret)
      .update(kind)
      .update("\0")
      .update(mask)
      .update("\0")
      .update(typeof init.body === "string" ? init.body : "")
      .digest("hex");
    if (state.keys.has(digest)) {
      state.duplicates[kind] = Math.min(MAX_COUNT, state.duplicates[kind] + 1);
    } else if (state.keys.size < MAX_KEYS) state.keys.add(digest);
    else state.truncated = true;
  } catch {
    state.truncated = true;
  }
}

/** One bounded log record; existing platform log retention, no new persistence. */
export async function withGoogleCostAttempt<T>(
  path: "fastest" | "zero-allowance-personalised" | "scenic-exploration",
  extraMinutes: number,
  operation: () => Promise<T>,
  log: (line: string) => void = console.info,
): Promise<T> {
  const state = {
    id: randomUUID().slice(0, 8),
    secret: randomBytes(32),
    keys: new Set<string>(),
    submissions: { computeRoutes: 0, nearbySearch: 0 },
    duplicates: { computeRoutes: 0, nearbySearch: 0 },
    truncated: false,
    closed: false,
  };
  return attempts.run(state, async () => {
    let outcome = "failed";
    try {
      const result = await operation();
      outcome = "succeeded";
      return result;
    } finally {
      state.closed = true;
      state.keys.clear();
      state.secret.fill(0);
      try {
        log(
          JSON.stringify({
            event: "route-generation-cost",
            version: 1,
            attemptId: state.id,
            path,
            allowance:
              extraMinutes === 0
                ? "0"
                : extraMinutes === 30
                  ? "30"
                  : extraMinutes === 80
                    ? "80"
                    : "other",
            outcome,
            computeRoutesSubmissions: state.submissions.computeRoutes,
            nearbySearchSubmissions: state.submissions.nearbySearch,
            computeRoutesExactDuplicates: state.duplicates.computeRoutes,
            nearbySearchExactDuplicates: state.duplicates.nearbySearch,
            truncated: state.truncated,
            // USD first paid global tier, 2026-10-20. Submission estimate, not invoice.
            pricing: "google-global-2026-10-20",
            currency: "USD",
            computeRoutesProMicros: state.submissions.computeRoutes * 10_000,
            nearbySearchEnterpriseMicros: state.submissions.nearbySearch * 35_000,
            estimatedListPriceMicros:
              state.submissions.computeRoutes * 10_000 + state.submissions.nearbySearch * 35_000,
          }),
        );
      } catch {
        /* Telemetry must not replace a result or error. */
      }
    }
  });
}
