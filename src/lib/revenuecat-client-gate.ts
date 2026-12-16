import { reportRevenueCatSync } from "./revenuecat-sync-diagnostics";
export const RC_ENTITLEMENT_ID = "premium";
export const RC_OFFERING_ID = "default";
export const RC_PRODUCT_MONTHLY = "com.GoScenik.premium.monthly";
export const RC_PRODUCT_ANNUAL = "com.GoScenik.premium.annual";

export type RevenueCatPlan = "monthly" | "annual";
export type RevenueCatIdentityState =
  "UNINITIALIZED" | "CONFIGURED" | "IDENTITY_SYNCING" | "IDENTITY_VERIFIED" | "IDENTITY_FAILED";

export type RevenueCatProductShape = {
  identifier?: string;
  title?: string;
  description?: string;
  priceString?: string;
  price?: number;
  currencyCode?: string;
  introPrice?: { price?: number; period?: string; cycles?: number } | null;
};

export type RevenueCatPackageShape = {
  identifier?: string;
  packageType?: string;
  product?: RevenueCatProductShape;
};

export type RevenueCatOfferingShape = {
  identifier?: string;
  monthly?: unknown;
  annual?: unknown;
  availablePackages?: unknown[];
};

export type RevenueCatOfferingsShape = {
  all?: Record<string, unknown>;
  current?: unknown;
};

export type RCPackage = {
  identifier: string;
  packageType: string;
  billing: RevenueCatPlan;
  productIdentifier: string;
  title: string;
  description: string;
  priceString: string;
  price: number;
  currencyCode: string;
  trialDurationDays: number | null;
  raw: unknown;
};

export type RCOffering = {
  identifier: string;
  monthly: RCPackage | null;
  annual: RCPackage | null;
  all: RCPackage[];
};

export interface RevenueCatAdapter {
  configure(appUserId?: string): Promise<void>;
  getAppUserID(): Promise<string>;
  logIn(appUserId: string): Promise<void>;
  logOut(): Promise<void>;
  getOfferings(): Promise<RevenueCatOfferingsShape>;
  purchasePackage(value: unknown): Promise<{ productIdentifier?: string; customerInfo?: unknown }>;
  restorePurchases(): Promise<unknown>;
  getCustomerInfo(): Promise<unknown>;
}

export type ReadLiveAuthenticatedUserId = () => Promise<string | null>;

// Capacitor plugins are proxies that may expose a synthetic `then` property.
// Box the proxy before it crosses a Promise resolution boundary so it cannot be
// assimilated as a thenable before the first native method is invoked.
export function boxRevenueCatPlugin<T>(plugin: T): { plugin: T } {
  return { plugin };
}

export type RevenueCatTransactionResult =
  | { status: "store_completed" }
  | { status: "cancelled" }
  | { status: "pending" }
  | { status: "busy" }
  | { status: "identity_error" }
  | { status: "offering_error" }
  | { status: "provider_unavailable" };

class GateError extends Error {
  constructor(readonly code: "IDENTITY" | "OFFERING") {
    super(code);
  }
}

export function isCanonicalUserId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function revenueCatCustomerQueryKey(userId: string | null | undefined) {
  return ["rc-customer-info", isCanonicalUserId(userId) ? userId : "signed-out"] as const;
}

export function revenueCatTrialEligibilityQueryKey(userId: string | null | undefined) {
  return [
    "revenuecat-trial-eligibility",
    isCanonicalUserId(userId) ? userId : "signed-out",
  ] as const;
}

export async function settleOwnedTrialEligibility<T>(input: {
  expectedUserId: string;
  request: Promise<T>;
  readLiveUserId(): Promise<string | null>;
  fallback: T;
}): Promise<T> {
  if (!isCanonicalUserId(input.expectedUserId)) return input.fallback;
  const result = await input.request;
  return (await input.readLiveUserId()) === input.expectedUserId ? result : input.fallback;
}

export function expectedProductId(plan: RevenueCatPlan): string {
  return plan === "monthly" ? RC_PRODUCT_MONTHLY : RC_PRODUCT_ANNUAL;
}

function normalisePackage(value: unknown, plan: RevenueCatPlan): RCPackage | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as RevenueCatPackageShape;
  const product = raw.product;
  if (!product || product.identifier !== expectedProductId(plan)) return null;
  const expectedPackageType = plan === "monthly" ? "MONTHLY" : "ANNUAL";
  const expectedPackageId = plan === "monthly" ? "$rc_monthly" : "$rc_annual";
  if (raw.packageType !== expectedPackageType || raw.identifier !== expectedPackageId) return null;
  if (!product.priceString || typeof product.price !== "number" || !product.currencyCode)
    return null;
  return {
    identifier: raw.identifier ?? "",
    packageType: raw.packageType ?? "",
    billing: plan,
    productIdentifier: product.identifier,
    title: product.title ?? "",
    description: product.description ?? "",
    priceString: product.priceString,
    price: product.price,
    currencyCode: product.currencyCode,
    trialDurationDays:
      product.introPrice?.price === 0 &&
      product.introPrice.period === "P1W" &&
      product.introPrice.cycles === 1
        ? 7
        : null,
    raw: value,
  };
}

