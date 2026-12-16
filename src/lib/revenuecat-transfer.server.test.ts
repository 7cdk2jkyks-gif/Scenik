import { test, expect } from "bun:test";
import { parseTransfer, readOwnership } from "./revenuecat-transfer.server";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const row = {
  user_id: A,
  store_transaction_id: "original-tx",
  product_id: "com.GoScenik.premium.monthly",
};
function fixture() {
  return {
    object: "list",
    next_page: null,
    items: [
      {
        object: "subscription",
        customer_id: B,
        original_customer_id: A,
        environment: "production",
        store: "app_store",
        ownership: "purchased",
        product_id: "prod-one",
        gives_access: true,
        status: "active",
        current_period_ends_at: Date.now() + 60000,
        entitlements: {
          items: [
            {
              lookup_key: "premium",
              products: { items: [{ id: "prod-one", store_identifier: row.product_id }] },
            },
          ],
        },
      },
    ],
  };
}
test("authoritative transaction lookup validates current owner, product, expiry and request boundary", async () => {
  const priorKey = process.env.REVENUECAT_V2_SECRET_KEY,
    priorProject = process.env.REVENUECAT_PROJECT_ID;
  process.env.REVENUECAT_V2_SECRET_KEY = "fixture-secret";
  process.env.REVENUECAT_PROJECT_ID = "projfixture";
  try {
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://api.revenuecat.com");
      expect(url.searchParams.get("store_subscription_identifier")).toBe("original-tx");
      expect(init?.redirect).toBe("error");
      return Response.json(fixture());
    };
    expect(await readOwnership(row, async (id) => id === B, transport)).toMatchObject({
      owner: B,
      status: "active",
    });
    expect(await readOwnership(row, async () => false, transport)).toMatchObject({
      owner: null,
      status: "expired",
    });
    const expired = fixture();
    expired.items[0].current_period_ends_at = 1;
    expect(
      await readOwnership(
        row,
        async () => true,
        async () => Response.json(expired),
      ),
    ).toMatchObject({ status: "expired" });
    for (const mutate of [
      (b: ReturnType<typeof fixture>) => {
        b.items.push({ ...b.items[0] });
      },
      (b: ReturnType<typeof fixture>) => {
        b.items[0].environment = "sandbox";
      },
      (b: ReturnType<typeof fixture>) => {
        b.items[0].product_id = "other";
      },
      (b: ReturnType<typeof fixture>) => {
        b.items[0].ownership = "family_shared";
      },
      (b: ReturnType<typeof fixture>) => {
        b.items[0].entitlements.items = [];
      },
    ]) {
      const body = fixture();
      mutate(body);
      await expect(
        readOwnership(
          row,
          async () => true,
          async () => Response.json(body),
        ),
      ).rejects.toThrow();
    }
    await expect(
      readOwnership(
        row,
        async () => true,
        async () => new Response(null, { status: 429 }),
      ),
    ).rejects.toThrow("UNAVAILABLE");
  } finally {
    if (priorKey === undefined) delete process.env.REVENUECAT_V2_SECRET_KEY;
    else process.env.REVENUECAT_V2_SECRET_KEY = priorKey;
    if (priorProject === undefined) delete process.env.REVENUECAT_PROJECT_ID;
    else process.env.REVENUECAT_PROJECT_ID = priorProject;
  }
});
test("transfer identity accepts absent environment, rejects ambiguous identities, excludes Sandbox", () => {
  const event = {
    id: "transfer",
    type: "TRANSFER",
    event_timestamp_ms: Date.now(),
    transferred_from: [A],
    transferred_to: [B],
  };
  expect(parseTransfer({ event })).toMatchObject({ from: [A], to: [B] });
  expect(parseTransfer({ event: { ...event, environment: "SANDBOX" } })).toBeNull();
  expect(() => parseTransfer({ event: { ...event, transferred_to: [A] } })).toThrow("AMBIGUOUS");
});
