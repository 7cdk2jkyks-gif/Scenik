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
              project_id: "projfixture",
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

test("expired empty-entitlement evidence is revocation-only and catalog/project bound", async () => {
  const priorKey = process.env.REVENUECAT_V2_SECRET_KEY;
  const priorProject = process.env.REVENUECAT_PROJECT_ID;
  process.env.REVENUECAT_V2_SECRET_KEY = "fixture-secret";
  process.env.REVENUECAT_PROJECT_ID = "proj305cd464";
  const expired = () => {
    const body = fixture();
    Object.assign(body.items[0], {
      product_id: "prodcfb7043cf8",
      gives_access: false,
      status: "expired",
      current_period_ends_at: 1,
    });
    body.items[0].entitlements.items = [];
    return body;
  };
  try {
    expect(
      await readOwnership(
        row,
        async () => true,
        async () => Response.json(expired()),
      ),
    ).toMatchObject({ owner: B, status: "expired" });
    for (const patch of [
      { gives_access: true },
      { status: "active" },
      { current_period_ends_at: Date.now() + 60000 },
      { current_period_ends_at: null },
      { product_id: "unknown" },
      { product_id: "prod3ab9ea3224" },
      { environment: "sandbox" },
      { store: "mac_app_store" },
    ]) {
      const body = expired();
      Object.assign(body.items[0], patch);
      await expect(
        readOwnership(
          row,
          async () => true,
          async () => Response.json(body),
        ),
      ).rejects.toThrow();
    }
    process.env.REVENUECAT_PROJECT_ID = "projother";
    await expect(
      readOwnership(
        row,
        async () => true,
        async () => Response.json(expired()),
      ),
    ).rejects.toThrow();
    const wrongProject = fixture();
    await expect(
      readOwnership(
        row,
        async () => true,
        async () => Response.json(wrongProject),
      ),
    ).rejects.toThrow();
  } finally {
    if (priorKey === undefined) delete process.env.REVENUECAT_V2_SECRET_KEY;
    else process.env.REVENUECAT_V2_SECRET_KEY = priorKey;
    if (priorProject === undefined) delete process.env.REVENUECAT_PROJECT_ID;
    else process.env.REVENUECAT_PROJECT_ID = priorProject;
  }
});

test("omitted expansion requires independently verified project/product/entitlement association", async () => {
  const saved = {
    key: process.env.REVENUECAT_V2_SECRET_KEY,
    project: process.env.REVENUECAT_PROJECT_ID,
  };
  process.env.REVENUECAT_V2_SECRET_KEY = "fixture-secret";
  process.env.REVENUECAT_PROJECT_ID = "proj305cd464";
  const body = () => {
    const b = fixture();
    b.items[0].product_id = "prodcfb7043cf8";
    Object.assign(b.items[0].entitlements.items[0], {
      id: "entl8b84344261",
      project_id: "proj305cd464",
    });
    Reflect.deleteProperty(b.items[0].entitlements.items[0], "products");
    return b;
  };
  const read = (b: ReturnType<typeof fixture>, permanent = true) =>
    readOwnership(
      row,
      async () => permanent,
      async () => Response.json(b),
    );
  try {
    expect(await read(body())).toMatchObject({ owner: B, status: "active" });
    const annual = body();
    annual.items[0].product_id = "prod3ab9ea3224";
    expect(
      await readOwnership(
        { ...row, product_id: "com.GoScenik.premium.annual" },
        async () => true,
        async () => Response.json(annual),
      ),
    ).toMatchObject({ status: "active" });
    expect(await read(body(), false)).toMatchObject({ owner: null, status: "expired" });
    for (const patch of [
      { gives_access: false },
      { current_period_ends_at: 1 },
      { current_period_ends_at: null },
    ]) {
      const b = body();
      Object.assign(b.items[0], patch);
      expect(await read(b)).toMatchObject({ status: "expired" });
    }
    for (const patch of [
      { product_id: "unknown" },
      { product_id: "prod3ab9ea3224" },
      { environment: "sandbox" },
      { ownership: "family_shared" },
      { store: "mac_app_store" },
      { current_period_ends_at: "future" },
    ]) {
      const b = body();
      Object.assign(b.items[0], patch);
      await expect(read(b)).rejects.toThrow();
    }
    for (const patch of [
      { id: "other" },
      { project_id: "projother" },
      { lookup_key: "other" },
      { products: null },
      { products: { items: [] } },
      { products: { next_page: "more", items: [] } },
      { products: { items: [{ id: "prodcfb7043cf8", store_identifier: "wrong" }] } },
    ]) {
      const b = body();
      Object.assign(b.items[0].entitlements.items[0], patch);
      await expect(read(b)).rejects.toThrow();
    }
    const missing = body();
    missing.items[0].entitlements.items = [];
    await expect(read(missing)).rejects.toThrow();
    const duplicate = body();
    duplicate.items[0].entitlements.items.push({ ...duplicate.items[0].entitlements.items[0] });
    await expect(read(duplicate)).rejects.toThrow("AMBIGUOUS");
    const paginated = body();
    Object.assign(paginated.items[0].entitlements, { next_page: "more" });
    await expect(read(paginated)).rejects.toThrow("AMBIGUOUS");
    process.env.REVENUECAT_PROJECT_ID = "projother";
    await expect(read(body())).rejects.toThrow();
  } finally {
    if (saved.key === undefined) delete process.env.REVENUECAT_V2_SECRET_KEY;
    else process.env.REVENUECAT_V2_SECRET_KEY = saved.key;
    if (saved.project === undefined) delete process.env.REVENUECAT_PROJECT_ID;
    else process.env.REVENUECAT_PROJECT_ID = saved.project;
  }
});
