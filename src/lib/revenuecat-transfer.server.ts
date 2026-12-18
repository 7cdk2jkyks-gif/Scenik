/** Server-only RevenueCat v2 evidence. Never accepts SDK/client CustomerInfo. */
export type StoredAppleSubscription = {
  store_transaction_id: string;
  user_id: string;
  product_id: string;
};
export type Transfer = { id: string; at: string; from: string[]; to: string[] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parseTransfer(payload: unknown): Transfer | null {
  const e = (payload as { event?: Record<string, unknown> } | null)?.event;
  if (e?.type !== "TRANSFER" || e.environment === "SANDBOX") return null;
  const ids = (v: unknown): string[] => {
    if (
      !Array.isArray(v) ||
      !v.length ||
      v.length > 20 ||
      v.some((x) => typeof x !== "string" || !x || x.length > 1500)
    )
      throw Error("TRANSFER_IDENTITY_AMBIGUOUS");
    return [...new Set(v)] as string[];
  };
  if (
    typeof e.id !== "string" ||
    !e.id ||
    e.id.length > 255 ||
    typeof e.event_timestamp_ms !== "number" ||
    !Number.isSafeInteger(e.event_timestamp_ms) ||
    e.event_timestamp_ms <= 0 ||
    e.event_timestamp_ms > Date.now() + 60000
  )
    throw Error("TRANSFER_INVALID");
  const from = ids(e.transferred_from),
    to = ids(e.transferred_to);
  if (from.some((x) => to.includes(x))) throw Error("TRANSFER_IDENTITY_AMBIGUOUS");
  return { id: e.id, at: new Date(e.event_timestamp_ms).toISOString(), from, to };
}
export function localOwners(t: Transfer): string[] {
  return [...new Set([...t.from, ...t.to].filter((x) => uuid.test(x)))];
}
export type OwnershipEvidence = {
  transaction: string;
  owner: string | null;
  status: "active" | "trialing" | "expired";
  end: string | null;
  observed_at: string;
};
export async function readOwnership(
  row: StoredAppleSubscription,
  permanentUser: (id: string) => Promise<boolean>,
  transport: typeof fetch = fetch,
): Promise<OwnershipEvidence> {
  const key = process.env.REVENUECAT_V2_SECRET_KEY;
  const project = process.env.REVENUECAT_PROJECT_ID;
  if (!key || !project || !/^proj[a-zA-Z0-9]+$/.test(project))
    throw Error("TRANSFER_CONFIG_UNAVAILABLE");
  const url = new URL(`https://api.revenuecat.com/v2/projects/${project}/subscriptions`);
  url.searchParams.set("store_subscription_identifier", row.store_transaction_id);
  const observedAt = new Date().toISOString();
  const response = await transport(url, {
    headers: { Authorization: `Bearer ${key}` },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (response.status !== 200) throw Error("TRANSFER_PROVIDER_UNAVAILABLE");
  const body = await response.json();
  if (
    body.object !== "list" ||
    body.next_page ||
    !Array.isArray(body.items) ||
    body.items.length !== 1
  )
    throw Error("TRANSFER_EVIDENCE_AMBIGUOUS");
  const s = body.items[0];
  if (
    s.object !== "subscription" ||
    typeof s.customer_id !== "string" ||
    s.environment !== "production" ||
    !["app_store", "mac_app_store"].includes(s.store) ||
    s.ownership !== "purchased"
  )
    throw Error("TRANSFER_EVIDENCE_DENIED");
  const end = s.current_period_ends_at;
  if (end !== null && (!Number.isSafeInteger(end) || end <= 0))
    throw Error("TRANSFER_EXPIRY_INVALID");
  // Independently verified dashboard catalog, 17 December 2026.
  // An omitted expansion is not a grant: the current subscription must still
  // return the exact project-bound Premium entitlement and pass every access gate.
  const verifiedProducts: Record<string, string> = {
    prodcfb7043cf8: "com.GoScenik.premium.monthly",
    prod3ab9ea3224: "com.GoScenik.premium.annual",
  };
  // v2 product_id is an RC ID, not the App Store product string.
  const ent = s.entitlements;
  if (ent?.next_page || !Array.isArray(ent?.items)) throw Error("TRANSFER_ENTITLEMENT_AMBIGUOUS");
  const premiums = ent.items.filter(
    (x: { lookup_key?: string } | null) => x?.lookup_key === "premium",
  );
  if (premiums.length > 1) throw Error("TRANSFER_ENTITLEMENT_AMBIGUOUS");
  const premium = premiums[0];
  const products = premium?.products;
  const verifiedExpiredWithoutEntitlements =
    project === "proj305cd464" &&
    s.store === "app_store" &&
    s.status === "expired" &&
    s.gives_access === false &&
    end !== null &&
    end <= Date.now() &&
    ent.items.length === 0 &&
    Object.hasOwn(verifiedProducts, s.product_id) &&
    verifiedProducts[s.product_id] === row.product_id;
  // RevenueCat entitlements/products are expandable. Do not require an
  // expansion that subscriptions:read does not return; never ignore a supplied
  // conflicting, empty, paginated or malformed expansion.
  const catalogPairMatches =
    project === "proj305cd464" &&
    s.store === "app_store" &&
    Object.hasOwn(verifiedProducts, s.product_id) &&
    verifiedProducts[s.product_id] === row.product_id;
  const productMatches =
    premium && !Object.hasOwn(premium, "products")
      ? catalogPairMatches && premium.id === "entl8b84344261"
      : !products?.next_page &&
        Array.isArray(products?.items) &&
        products.items.some(
          (p: { id?: string; store_identifier?: string } | null) =>
            p?.id === s.product_id && p?.store_identifier === row.product_id,
        );
  if (
    !verifiedExpiredWithoutEntitlements &&
    (!premium || premium.project_id !== project || !productMatches)
  )
    throw Error("TRANSFER_PRODUCT_DENIED");
  const approved = (
    process.env.SCENIK_REVENUECAT_PRODUCT_IDS ||
    "com.GoScenik.premium.monthly,com.GoScenik.premium.annual"
  )
    .split(",")
    .map((x) => x.trim());
  if (!approved.includes(row.product_id) || typeof s.gives_access !== "boolean")
    throw Error("TRANSFER_PRODUCT_DENIED");

  const owner =
    uuid.test(s.customer_id) && (await permanentUser(s.customer_id)) ? s.customer_id : null;
  const active = owner !== null && s.gives_access && end !== null && end > Date.now();
  return {
    transaction: row.store_transaction_id,
    owner,
    status: active ? (s.status === "trialing" ? "trialing" : "active") : "expired",
    end: end === null ? null : new Date(end).toISOString(),
    observed_at: observedAt,
  };
}
