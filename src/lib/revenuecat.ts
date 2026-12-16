import { reportRevenueCatSync } from "./revenuecat-sync-diagnostics";
import { instrumentRevenueCatAdapter, reportRevenueCatDiagnostic } from "./revenuecat-diagnostics";
// Client-only RevenueCat adapter. StoreKit/RevenueCat state is transaction UX
// only; Scenik Premium authorization always comes from the trusted server row.
import { getPlatform, isNativePlatform } from "@/lib/native";
import { supabase } from "@/integrations/supabase/client";
import {
  boxRevenueCatPlugin,
  RC_ENTITLEMENT_ID,
  RC_PRODUCT_MONTHLY,
  RC_PRODUCT_ANNUAL,
  RevenueCatClientGate,
  settleOwnedTrialEligibility,
  type RCOffering,
  type RevenueCatAdapter,
  type RevenueCatPlan,
  type RevenueCatTransactionResult,
} from "@/lib/revenuecat-client-gate";

export {
  RC_ENTITLEMENT_ID,
  RC_OFFERING_ID,
  RC_PRODUCT_ANNUAL,
  RC_PRODUCT_MONTHLY,
  type RCOffering,
  type RCPackage,
  type RevenueCatPlan,
  type RevenueCatTransactionResult,
  waitForServerPremium,
} from "@/lib/revenuecat-client-gate";

const RC_IOS_KEY = import.meta.env.VITE_REVENUECAT_IOS_PUBLIC_SDK_KEY as string | undefined;
const RC_ANDROID_KEY = import.meta.env.VITE_REVENUECAT_ANDROID_PUBLIC_SDK_KEY as string | undefined;
const RC_TIMEOUT_MS = 12_000;

function getRevenueCatApiKey(): string {
  const platform = getPlatform();
  const apiKey = platform === "ios" ? RC_IOS_KEY : RC_ANDROID_KEY;
  if (!apiKey || (import.meta.env.PROD && apiKey.startsWith("test_")))
    throw new Error("RC_CONFIG_FAILED");
  return apiKey;
}

function withTimeout<T>(promise: Promise<T>, code: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(code)), RC_TIMEOUT_MS)),
  ]);
}

async function loadPurchases() {
  const mod = await import("@revenuecat/purchases-capacitor");
  return {
    ...boxRevenueCatPlugin(mod.Purchases),
    verificationMode: mod.ENTITLEMENT_VERIFICATION_MODE.INFORMATIONAL,
  };
}

const adapter: RevenueCatAdapter = {
  async configure(appUserId) {
    const { plugin: Purchases, verificationMode } = await loadPurchases();
    await withTimeout(
      Purchases.configure({
        apiKey: getRevenueCatApiKey(),
        appUserID: appUserId,
        entitlementVerificationMode: verificationMode,
      }),
      "RC_CONFIG_TIMEOUT",
    );
  },
  async getAppUserID() {
    const { plugin: Purchases } = await loadPurchases();
    return (await withTimeout(Purchases.getAppUserID(), "RC_IDENTITY_TIMEOUT")).appUserID;
  },
  async logIn(appUserId) {
    const { plugin: Purchases } = await loadPurchases();
    await withTimeout(Purchases.logIn({ appUserID: appUserId }), "RC_LOGIN_TIMEOUT");
  },
  async logOut() {
    const { plugin: Purchases } = await loadPurchases();
    await withTimeout(Purchases.logOut(), "RC_LOGOUT_TIMEOUT");
  },
  async getOfferings() {
    const { plugin: Purchases } = await loadPurchases();
    return withTimeout(Purchases.getOfferings(), "RC_OFFERING_TIMEOUT");
  },
  async purchasePackage(value) {
    const { plugin: Purchases } = await loadPurchases();
    return withTimeout(
      Purchases.purchasePackage({
        aPackage: value as Parameters<typeof Purchases.purchasePackage>[0]["aPackage"],
      }),
      "RC_PURCHASE_TIMEOUT",
    );
  },
  async restorePurchases() {
    const { plugin: Purchases } = await loadPurchases();
    return withTimeout(Purchases.restorePurchases(), "RC_RESTORE_TIMEOUT");
  },
  async getCustomerInfo() {
    const { plugin: Purchases } = await loadPurchases();
    return withTimeout(Purchases.getCustomerInfo(), "RC_CUSTOMER_INFO_TIMEOUT");
  },
};

const diagnosticAdapter = instrumentRevenueCatAdapter(adapter, () => ({
  platform: getPlatform(),
  apiKey: getPlatform() === "ios" ? RC_IOS_KEY : RC_ANDROID_KEY,
}));

const gate = new RevenueCatClientGate(
  diagnosticAdapter,
  async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user || (data.user as { is_anonymous?: boolean }).is_anonymous) return null;
    return data.user.id;
  },
  (matches) =>
    reportRevenueCatDiagnostic({ stage: "identity_match", outcome: "observed", matches }),
);

function diagnostic(failureStage: string, errorCode: string): void {
  console.info("[revenuecat]", {
    platform: getPlatform(),
    identityState: gate.snapshot().state,
    failureStage,
    errorCode,
  });
}

export const APPLE_MANAGE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";

