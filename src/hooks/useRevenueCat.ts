import { reportRevenueCatSync } from "@/lib/revenuecat-sync-diagnostics";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isNativePlatform } from "@/lib/native";
import {
  clearRevenueCatIdentity,
  getCurrentOffering,
  getRevenueCatStoreState,
  synchronizeRevenueCatIdentity,
  type RCOffering,
  type RCStoreState,
} from "@/lib/revenuecat";
import { isCanonicalUserId, revenueCatCustomerQueryKey } from "@/lib/revenuecat-client-gate";

const EMPTY_STATE: RCStoreState = {
  storeEntitlementPresent: false,
  willRenew: false,
  expirationDate: null,
  productIdentifier: null,
  managementURL: null,
  verification: null,
};

/** Keeps the SDK identity sequenced with Supabase auth. Transactions repeat
 * identity verification and never rely on this bootstrap having succeeded. */
export function useRevenueCatBootstrap() {
  const qc = useQueryClient();
  useEffect(() => {
    reportRevenueCatSync("bootstrap", false, undefined, false);
    if (!isNativePlatform()) {
      reportRevenueCatSync("bootstrap", false, "not_native", false);
      return;
    }
    let disposed = false;

    const synchronize = async (userId: string | null) => {
      reportRevenueCatSync(
        "bootstrap",
        !!userId,
        !userId ? "missing_user" : !isCanonicalUserId(userId) ? "invalid_user_id" : undefined,
      );
      await qc.cancelQueries({ queryKey: ["rc-customer-info"] });
      qc.removeQueries({ queryKey: ["rc-customer-info"] });
      try {
        if (userId && isCanonicalUserId(userId)) {
          await synchronizeRevenueCatIdentity(userId);
          if (!disposed)
            await qc.invalidateQueries({ queryKey: revenueCatCustomerQueryKey(userId) });
        } else {
          await clearRevenueCatIdentity();
        }
      } catch {
        // Identity remains fail-closed; transaction functions verify independently.
      }
    };

    void supabase.auth.getUser().then(({ data }) => {
      const user = data.user;
      const stableId = user && !(user as { is_anonymous?: boolean }).is_anonymous ? user.id : null;
      reportRevenueCatSync(
        "initial_user",
        !!stableId,
        disposed ? "disposed" : user?.is_anonymous ? "anonymous_user" : undefined,
      );
      if (!disposed) void synchronize(stableId);
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      const user = session?.user;
      const stableId = user && !(user as { is_anonymous?: boolean }).is_anonymous ? user.id : null;
      reportRevenueCatSync(
        "auth_event",
        !!stableId,
        user?.is_anonymous ? "anonymous_user" : undefined,
      );
      void synchronize(stableId);
    });

    const onVisible = () => {
      if (document.visibilityState === "visible")
        void qc.invalidateQueries({ queryKey: ["rc-customer-info"] });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      authSub.subscription.unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [qc]);
}

export function useRCStoreState(userId: string | null | undefined) {
  const canonical = isCanonicalUserId(userId) ? userId : null;
  return useQuery<RCStoreState>({
    queryKey: revenueCatCustomerQueryKey(canonical),
    queryFn: async () =>
      isNativePlatform() && canonical ? await getRevenueCatStoreState(canonical) : EMPTY_STATE,
    enabled: isNativePlatform() && !!canonical,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    placeholderData: EMPTY_STATE,
  });
}

export function useRCOffering() {
  return useQuery<RCOffering | null>({
    queryKey: ["rc-offering", "default"],
    queryFn: async () => (isNativePlatform() ? await getCurrentOffering() : null),
    enabled: isNativePlatform(),
    staleTime: 5 * 60_000,
  });
}
