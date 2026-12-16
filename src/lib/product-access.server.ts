import { authoritativeProductEntitlement } from "./product-entitlement.server";
import type { SubscriptionTrustRecord } from "./subscription-entitlement.server";

export const SCENIK_SUBSCRIPTION_REQUIRED = "SCENIK_SUBSCRIPTION_REQUIRED";

export function requireScenikSubscription(input: {
  records: readonly SubscriptionTrustRecord[];
  verifiedUserId: string;
  production?: boolean;
  nowMs?: number;
}) {
  const entitlement = authoritativeProductEntitlement(input);
  if (entitlement.access === "non_subscriber") throw new Error(SCENIK_SUBSCRIPTION_REQUIRED);
  return entitlement;
}