export function validateDefaultOffering(value: unknown): RCOffering | null {
  if (!value || typeof value !== "object") return null;
  const offering = value as RevenueCatOfferingShape;
  if (offering.identifier && offering.identifier !== RC_OFFERING_ID) return null;
  const monthly = normalisePackage(offering.monthly, "monthly");
  const annual = normalisePackage(offering.annual, "annual");
  if (!monthly || !annual) return null;
  return {
    identifier: offering.identifier ?? RC_OFFERING_ID,
    monthly,
    annual,
    all: [monthly, annual],
  };
}

function providerError(error: unknown): RevenueCatTransactionResult {
  const value = error as {
    userCancelled?: boolean;
    code?: string;
    message?: string;
  };
  if (value.userCancelled || value.code === "1") return { status: "cancelled" };
  if (value.code === "20") return { status: "pending" };
  return { status: "provider_unavailable" };
}

export class RevenueCatClientGate {
  private configured = false;
  private configurationPromise: Promise<void> | null = null;
  private identityState: RevenueCatIdentityState = "UNINITIALIZED";
  private verifiedUserId: string | null = null;
  private identityGeneration = 0;
  private identityQueue: Promise<unknown> = Promise.resolve();
  private transactionInProgress = false;

  constructor(
    private readonly adapter: RevenueCatAdapter,
    private readonly readLiveAuthenticatedUserId: ReadLiveAuthenticatedUserId,
    private readonly reportIdentityMatch: (matches: boolean) => void = () => undefined,
  ) {}

  private reportMatch(matches: boolean): void {
    try {
      this.reportIdentityMatch(matches);
    } catch {
      /* Diagnostics never alter identity. */
    }
  }

  snapshot(): {
    state: RevenueCatIdentityState;
    verified: boolean;
    transactionInProgress: boolean;
  } {
    return {
      state: this.identityState,
      verified: this.identityState === "IDENTITY_VERIFIED" && this.verifiedUserId !== null,
      transactionInProgress: this.transactionInProgress,
    };
  }

  private async ensureConfigured(appUserId?: string): Promise<void> {
    if (this.configured) return;
    this.configurationPromise ??= this.adapter.configure(appUserId).then(() => {
      this.configured = true;
      this.identityState = "CONFIGURED";
    });
    try {
      await this.configurationPromise;
    } catch {
      this.configurationPromise = null;
      this.identityState = "IDENTITY_FAILED";
      throw new GateError("IDENTITY");
    }
  }

  async configureForMetadata(): Promise<void> {
    await this.ensureConfigured();
  }

