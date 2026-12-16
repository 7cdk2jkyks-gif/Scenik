import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  boxRevenueCatPlugin,
  RC_PRODUCT_ANNUAL,
  RC_PRODUCT_MONTHLY,
  RevenueCatClientGate,
  revenueCatCustomerQueryKey,
  revenueCatTrialEligibilityQueryKey,
  settleOwnedTrialEligibility,
  serverAuthoritativePremium,
  validateDefaultOffering,
  waitForServerPremium,
  type RevenueCatAdapter,
  type RevenueCatOfferingShape,
} from "./revenuecat-client-gate";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function pkg(plan: "monthly" | "annual", productId?: string) {
  return {
    identifier: plan === "monthly" ? "$rc_monthly" : "$rc_annual",
    packageType: plan === "monthly" ? "MONTHLY" : "ANNUAL",
    product: {
      identifier: productId ?? (plan === "monthly" ? RC_PRODUCT_MONTHLY : RC_PRODUCT_ANNUAL),
      title: plan,
      description: plan,
      priceString: plan === "monthly" ? "£4.99" : "£49.99",
      price: plan === "monthly" ? 4.99 : 49.99,
      currencyCode: "GBP",
    },
  };
}

function offering(overrides: Partial<RevenueCatOfferingShape> = {}) {
  return {
    identifier: "default",
    monthly: pkg("monthly"),
    annual: pkg("annual"),
    availablePackages: [pkg("monthly"), pkg("annual")],
    ...overrides,
  };
}

class FakeAdapter implements RevenueCatAdapter {
  currentUser = "anonymous";
  loginError: unknown = null;
  forceMismatch = false;
  offers: unknown = offering();
  purchaseResultProduct: string | null = null;
  purchaseError: unknown = null;
  restoreError: unknown = null;
  purchaseCalls = 0;
  restoreCalls = 0;
  loginCalls: string[] = [];
  logoutCalls = 0;
  purchaseBarrier: Promise<void> | null = null;
  loginBarrier: Promise<void> | null = null;
  offeringBarrier: Promise<void> | null = null;
  offeringCalls = 0;

  async configure(appUserId?: string) {
    this.currentUser = appUserId ?? "anonymous";
  }
  async getAppUserID() {
    return this.forceMismatch ? "anonymous" : this.currentUser;
  }
  async logIn(appUserId: string) {
    this.loginCalls.push(appUserId);
    if (this.loginBarrier) await this.loginBarrier;
    if (this.loginError) throw this.loginError;
    this.currentUser = appUserId;
  }
  async logOut() {
    this.logoutCalls += 1;
    this.currentUser = "anonymous";
  }
  async getOfferings() {
    this.offeringCalls += 1;
    if (this.offeringBarrier) await this.offeringBarrier;
    return { all: { default: this.offers }, current: this.offers };
  }
  async purchasePackage(value: unknown) {
    this.purchaseCalls += 1;
    if (this.purchaseBarrier) await this.purchaseBarrier;
    if (this.purchaseError) throw this.purchaseError;
    const selected = value as { product?: { identifier?: string } };
    return {
      productIdentifier: this.purchaseResultProduct ?? selected.product?.identifier,
      customerInfo: { entitlements: { active: { premium: {} } } },
    };
  }
  async restorePurchases() {
    this.restoreCalls += 1;
    if (this.restoreError) throw this.restoreError;
    return { customerInfo: { entitlements: { active: { premium: {} } } } };
  }
  async getCustomerInfo() {
    return { customerInfo: { entitlements: { active: { premium: {} } } } };
  }
}

function createGate(
  adapter: RevenueCatAdapter,
  readLiveUserId: () => Promise<string | null> = async () => A,
) {
  return new RevenueCatClientGate(adapter, readLiveUserId);
}

