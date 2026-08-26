const PADDLE_PRODUCT_ID = /^pro_[A-Za-z0-9]+$/;

export function isImmutablePaddleProductId(value: unknown): value is string {
  return typeof value === "string" && PADDLE_PRODUCT_ID.test(value);
}

export function configuredPaddleProductIds(value: string | undefined): ReadonlySet<string> {
  if (typeof value !== "string" || !value.trim()) return new Set();
  const entries = value.split(",").map((entry) => entry.trim());
  if (!entries.length || entries.some((entry) => !isImmutablePaddleProductId(entry)))
    return new Set();
  return new Set(entries);
}

export function immutablePaddleProductId(product: unknown): string | null {
  if (!product || typeof product !== "object") return null;
  const id = (product as { id?: unknown }).id;
  return isImmutablePaddleProductId(id) ? id : null;
}
