import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

// Isolate module mocks so the production adapter can be exercised without
// leaking fake Auth/native bindings into the rest of the regression suite.
test("native trial eligibility uses both configured product identifiers", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const script = `
    import assert from "node:assert/strict";
    import { mock } from "bun:test";
    const user = "11111111-1111-4111-8111-111111111111";
    globalThis.fetch = () => { throw new Error("NETWORK_FORBIDDEN"); };
    globalThis.window = { setTimeout: () => 0 };
    mock.module("@/lib/native", () => ({ getPlatform: () => "ios", isNativePlatform: () => true }));
    mock.module("@/integrations/supabase/client", () => ({
      supabase: { auth: { getUser: async () => ({data: {user: {id: user}}, error: null}) } },
    }));
    let requested;
    let verification;
    mock.module("@revenuecat/purchases-capacitor", () => ({
      ENTITLEMENT_VERIFICATION_MODE: { INFORMATIONAL: "INFORMATIONAL" },
      Purchases: {
        configure: async (input) => { verification = input.entitlementVerificationMode; },
        getAppUserID: async () => ({appUserID: user}),
        checkTrialOrIntroductoryPriceEligibility: async ({productIdentifiers}) => {
          requested = productIdentifiers;
          return { [productIdentifiers[0]]: {status: 2}, [productIdentifiers[1]]: {status: 1} };
        },
      },
    }));
    const adapter = await import("./src/lib/revenuecat.ts");
    assert.deepEqual(await adapter.getRevenueCatTrialEligibility(user), {monthly: "eligible", annual: "ineligible"});
    assert.deepEqual(requested, [adapter.RC_PRODUCT_MONTHLY, adapter.RC_PRODUCT_ANNUAL]);
    assert.equal(verification, "INFORMATIONAL");
  `;
  const result = Bun.spawnSync([process.execPath, "--eval", script], {
    cwd: root,
    env: { ...process.env, VITE_REVENUECAT_IOS_PUBLIC_SDK_KEY: "appl_local_fixture" },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(new TextDecoder().decode(result.stderr)).toBe("");
  expect(result.exitCode).toBe(0);
});
