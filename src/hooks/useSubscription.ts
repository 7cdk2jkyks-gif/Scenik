import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMySubscription, getMyUsage } from "@/lib/payments.functions";
import { getPaddleEnvironment } from "@/lib/paddle";
import { isNativePlatform } from "@/lib/native";
import { serverAuthoritativePremium } from "@/lib/revenuecat-client-gate";

/**
 * Every platform consumes the same server-persisted entitlement decision.
 * RevenueCat CustomerInfo is deliberately absent from this authorization path.
 */
export function useSubscription() {
  const fn = useServerFn(getMySubscription);
  const paddle = useQuery({
    queryKey: ["subscription", getPaddleEnvironment()],
    queryFn: () => fn({ data: { environment: getPaddleEnvironment() } }),
    staleTime: 30_000,
  });
  const isPremium = serverAuthoritativePremium(paddle.data);
  const isEntitlementResolved = !paddle.isPending;

  return {
    ...paddle,
    data: paddle.data ? { ...paddle.data, isPremium } : paddle.data,
    isNative: isNativePlatform(),
    isEntitlementResolved,
  };
}

export function useUsage() {
  const fn = useServerFn(getMyUsage);
  return useQuery({
    queryKey: ["usage"],
    queryFn: () => fn(),
    staleTime: 15_000,
  });
}
