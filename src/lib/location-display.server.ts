import { canonicalVerifiedUserId } from "./verified-user-id.server";
import { providerSpendIsDisabled, PROVIDER_SPEND_DISABLED } from "./provider-cost-boundary.server";

/** Explicit product exception: authenticated location naming, never route/Places generation. */
export async function executeLocationDisplayLookup<T>(input: {
  verifiedUserId: string;
  rateLimit(verifiedUserId: string): Promise<void>;
  invokeGeocoder(): Promise<T>;
  spendDisabled?: boolean;
}): Promise<T> {
  const owner = canonicalVerifiedUserId(input.verifiedUserId);
  if (!owner) throw new Error("UNAUTHORIZED");
  if (input.spendDisabled ?? providerSpendIsDisabled()) throw new Error(PROVIDER_SPEND_DISABLED);
  await input.rateLimit(owner);
  return input.invokeGeocoder();
}