describe("RevenueCat iOS Client Security Gate 1", () => {
  test("isolates delayed A trial eligibility after an account transition to B", async () => {
    const delayedA = deferred<{ monthly: string; annual: string }>();
    let liveUser = A;
    const aResult = settleOwnedTrialEligibility({
      expectedUserId: A,
      request: delayedA.promise,
      readLiveUserId: async () => liveUser,
      fallback: { monthly: "unknown", annual: "unknown" },
    });
    liveUser = B;
    delayedA.resolve({ monthly: "eligible", annual: "eligible" });
    expect(await aResult).toEqual({ monthly: "unknown", annual: "unknown" });
    expect(revenueCatTrialEligibilityQueryKey(A)).not.toEqual(
      revenueCatTrialEligibilityQueryKey(B),
    );
    expect(
      await settleOwnedTrialEligibility({
        expectedUserId: B,
        request: Promise.resolve({ monthly: "ineligible", annual: "eligible" }),
        readLiveUserId: async () => B,
        fallback: { monthly: "unknown", annual: "unknown" },
      }),
    ).toEqual({ monthly: "ineligible", annual: "eligible" });
  });
  test("boxes a Capacitor thenable proxy before it crosses Promise resolution", async () => {
    let thenReads = 0;
    let configureCalls = 0;
    const rawPlugin = new Proxy(
      {
        configure: async () => {
          configureCalls += 1;
        },
      },
      {
        get(target, property, receiver) {
          if (property === "then") {
            thenReads += 1;
            return () => undefined;
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );

    const loaded = await Promise.resolve(boxRevenueCatPlugin(rawPlugin));
    await loaded.plugin.configure();

    expect(thenReads).toBe(0);
    expect(configureCalls).toBe(1);
  });

  test("metadata configuration before auth cannot purchase", async () => {
    const adapter = new FakeAdapter();
    const gate = createGate(adapter, async () => null);
    await gate.configureForMetadata();
    expect((await gate.purchase("anonymous", "monthly")).status).toBe("identity_error");
    expect(adapter.purchaseCalls).toBe(0);
  });

  test("authenticated UUID login and exact monthly/annual purchases succeed at store layer", async () => {
    for (const plan of ["monthly", "annual"] as const) {
      const adapter = new FakeAdapter();
      const gate = createGate(adapter);
      await gate.synchronizeIdentity(A);
      expect((await gate.purchase(A, plan)).status).toBe("store_completed");
      expect(adapter.currentUser).toBe(A);
      expect(adapter.purchaseCalls).toBe(1);
    }
  });

  test("login failure, anonymous identity and current-user mismatch fail closed", async () => {
    const loginFailure = new FakeAdapter();
    loginFailure.loginError = new Error("provider detail");
    const loginFailureGate = createGate(loginFailure);
    await loginFailureGate.configureForMetadata();
    await loginFailureGate.synchronizeIdentity(A).catch(() => undefined);
    expect((await loginFailureGate.purchase(A, "monthly")).status).toBe("identity_error");
    expect(loginFailure.purchaseCalls).toBe(0);

    const mismatch = new FakeAdapter();
    mismatch.forceMismatch = true;
    const mismatchGate = createGate(mismatch);
    await mismatchGate.synchronizeIdentity(A).catch(() => undefined);
    expect((await mismatchGate.purchase(A, "monthly")).status).toBe("identity_error");
    expect(mismatch.purchaseCalls).toBe(0);
  });

  test("a stale previous-user identity cannot purchase when transition fails", async () => {
    const adapter = new FakeAdapter();
    adapter.currentUser = A;
    adapter.loginError = new Error("failed");
    const gate = createGate(adapter, async () => B);
    await gate.configureForMetadata();
    adapter.currentUser = A;
    await gate.synchronizeIdentity(B).catch(() => undefined);
    expect((await gate.purchase(B, "annual")).status).toBe("identity_error");
    expect(adapter.purchaseCalls).toBe(0);
  });

  test("offering validation rejects swapped, unknown, malformed and missing products", () => {
    expect(validateDefaultOffering(offering())).not.toBeNull();
    expect(
      validateDefaultOffering(offering({ monthly: pkg("annual"), annual: pkg("monthly") })),
    ).toBeNull();
    expect(validateDefaultOffering(offering({ monthly: pkg("monthly", "wrong") }))).toBeNull();
    expect(validateDefaultOffering(offering({ annual: null }))).toBeNull();
    expect(validateDefaultOffering({ ...offering(), identifier: "other" })).toBeNull();
  });

  test("wrong offering and mismatched purchase result never complete", async () => {
    const wrong = new FakeAdapter();
    wrong.offers = offering({ monthly: pkg("monthly", "wrong") });
    const wrongGate = createGate(wrong);
    await wrongGate.synchronizeIdentity(A);
    expect((await wrongGate.purchase(A, "monthly")).status).toBe("offering_error");
    expect(wrong.purchaseCalls).toBe(0);

    const mismatch = new FakeAdapter();
    mismatch.purchaseResultProduct = RC_PRODUCT_ANNUAL;
    const mismatchGate = createGate(mismatch);
    await mismatchGate.synchronizeIdentity(A);
    expect((await mismatchGate.purchase(A, "monthly")).status).toBe("offering_error");
  });

  test("the public gate exposes plan intent, not arbitrary package purchasing", () => {
    const gate = createGate(new FakeAdapter()) as unknown as Record<string, unknown>;
    expect(gate.purchasePackage).toBeUndefined();
    expect(typeof gate.purchase).toBe("function");
  });

  test("purchase/restore share a real mutex and double purchase is blocked", async () => {
    const adapter = new FakeAdapter();
    const barrier = deferred<void>();
    adapter.purchaseBarrier = barrier.promise;
    const gate = createGate(adapter);
    await gate.synchronizeIdentity(A);
    const first = gate.purchase(A, "monthly");
    while (adapter.purchaseCalls === 0) await Promise.resolve();
    expect((await gate.purchase(A, "monthly")).status).toBe("busy");
    expect((await gate.restore(A)).status).toBe("busy");
    barrier.resolve();
    expect((await first).status).toBe("store_completed");
    expect(adapter.purchaseCalls).toBe(1);
  });

  test("cancellation and pending release the mutex with explicit states", async () => {
    for (const error of [{ userCancelled: true, code: "1" }, { code: "20" }]) {
      const adapter = new FakeAdapter();
      adapter.purchaseError = error;
      const gate = createGate(adapter);
      await gate.synchronizeIdentity(A);
      const result = await gate.purchase(A, "monthly");
      expect(result.status).toBe(error.code === "20" ? "pending" : "cancelled");
      adapter.purchaseError = null;
      expect((await gate.restore(A)).status).toBe("store_completed");
    }
  });

  test("store completion, sandbox-like CustomerInfo and wrong products cannot authorize Premium", async () => {
    const gate = createGate(new FakeAdapter());
    await gate.synchronizeIdentity(A);
    expect((await gate.purchase(A, "monthly")).status).toBe("store_completed");
    expect(serverAuthoritativePremium(null)).toBe(false);
    expect(serverAuthoritativePremium({ isPremium: false })).toBe(false);
    expect(serverAuthoritativePremium({ isPremium: true })).toBe(true);
  });

  test("server activation polling keeps Premium locked through delay and times out safely", async () => {
    let reads = 0;
    expect(
      await waitForServerPremium({
        delaysMs: [0, 1, 1],
        sleep: async () => undefined,
        readAuthoritativePremium: async () => ++reads === 3,
      }),
    ).toBe("active");
    expect(
      await waitForServerPremium({
        delaysMs: [0, 1],
        sleep: async () => undefined,
        readAuthoritativePremium: async () => false,
      }),
    ).toBe("timeout");
  });

  test("restore requires canonical auth and verifies exact identity before SDK invocation", async () => {
    const adapter = new FakeAdapter();
    const gate = createGate(adapter);
    expect((await gate.restore("anonymous")).status).toBe("identity_error");
    expect(adapter.restoreCalls).toBe(0);
    await gate.synchronizeIdentity(A);
    expect((await gate.restore(A)).status).toBe("store_completed");
    expect(adapter.currentUser).toBe(A);
    expect(adapter.restoreCalls).toBe(1);
  });

  test("A to logout to B is serialized and stale A completion cannot win", async () => {
    const adapter = new FakeAdapter();
    const barrier = deferred<void>();
    adapter.loginBarrier = barrier.promise;
    let liveUserId: string | null = A;
    const gate = createGate(adapter, async () => liveUserId);
    await gate.configureForMetadata();
    const a = gate.synchronizeIdentity(A).catch(() => undefined);
    while (adapter.loginCalls.length === 0) await Promise.resolve();
    const logout = gate.clearIdentity();
    liveUserId = B;
    const b = gate.synchronizeIdentity(B);
    barrier.resolve();
    await Promise.all([a, logout, b]);
    expect(adapter.currentUser).toBe(B);
    expect(gate.snapshot()).toMatchObject({
      state: "IDENTITY_VERIFIED",
      verified: true,
    });
    expect(revenueCatCustomerQueryKey(A)).not.toEqual(revenueCatCustomerQueryKey(B));
  });

  test("an account transition waits behind an owned purchase and finishes isolated as B", async () => {
    const adapter = new FakeAdapter();
    const purchaseBarrier = deferred<void>();
    adapter.purchaseBarrier = purchaseBarrier.promise;
    let liveUserId: string | null = A;
    const gate = createGate(adapter, async () => liveUserId);
    await gate.synchronizeIdentity(A);
    const purchase = gate.purchase(A, "monthly");
    while (adapter.purchaseCalls === 0) await Promise.resolve();
    const logout = gate.clearIdentity();
    liveUserId = B;
    const loginB = gate.synchronizeIdentity(B);
    expect((await gate.purchase(B, "annual")).status).toBe("busy");
    purchaseBarrier.resolve();
    expect((await purchase).status).toBe("store_completed");
    await Promise.all([logout, loginB]);
    expect(adapter.currentUser).toBe(B);
    expect(gate.snapshot()).toMatchObject({
      state: "IDENTITY_VERIFIED",
      verified: true,
    });
  });

  test("a B transition defeats a deliberately late stale-A purchase without rewriting identity", async () => {
    const adapter = new FakeAdapter();
    let liveUserId: string | null = A;
    const gate = createGate(adapter, async () => liveUserId);
    await gate.configureForMetadata();
    await gate.synchronizeIdentity(A);
    const priorALogins = adapter.loginCalls.filter((id) => id === A).length;

    const bBarrier = deferred<void>();
    adapter.loginBarrier = bBarrier.promise;
    liveUserId = B;
    const transitionB = gate.synchronizeIdentity(B);
    while (!adapter.loginCalls.includes(B)) await Promise.resolve();
    const stalePurchase = gate.purchase(A, "monthly");
    expect(adapter.purchaseCalls).toBe(0);

    bBarrier.resolve();
    await transitionB;
    expect((await stalePurchase).status).toBe("identity_error");
    expect(adapter.purchaseCalls).toBe(0);
    expect(adapter.loginCalls.filter((id) => id === A)).toHaveLength(priorALogins);
    expect(adapter.currentUser).toBe(B);
    expect(gate.snapshot()).toMatchObject({
      state: "IDENTITY_VERIFIED",
      verified: true,
    });
  });

  test("a B transition defeats a deliberately late stale-A restore", async () => {
    const adapter = new FakeAdapter();
    let liveUserId: string | null = A;
    const gate = createGate(adapter, async () => liveUserId);
    await gate.configureForMetadata();
    await gate.synchronizeIdentity(A);
    const priorALogins = adapter.loginCalls.filter((id) => id === A).length;

    const bBarrier = deferred<void>();
    adapter.loginBarrier = bBarrier.promise;
    liveUserId = B;
    const transitionB = gate.synchronizeIdentity(B);
    while (!adapter.loginCalls.includes(B)) await Promise.resolve();
    const staleRestore = gate.restore(A);
    expect(adapter.restoreCalls).toBe(0);

    bBarrier.resolve();
    await transitionB;
    expect((await staleRestore).status).toBe("identity_error");
    expect(adapter.restoreCalls).toBe(0);
    expect(adapter.loginCalls.filter((id) => id === A)).toHaveLength(priorALogins);
    expect(adapter.currentUser).toBe(B);
  });

  test("stale A component state is denied when the live Supabase owner is B", async () => {
    const adapter = new FakeAdapter();
    const gate = createGate(adapter, async () => B);
    await gate.synchronizeIdentity(B);
    const priorALogins = adapter.loginCalls.filter((id) => id === A).length;

    expect((await gate.purchase(A, "monthly")).status).toBe("identity_error");
    expect((await gate.restore(A)).status).toBe("identity_error");
    expect(adapter.purchaseCalls).toBe(0);
    expect(adapter.restoreCalls).toBe(0);
    expect(adapter.loginCalls.filter((id) => id === A)).toHaveLength(priorALogins);
    expect(adapter.currentUser).toBe(B);
  });

  test("an auth change while product metadata is pending aborts before the Store boundary", async () => {
    const adapter = new FakeAdapter();
    let liveUserId: string | null = A;
    const gate = createGate(adapter, async () => liveUserId);
    await gate.synchronizeIdentity(A);
    const offeringBarrier = deferred<void>();
    adapter.offeringBarrier = offeringBarrier.promise;

    const purchase = gate.purchase(A, "monthly");
    while (adapter.offeringCalls === 0) await Promise.resolve();
    liveUserId = B;
    offeringBarrier.resolve();

    expect((await purchase).status).toBe("identity_error");
    expect(adapter.purchaseCalls).toBe(0);
  });

  test("a same-user transaction waits for the active auth transition and then succeeds", async () => {
    const adapter = new FakeAdapter();
    const bBarrier = deferred<void>();
    adapter.loginBarrier = bBarrier.promise;
    const gate = createGate(adapter, async () => B);
    await gate.configureForMetadata();

    const transitionB = gate.synchronizeIdentity(B);
    while (!adapter.loginCalls.includes(B)) await Promise.resolve();
    const purchase = gate.purchase(B, "annual");
    expect(adapter.offeringCalls).toBe(0);
    expect(adapter.purchaseCalls).toBe(0);

    bBarrier.resolve();
    await transitionB;
    expect((await purchase).status).toBe("store_completed");
    expect(adapter.purchaseCalls).toBe(1);
    expect(adapter.currentUser).toBe(B);
  });

  test("normal same-user restore still succeeds through live and SDK ownership checks", async () => {
    const adapter = new FakeAdapter();
    const gate = createGate(adapter);
    await gate.synchronizeIdentity(A);
    expect((await gate.restore(A)).status).toBe("store_completed");
    expect(adapter.restoreCalls).toBe(1);
  });

  test("source authorization and pricing boundaries stay wired to Production seams", async () => {
    const subscription = await readFile(
      new URL("../hooks/useSubscription.ts", import.meta.url),
      "utf8",
    );
    const pricing = await readFile(new URL("../routes/pricing.tsx", import.meta.url), "utf8");
    const plan = await readFile(
      new URL("../routes/_authenticated/plan.tsx", import.meta.url),
      "utf8",
    );
    const revenuecat = await readFile(new URL("./revenuecat.ts", import.meta.url), "utf8");
    expect(subscription).toContain("serverAuthoritativePremium(paddle.data)");
    expect(subscription).not.toContain("rcPremium");
    expect(plan).toContain("if (isPremium && result) void saveLastPlan(result)");
    expect(pricing).toContain('rcPkg?.priceString ?? "Price unavailable"');
    expect(pricing).toMatch(/native\s*\? rcOffering.data\?\.monthly/);
    expect(pricing).toMatch(/native\s*\? rcOffering.data\?\.annual/);
    expect(pricing).not.toContain("2 months free");
    expect(pricing).not.toContain("purchaseRCPackage");
    expect(revenuecat).not.toContain("export async function purchaseRCPackage");
  });
});
