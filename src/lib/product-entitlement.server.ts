import {
  subscriptionAuthorizesPremium,
  type SubscriptionTrustRecord,
} from "./subscription-entitlement.server";
import type { ProductEntitlement } from "./product-policy";

export type AuthoritativeEntitlement = {
  access: ProductEntitlement;
  trialClassification: "authoritative_trial" | "authoritative_paid" | "not_authorized" | "unknown";
};

export function authoritativeProductEntitlement(input: {
  records: readonly SubscriptionTrustRecord[];
  verifiedUserId: string;
  production?: boolean;
  nowMs?: number;
}): AuthoritativeEntitlement {
  const authorized = input.records.filter((record) =>
    subscriptionAuthorizesPremium({ ...input, record }),
  );
  if (!authorized.length)
    return { access: "non_subscriber", trialClassification: "not_authorized" };
  const paid = authorized.filter(
    (record) =>
      record.status !== "trialing" &&
      record.period_type !== "trial" &&
      ["normal", "intro", "promo"].includes(record.period_type ?? ""),
  );
  const legacy = authorized.filter(
    (record) =>
      record.status !== "trialing" &&
      record.period_type !== "trial" &&
      !["normal", "intro", "promo"].includes(record.period_type ?? ""),
  );
  if (paid.length)
    return {
      access: "premium",
      trialClassification: "authoritative_paid",
    };
  if (authorized.some((record) => record.period_type === "trial" || record.status === "trialing"))
    return {
      access: "premium_trial",
      trialClassification: "authoritative_trial",
    };
  return legacy.length
    ? { access: "premium", trialClassification: "unknown" }
    : { access: "non_subscriber", trialClassification: "not_authorized" };
}
