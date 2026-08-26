import type { PaddleEnv } from "./paddle.server";
import { canonicalPaddlePriceAlias } from "./paddle-price-resolver.server";
import {
  persistRestoredPaddleSubscription,
  type PaddleProviderSubscription,
  type PaddleSubscriptionPersistenceRow,
} from "./paddle-subscription-persistence.server";
import { verifiedPaddleOwnership } from "./paddle-ownership.server";

export const MAX_PADDLE_RESTORE_CUSTOMERS = 3;
export const MAX_PADDLE_RESTORE_SUBSCRIPTIONS_PER_CUSTOMER = 50;

type RestorableSubscription = PaddleProviderSubscription & { status?: string };

export type PaddleRestoreDependencies = {
  rateLimit(verifiedUserId: string): Promise<void>;
  getVerifiedEmail(): Promise<string | null>;
  findCustomers(email: string, environment: PaddleEnv, limit: number): Promise<unknown>;
  findSubscriptions(customerId: string, environment: PaddleEnv, limit: number): Promise<unknown>;
  upsert(row: PaddleSubscriptionPersistenceRow): Promise<void>;
};

function providerId(value: unknown, prefix: "ctm_" | "sub_"): string | null {
  return typeof value === "string" && new RegExp(`^${prefix}[A-Za-z0-9]+$`).test(value)
    ? value
    : null;
}

function collection(value: unknown): unknown[] {
  if (!value || typeof value !== "object") return [];
  const data = (value as { data?: unknown }).data;
  return Array.isArray(data) ? data : [];
}

async function relevantSubscription(
  value: unknown,
  verifiedUserId: string,
  environment: PaddleEnv,
): Promise<RestorableSubscription | null> {
  if (!value || typeof value !== "object") return null;
  const subscription = value as RestorableSubscription;
  if (!providerId(subscription.id, "sub_")) return null;
  const item = subscription.items?.[0];
  if (!canonicalPaddlePriceAlias(item?.price?.importMeta?.externalId)) return null;
  const providerUserId = await verifiedPaddleOwnership({
    userId: subscription.customData?.userId,
    ownershipProof: subscription.customData?.ownershipProof,
    environment,
  });
  if (providerUserId !== verifiedUserId) return null;
  return subscription;
}

function selectBest(
  subscriptions: readonly RestorableSubscription[],
): RestorableSubscription | null {
  const priority: Record<string, number> = { active: 0, trialing: 1, past_due: 2, canceled: 3 };
  return subscriptions.reduce<RestorableSubscription | null>((best, candidate) => {
    if (!best) return candidate;
    const candidatePriority = priority[candidate.status ?? ""] ?? 99;
    const bestPriority = priority[best.status ?? ""] ?? 99;
    if (candidatePriority !== bestPriority)
      return candidatePriority < bestPriority ? candidate : best;
    const candidateEnd = candidate.currentBillingPeriod?.endsAt
      ? Date.parse(candidate.currentBillingPeriod.endsAt)
      : 0;
    const bestEnd = best.currentBillingPeriod?.endsAt
      ? Date.parse(best.currentBillingPeriod.endsAt)
      : 0;
    return (Number.isFinite(candidateEnd) ? candidateEnd : 0) >
      (Number.isFinite(bestEnd) ? bestEnd : 0)
      ? candidate
      : best;
  }, null);
}

export async function executePaddleRestore(input: {
  verifiedUserId: string;
  environment: PaddleEnv;
  dependencies: PaddleRestoreDependencies;
}): Promise<
  | { restored: false; reason: "no_customer" | "no_subscription" | "missing_product_info" }
  | { restored: true; persisted: PaddleSubscriptionPersistenceRow }
> {
  const { dependencies } = input;
  await dependencies.rateLimit(input.verifiedUserId);
  const email = await dependencies.getVerifiedEmail();
  if (!email) throw new Error("PADDLE_RESTORE_ACCOUNT_UNAVAILABLE");

  const customerPayload = await dependencies.findCustomers(
    email,
    input.environment,
    MAX_PADDLE_RESTORE_CUSTOMERS,
  );
  const customerIds = collection(customerPayload)
    .map((customer) =>
      customer && typeof customer === "object"
        ? providerId((customer as { id?: unknown }).id, "ctm_")
        : null,
    )
    .filter((id): id is string => !!id)
    .slice(0, MAX_PADDLE_RESTORE_CUSTOMERS);
  if (!customerIds.length) return { restored: false, reason: "no_customer" };

  const subscriptions: RestorableSubscription[] = [];
  for (const customerId of customerIds) {
    try {
      const payload = await dependencies.findSubscriptions(
        customerId,
        input.environment,
        MAX_PADDLE_RESTORE_SUBSCRIPTIONS_PER_CUSTOMER,
      );
      const candidates = await Promise.all(
        collection(payload)
          .slice(0, MAX_PADDLE_RESTORE_SUBSCRIPTIONS_PER_CUSTOMER)
          .map((subscription) =>
            relevantSubscription(subscription, input.verifiedUserId, input.environment),
          ),
      );
      subscriptions.push(
        ...candidates.filter(
          (subscription): subscription is RestorableSubscription => !!subscription,
        ),
      );
    } catch {
      // A bounded candidate lookup may fail without exposing provider details.
    }
  }
  const selected = selectBest(subscriptions);
  if (!selected) return { restored: false, reason: "no_subscription" };
  const persisted = await persistRestoredPaddleSubscription(
    {
      subscription: selected,
      verifiedUserId: input.verifiedUserId,
      environment: input.environment,
    },
    { upsert: dependencies.upsert },
  );
  return persisted
    ? { restored: true, persisted }
    : { restored: false, reason: "missing_product_info" };
}
