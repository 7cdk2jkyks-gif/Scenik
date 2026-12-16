export type Plan = "monthly" | "annual";
export type DisplayPrice = { priceString: string; price: number; currencyCode: string };

export function annualSavingPercent(
  monthly?: DisplayPrice | null,
  annual?: DisplayPrice | null,
): number | null {
  if (
    !monthly ||
    !annual ||
    monthly.currencyCode !== annual.currencyCode ||
    !Number.isFinite(monthly.price) ||
    !Number.isFinite(annual.price) ||
    monthly.price <= 0 ||
    annual.price <= 0
  )
    return null;
  const saving = Math.floor((1 - annual.price / (monthly.price * 12)) * 100);
  return saving > 0 ? saving : null;
}
