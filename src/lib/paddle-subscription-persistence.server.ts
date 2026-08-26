import type { PaddleEnv } from "./paddle.server";
import { immutablePaddleProductId } from "./provider-identifiers.server";
import { verifiedPaddleOwnership } from "./paddle-ownership.server";

export type PaddleProviderSubscription = {
  id?: string;
  customerId?: string;
  items?: Array<{
    price?: { importMeta?: { externalId?: string } };
    product?: { id?: string; importMeta?: { externalId?: string } };
  }>;
  status?: string;
  currentBillingPeriod?: { startsAt?: string; endsAt?: string };
  customData?: { userId?: string; ownershipProof?: string };
  scheduledChange?: { action?: string };
};

export type PaddleSubscriptionPersistenceRow = {
  user_id: string;
  provider: "paddle";
  paddle_subscription_id: string;
  paddle_customer_id: string;
  product_id: string;
  price_id: string;
  status: string;
  current_period_start?: string;
  current_period_end?: string;
  cancel_at_period_end?: boolean;
  environment: PaddleEnv;
  updated_at: string;
};

type PersistenceDependencies = {
  upsert(row: PaddleSubscriptionPersistenceRow): Promise<void>;
};

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

function persistenceRow(input: {
  subscription: PaddleProviderSubscription;
  userId: unknown;
  environment: PaddleEnv;
}): PaddleSubscriptionPersistenceRow | null {
  const { subscription } = input;
  const item = subscription.items?.[0];
  const priceId = item?.price?.importMeta?.externalId;
  const productId = immutablePaddleProductId(item?.product);
  if (
    !uuid(input.userId) ||
    !subscription.id ||
    !subscription.customerId ||
    !subscription.status ||
    typeof priceId !== "string" ||
    !priceId ||
    !productId
  )
    return null;
  return {
    user_id: input.userId,
    provider: "paddle",
    paddle_subscription_id: subscription.id,
    paddle_customer_id: subscription.customerId,
    product_id: productId,
    price_id: priceId,
    status: subscription.status,
    current_period_start: subscription.currentBillingPeriod?.startsAt,
    current_period_end: subscription.currentBillingPeriod?.endsAt,
    cancel_at_period_end: subscription.scheduledChange?.action === "cancel",
    environment: input.environment,
    updated_at: new Date().toISOString(),
  };
}

export async function persistPaddleWebhookSubscription(
  subscription: PaddleProviderSubscription,
  environment: PaddleEnv,
  dependencies: PersistenceDependencies & { userExists(userId: string): Promise<boolean> },
): Promise<PaddleSubscriptionPersistenceRow | null> {
  const userId = await verifiedPaddleOwnership({
    userId: subscription.customData?.userId,
    ownershipProof: subscription.customData?.ownershipProof,
    environment,
  });
  const row = persistenceRow({
    subscription,
    userId,
    environment,
  });
  if (!row || !(await dependencies.userExists(row.user_id))) return null;
  await dependencies.upsert(row);
  return row;
}

export async function executePaddleSubscriptionCreatedWebhook(
  subscription: PaddleProviderSubscription,
  environment: PaddleEnv,
  dependencies: PersistenceDependencies & {
    userExists(userId: string): Promise<boolean>;
    afterPersist(row: PaddleSubscriptionPersistenceRow): Promise<void>;
  },
): Promise<PaddleSubscriptionPersistenceRow | null> {
  const row = await persistPaddleWebhookSubscription(subscription, environment, dependencies);
  if (row) await dependencies.afterPersist(row);
  return row;
}

export async function persistRestoredPaddleSubscription(
  input: {
    subscription: PaddleProviderSubscription;
    verifiedUserId: string;
    environment: PaddleEnv;
  },
  dependencies: PersistenceDependencies,
): Promise<PaddleSubscriptionPersistenceRow | null> {
  const providerUserId = await verifiedPaddleOwnership({
    userId: input.subscription.customData?.userId,
    ownershipProof: input.subscription.customData?.ownershipProof,
    environment: input.environment,
  });
  if (providerUserId !== input.verifiedUserId) return null;
  const row = persistenceRow({
    subscription: input.subscription,
    userId: input.verifiedUserId,
    environment: input.environment,
  });
  if (!row) return null;
  await dependencies.upsert(row);
  return row;
}
