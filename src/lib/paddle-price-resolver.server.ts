import type { PaddleEnv } from "./paddle.server";

export const SCENIK_PADDLE_PRICE_ALIASES = [
  "scenik_premium_monthly_v2",
  "scenik_premium_annual_v2",
] as const;

export type ScenikPaddlePriceAlias = (typeof SCENIK_PADDLE_PRICE_ALIASES)[number];

const CACHE_TTL_MS = 60 * 60_000;
const STALE_TTL_MS = 24 * 60 * 60_000;
const FAILURE_BACKOFF_MS = 5_000;
const PADDLE_PRICE_ID = /^pri_[A-Za-z0-9]+$/;

type CacheEntry = {
  value?: string;
  expiresAt?: number;
  staleUntil?: number;
  retryAfter?: number;
  inFlight?: Promise<string>;
};

const cache = new Map<string, CacheEntry>();

export function canonicalPaddlePriceAlias(value: unknown): ScenikPaddlePriceAlias | null {
  return typeof value === "string" &&
    (SCENIK_PADDLE_PRICE_ALIASES as readonly string[]).includes(value)
    ? (value as ScenikPaddlePriceAlias)
    : null;
}

export function trustedPaddleEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): PaddleEnv {
  if (environment.NODE_ENV === "production" || environment.VERCEL_ENV === "production")
    return "live";
  const configured = environment.SCENIK_PADDLE_ENVIRONMENT;
  if (configured === undefined || configured === "sandbox") return "sandbox";
  if (configured === "live") return "live";
  throw new Error("PADDLE_PRICE_UNAVAILABLE");
}

function safeProviderPriceId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data) || !data[0] || typeof data[0] !== "object") return null;
  const id = (data[0] as { id?: unknown }).id;
  return typeof id === "string" && PADDLE_PRICE_ID.test(id) ? id : null;
}

export async function resolveCanonicalPaddlePrice(input: {
  alias: unknown;
  environment: PaddleEnv;
  nowMs?: number;
  fetchPrice(alias: ScenikPaddlePriceAlias, environment: PaddleEnv): Promise<unknown>;
}): Promise<string> {
  const alias = canonicalPaddlePriceAlias(input.alias);
  if (!alias) throw new Error("PADDLE_PRICE_NOT_FOUND");
  const nowMs = input.nowMs ?? Date.now();
  const key = `${input.environment}:${alias}`;
  const existing = cache.get(key);
  if (existing?.value && (existing.expiresAt ?? 0) > nowMs) return existing.value;
  if ((existing?.retryAfter ?? 0) > nowMs) throw new Error("PADDLE_PRICE_UNAVAILABLE");
  if (existing?.inFlight) return existing.inFlight;

  const inFlight = Promise.resolve()
    .then(() => input.fetchPrice(alias, input.environment))
    .then((payload) => {
      const priceId = safeProviderPriceId(payload);
      if (!priceId) throw new Error("PADDLE_PRICE_UNAVAILABLE");
      cache.set(key, {
        value: priceId,
        expiresAt: nowMs + CACHE_TTL_MS,
        staleUntil: nowMs + STALE_TTL_MS,
      });
      return priceId;
    })
    .catch(() => {
      if (existing?.value && (existing.staleUntil ?? 0) > nowMs) {
        cache.set(key, {
          ...existing,
          inFlight: undefined,
          retryAfter: nowMs + FAILURE_BACKOFF_MS,
        });
        return existing.value;
      }
      cache.set(key, { retryAfter: nowMs + FAILURE_BACKOFF_MS });
      throw new Error("PADDLE_PRICE_UNAVAILABLE");
    });
  cache.set(key, { inFlight });
  return inFlight;
}

export function resetPaddlePriceResolverForTests(): void {
  cache.clear();
}
