import type { RevenueCatAdapter } from "./revenuecat-client-gate";

type Stage = "configure" | "login" | "customer_info" | "identity_match" | "key_identity";
type Event = {
  stage: Stage;
  outcome: "success" | "failure" | "observed";
  matches?: boolean;
  platform?: "ios" | "android" | "web";
  keyFingerprint?: string;
};
type Sink = (event: Event) => void;

// Never accept SDK responses/errors or identifiers as diagnostic payloads.
export function reportRevenueCatDiagnostic(event: Event): void {
  if (event.outcome === "failure")
    console.info("[revenuecat-identity]", { stage: event.stage, outcome: "failure" });
}

export function instrumentRevenueCatAdapter(
  adapter: RevenueCatAdapter,
  configuration: () => { platform: "ios" | "android" | "web"; apiKey?: string },
  sink: Sink = reportRevenueCatDiagnostic,
): RevenueCatAdapter {
  const emit = (event: Event) => {
    try {
      sink(event);
    } catch {
      /* Observability must not affect authentication. */
    }
  };
  const observe = async <T>(stage: Stage, action: () => Promise<T>): Promise<T> => {
    try {
      const value = await action();
      emit({ stage, outcome: "success" });
      return value;
    } catch (error) {
      emit({ stage, outcome: "failure" });
      throw error;
    }
  };
  const identifyKey = async () => {
    try {
      const { apiKey, platform } = configuration();
      if (!apiKey) {
        emit({ stage: "key_identity", outcome: "failure", platform });
        return;
      }
      // A digest identifies the configured public SDK key for out-of-band project
      // comparison. It is not a claimed/verified RevenueCat project identifier.
      const hash = await globalThis.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(apiKey),
      );
      const keyFingerprint = Array.from(new Uint8Array(hash), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      emit({ stage: "key_identity", outcome: "observed", platform, keyFingerprint });
    } catch {
      emit({ stage: "key_identity", outcome: "failure" });
    }
  };
  return {
    configure: (id) => {
      void identifyKey();
      return observe("configure", () => adapter.configure(id));
    },
    logIn: (id) => observe("login", () => adapter.logIn(id)),
    getCustomerInfo: () => observe("customer_info", () => adapter.getCustomerInfo()),
    getAppUserID: () => adapter.getAppUserID(),
    logOut: () => adapter.logOut(),
    getOfferings: () => adapter.getOfferings(),
    purchasePackage: (value) => adapter.purchasePackage(value),
    restorePurchases: () => adapter.restorePurchases(),
  };
}
