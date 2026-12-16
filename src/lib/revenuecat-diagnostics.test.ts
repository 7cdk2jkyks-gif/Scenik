import { expect, test } from "bun:test";
import { instrumentRevenueCatAdapter } from "./revenuecat-diagnostics";
import { RevenueCatClientGate, type RevenueCatAdapter } from "./revenuecat-client-gate";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function fixture(fail?: "configure" | "login" | "customer_info") {
  let current = "anonymous";
  let logins = 0;
  const sensitive = new Error("private@example.test token secret purchase-data");
  const adapter: RevenueCatAdapter = {
    configure: async (value) => {
      if (fail === "configure") throw sensitive;
      current = value ?? "anonymous";
    },
    getAppUserID: async () => current,
    logIn: async (value) => {
      logins++;
      if (fail === "login") throw sensitive;
      current = value;
    },
    getCustomerInfo: async () => {
      if (fail === "customer_info") throw sensitive;
      return { privatePurchaseData: "secret" };
    },
    logOut: async () => {
      current = "anonymous";
    },
    getOfferings: async () => ({ all: {} }),
    purchasePackage: async () => {
      throw new Error("must not purchase");
    },
    restorePurchases: async () => {
      throw new Error("must not restore");
    },
  };
  const events: unknown[] = [];
  const wrapped = instrumentRevenueCatAdapter(
    adapter,
    () => ({ platform: "ios", apiKey: "appl_fake_private_key" }),
    (e) => events.push(e),
  );
  return { wrapped, events, sensitive, logins: () => logins };
}

test("configure directly identifies without unconditional login; emits only safe diagnostics", async () => {
  const f = fixture();
  const matches: boolean[] = [];
  const gate = new RevenueCatClientGate(
    f.wrapped,
    async () => id,
    (m) => matches.push(m),
  );
  await gate.synchronizeIdentity(id);
  expect(f.logins()).toBe(0);
  expect(matches).toEqual([true]);
  expect(await f.wrapped.getCustomerInfo()).toEqual({ privatePurchaseData: "secret" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(f.events).toContainEqual({ stage: "configure", outcome: "success" });
  expect(f.events).toContainEqual({ stage: "customer_info", outcome: "success" });
  const key = f.events.find((e) => (e as { stage: string }).stage === "key_identity");
  expect(key).toMatchObject({
    outcome: "observed",
    platform: "ios",
    keyFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  for (const forbidden of [
    id,
    "private@example.test",
    "appl_fake_private_key",
    "privatePurchaseData",
    "secret",
  ])
    expect(JSON.stringify(f.events)).not.toContain(forbidden);
});

test("anonymous configuration invokes login exactly once and reports mismatch then match", async () => {
  const f = fixture();
  const matches: boolean[] = [];
  const gate = new RevenueCatClientGate(
    f.wrapped,
    async () => id,
    (m) => matches.push(m),
  );
  await gate.configureForMetadata();
  await gate.synchronizeIdentity(id);
  expect(f.logins()).toBe(1);
  expect(matches).toEqual([false, true]);
  expect(f.events).toContainEqual({ stage: "login", outcome: "success" });
});

for (const stage of ["configure", "login", "customer_info"] as const)
  test(`${stage} failure does not leak errors or alter rejection`, async () => {
    const f = fixture(stage);
    const action =
      stage === "configure"
        ? () => f.wrapped.configure(id)
        : stage === "login"
          ? () => f.wrapped.logIn(id)
          : () => f.wrapped.getCustomerInfo();
    try {
      await action();
      throw new Error("expected rejection");
    } catch (e) {
      expect(e).toBe(f.sensitive);
    }
    expect(f.events).toContainEqual({ stage, outcome: "failure" });
    expect(JSON.stringify(f.events)).not.toContain(f.sensitive.message);
    expect(JSON.stringify(f.events)).not.toContain(id);
  });

test("failing diagnostic observers do not change identity flow", async () => {
  const f = fixture();
  const wrapped = instrumentRevenueCatAdapter(
    f.wrapped,
    () => ({ platform: "ios" }),
    () => {
      throw new Error("sink failure");
    },
  );
  const gate = new RevenueCatClientGate(
    wrapped,
    async () => id,
    () => {
      throw new Error("sink failure");
    },
  );
  await gate.synchronizeIdentity(id);
  expect(gate.snapshot().verified).toBe(true);
});