export type RCStoreState = {
  storeEntitlementPresent: boolean;
  willRenew: boolean;
  expirationDate: string | null;
  productIdentifier: string | null;
  managementURL: string | null;
  verification: string | null;
};

export type TrialEligibility = "eligible" | "ineligible" | "unknown";

export async function getRevenueCatTrialEligibility(
  appUserId: string,
): Promise<Record<RevenueCatPlan, TrialEligibility>> {
  const fallback = { monthly: "unknown", annual: "unknown" } as const;
  if (!isNativePlatform()) return fallback;
  try {
    await gate.synchronizeIdentity(appUserId);
    const { plugin: Purchases } = await loadPurchases();
    const result = await settleOwnedTrialEligibility({
      expectedUserId: appUserId,
      request: withTimeout(
        Purchases.checkTrialOrIntroductoryPriceEligibility({
          productIdentifiers: [RC_PRODUCT_MONTHLY, RC_PRODUCT_ANNUAL],
        }),
        "RC_TRIAL_ELIGIBILITY_TIMEOUT",
      ),
      readLiveUserId: async () => {
        const { data, error } = await supabase.auth.getUser();
        if (error || !data.user || (data.user as { is_anonymous?: boolean }).is_anonymous)
          return null;
        return data.user.id;
      },
      fallback: {},
    });
    const classify = (productId: string): TrialEligibility => {
      const status = result[productId]?.status;
      return Number(status) === 2
        ? "eligible"
        : Number(status) === 1 || Number(status) === 3
          ? "ineligible"
          : "unknown";
    };
    return {
      monthly: classify(RC_PRODUCT_MONTHLY),
      annual: classify(RC_PRODUCT_ANNUAL),
    };
  } catch {
    diagnostic("trial_eligibility", "RC_TRIAL_ELIGIBILITY_FAILED");
    return fallback;
  }
}

type CustomerInfoShape = {
  entitlements?: {
    active?: Record<
      string,
      {
        willRenew?: boolean;
        expirationDate?: string | null;
        productIdentifier?: string | null;
        verification?: string | null;
      }
    >;
    verification?: string | null;
  };
  managementURL?: string | null;
  customerInfo?: unknown;
};

function storeState(value: unknown): RCStoreState {
  const wrapper = (value ?? {}) as CustomerInfoShape;
  const info = (wrapper.customerInfo ?? wrapper) as CustomerInfoShape;
  const entitlement = info.entitlements?.active?.[RC_ENTITLEMENT_ID];
  return {
    storeEntitlementPresent: !!entitlement,
    willRenew: !!entitlement?.willRenew,
    expirationDate: entitlement?.expirationDate ?? null,
    productIdentifier: entitlement?.productIdentifier ?? null,
    managementURL: info.managementURL ?? null,
    verification: entitlement?.verification ?? info.entitlements?.verification ?? null,
  };
}

export async function initRevenueCat(appUserId?: string): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    if (appUserId) await gate.synchronizeIdentity(appUserId);
    else await gate.configureForMetadata();
  } catch {
    diagnostic("configure", "RC_CONFIG_FAILED");
    throw new Error("RC_CONFIG_FAILED");
  }
}

export async function synchronizeRevenueCatIdentity(appUserId: string): Promise<void> {
  reportRevenueCatSync("synchronize", !!appUserId, !isNativePlatform() ? "not_native" : undefined);
  if (!isNativePlatform()) return;
  try {
    await gate.synchronizeIdentity(appUserId);
  } catch {
    diagnostic("identity", "RC_IDENTITY_FAILED");
    throw new Error("RC_IDENTITY_FAILED");
  }
}

export async function clearRevenueCatIdentity(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await gate.clearIdentity();
  } catch {
    diagnostic("logout", "RC_LOGOUT_FAILED");
    throw new Error("RC_LOGOUT_FAILED");
  }
}

export async function getCurrentOffering(): Promise<RCOffering | null> {
  if (!isNativePlatform()) return null;
  try {
    return await gate.getOffering();
  } catch {
    diagnostic("offering", "RC_OFFERING_FAILED");
    return null;
  }
}

export async function getRevenueCatStoreState(appUserId: string): Promise<RCStoreState> {
  if (!isNativePlatform())
    return {
      storeEntitlementPresent: false,
      willRenew: false,
      expirationDate: null,
      productIdentifier: null,
      managementURL: null,
      verification: null,
    };
  try {
    return storeState(await gate.getCustomerInfo(appUserId));
  } catch {
    diagnostic("customer_info", "RC_CUSTOMER_INFO_FAILED");
    throw new Error("RC_CUSTOMER_INFO_FAILED");
  }
}

export async function purchaseRevenueCatPlan(
  appUserId: string,
  plan: RevenueCatPlan,
): Promise<RevenueCatTransactionResult> {
  if (!isNativePlatform()) return { status: "provider_unavailable" };
  return gate.purchase(appUserId, plan);
}

export async function restoreRevenueCatPurchases(
  appUserId: string,
): Promise<RevenueCatTransactionResult> {
  if (!isNativePlatform()) return { status: "provider_unavailable" };
  return gate.restore(appUserId);
}

export async function configureRevenueCat(appUserId: string): Promise<void> {
  await synchronizeRevenueCatIdentity(appUserId);
}