  private queueOwnedIdentityOperation<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    reportRevenueCatSync(
      "identity_queue",
      !!userId,
      !isCanonicalUserId(userId) ? "invalid_user_id" : undefined,
    );
    if (!isCanonicalUserId(userId)) return Promise.reject(new GateError("IDENTITY"));
    const generation = ++this.identityGeneration;
    this.verifiedUserId = null;
    this.identityState = "IDENTITY_SYNCING";
    const transition = this.identityQueue
      .catch(() => undefined)
      .then(async () => {
        if (generation !== this.identityGeneration) {
          reportRevenueCatSync("identity_queue", !!userId, "superseded");
          throw new GateError("IDENTITY");
        }
        try {
          await this.ensureConfigured(userId);
          let current = await this.adapter.getAppUserID();
          this.reportMatch(current === userId);
          if (current !== userId) {
            await this.adapter.logIn(userId);
            current = await this.adapter.getAppUserID();
            this.reportMatch(current === userId);
          }
          if (generation !== this.identityGeneration || current !== userId)
            throw new GateError("IDENTITY");
        } catch (error) {
          if (error instanceof GateError) throw error;
          throw new GateError("IDENTITY");
        }
        this.verifiedUserId = userId;
        this.identityState = "IDENTITY_VERIFIED";
        return operation();
      });
    this.identityQueue = transition.catch(() => {
      if (generation === this.identityGeneration) {
        this.verifiedUserId = null;
        this.identityState = "IDENTITY_FAILED";
      }
    });
    return transition;
  }

  synchronizeIdentity(userId: string): Promise<void> {
    return this.queueOwnedIdentityOperation(userId, async () => undefined);
  }

  clearIdentity(): Promise<void> {
    const generation = ++this.identityGeneration;
    this.verifiedUserId = null;
    this.identityState = this.configured ? "IDENTITY_SYNCING" : "UNINITIALIZED";
    const transition = this.identityQueue
      .catch(() => undefined)
      .then(async () => {
        if (this.configured) await this.adapter.logOut();
        if (generation !== this.identityGeneration) return;
        this.identityState = this.configured ? "CONFIGURED" : "UNINITIALIZED";
      });
    this.identityQueue = transition.catch(() => {
      if (generation === this.identityGeneration) this.identityState = "IDENTITY_FAILED";
    });
    return transition;
  }

  async getOffering(): Promise<RCOffering | null> {
    await this.configureForMetadata();
    const offerings = await this.adapter.getOfferings();
    const selected = offerings.all?.[RC_OFFERING_ID] ?? offerings.current ?? null;
    return validateDefaultOffering(selected);
  }

  private async verifyCurrentOwner(expectedUserId: string, generation: number): Promise<void> {
    let liveUserId: string | null;
    try {
      liveUserId = await this.readLiveAuthenticatedUserId();
    } catch {
      throw new GateError("IDENTITY");
    }
    if (
      !isCanonicalUserId(liveUserId) ||
      liveUserId !== expectedUserId ||
      generation !== this.identityGeneration ||
      this.identityState !== "IDENTITY_VERIFIED" ||
      this.verifiedUserId !== liveUserId
    )
      throw new GateError("IDENTITY");

    let revenueCatUserId: string;
    try {
      revenueCatUserId = await this.adapter.getAppUserID();
      liveUserId = await this.readLiveAuthenticatedUserId();
    } catch {
      throw new GateError("IDENTITY");
    }
    if (
      !isCanonicalUserId(liveUserId) ||
      liveUserId !== expectedUserId ||
      revenueCatUserId !== expectedUserId ||
      generation !== this.identityGeneration ||
      this.identityState !== "IDENTITY_VERIFIED" ||
      this.verifiedUserId !== expectedUserId
    )
      throw new GateError("IDENTITY");
  }

  private assertCurrentOwner(expectedUserId: string, generation: number): void {
    if (
      generation !== this.identityGeneration ||
      this.identityState !== "IDENTITY_VERIFIED" ||
      this.verifiedUserId !== expectedUserId
    )
      throw new GateError("IDENTITY");
  }

  private async ownedOperation(
    userId: string,
    operation: (
      invokeAtVerifiedStoreBoundary: <T>(storeCall: () => Promise<T>) => Promise<T>,
    ) => Promise<RevenueCatTransactionResult>,
  ): Promise<RevenueCatTransactionResult> {
    if (this.transactionInProgress) return { status: "busy" };
    this.transactionInProgress = true;
    try {
      if (!isCanonicalUserId(userId)) throw new GateError("IDENTITY");
      const activeIdentityTransition = this.identityQueue;
      await activeIdentityTransition;
      const generation = this.identityGeneration;
      await this.verifyCurrentOwner(userId, generation);
      const invokeAtVerifiedStoreBoundary = async <T>(storeCall: () => Promise<T>) => {
        await this.verifyCurrentOwner(userId, generation);
        this.assertCurrentOwner(userId, generation);
        return storeCall();
      };
      return await operation(invokeAtVerifiedStoreBoundary);
    } catch (error) {
      if (error instanceof GateError)
        return {
          status: error.code === "IDENTITY" ? "identity_error" : "offering_error",
        };
      return providerError(error);
    } finally {
      this.transactionInProgress = false;
    }
  }

  purchase(userId: string, plan: RevenueCatPlan): Promise<RevenueCatTransactionResult> {
    return this.ownedOperation(userId, async (invokeAtVerifiedStoreBoundary) => {
      const offering = await this.getOffering();
      const pkg = plan === "monthly" ? offering?.monthly : offering?.annual;
      if (!pkg || pkg.productIdentifier !== expectedProductId(plan))
        throw new GateError("OFFERING");
      try {
        const result = await invokeAtVerifiedStoreBoundary(() =>
          this.adapter.purchasePackage(pkg.raw),
        );
        if (result.productIdentifier !== expectedProductId(plan))
          return { status: "offering_error" };
        return { status: "store_completed" };
      } catch (error) {
        if (error instanceof GateError) throw error;
        return providerError(error);
      }
    });
  }

  restore(userId: string): Promise<RevenueCatTransactionResult> {
    return this.ownedOperation(userId, async (invokeAtVerifiedStoreBoundary) => {
      try {
        await invokeAtVerifiedStoreBoundary(() => this.adapter.restorePurchases());
        return { status: "store_completed" };
      } catch (error) {
        if (error instanceof GateError) throw error;
        return providerError(error);
      }
    });
  }

  async getCustomerInfo(userId: string): Promise<unknown> {
    if (!isCanonicalUserId(userId)) throw new GateError("IDENTITY");
    const activeIdentityTransition = this.identityQueue;
    await activeIdentityTransition;
    const generation = this.identityGeneration;
    await this.verifyCurrentOwner(userId, generation);
    return this.adapter.getCustomerInfo();
  }
}

export async function waitForServerPremium(input: {
  readAuthoritativePremium: () => Promise<boolean>;
  delaysMs?: readonly number[];
  sleep?: (milliseconds: number) => Promise<void>;
}): Promise<"active" | "timeout"> {
  const delays = input.delaysMs ?? [0, 750, 1_500, 3_000, 5_000];
  const sleep =
    input.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  for (const delay of delays) {
    if (delay > 0) await sleep(delay);
    if (await input.readAuthoritativePremium()) return "active";
  }
  return "timeout";
}

export function serverAuthoritativePremium(value: { isPremium?: boolean } | null | undefined) {
  return value?.isPremium === true;
}
