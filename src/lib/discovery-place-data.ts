/** Explicit mask: rating already selects Nearby Search Enterprise. */
export const SCENIC_NEARBY_FIELDS =
  "places.id,places.location,places.primaryType,places.types,places.displayName,places.primaryTypeDisplayName,places.rating,places.userRatingCount,places.formattedAddress,places.websiteUri,places.regularOpeningHours,places.attributions";
export type GooglePlaceAttribution = { provider: string; providerUri?: string };
export type DiscoveryPlaceData = {
  googlePlaceDetails?: {
    formattedAddress?: string;
    websiteUri?: string;
    regularOpeningHours?: { weekdayDescriptions: string[] };
  };
  googleAttributions?: GooglePlaceAttribution[];
};
export function safePlaceLink(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
export function mapDiscoveryPlaceData(value: Record<string, unknown>): DiscoveryPlaceData {
  const formattedAddress = text(value.formattedAddress);
  const websiteUri = safePlaceLink(value.websiteUri);
  const hours = value.regularOpeningHours as { weekdayDescriptions?: unknown } | null;
  const weekdayDescriptions = Array.isArray(hours?.weekdayDescriptions)
    ? hours.weekdayDescriptions.filter((v): v is string => typeof v === "string" && !!v.trim())
    : [];
  const googleAttributions = Array.isArray(value.attributions)
    ? value.attributions.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const provider = text(entry.provider);
        return provider ? [{ provider, providerUri: safePlaceLink(entry.providerUri) }] : [];
      })
    : [];
  return {
    googlePlaceDetails:
      formattedAddress || websiteUri || weekdayDescriptions.length
        ? {
            formattedAddress,
            websiteUri,
            regularOpeningHours: weekdayDescriptions.length ? { weekdayDescriptions } : undefined,
          }
        : undefined,
    googleAttributions: googleAttributions.length ? googleAttributions : undefined,
  };
}
/** New detail content is live-response only, not a durable replay/offline cache.
 * Keep source credits with existing content; never change route/entitlement IDs. */
export function withoutDiscoveryDetails<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutDiscoveryDetails) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "googlePlaceDetails")
        .map(([key, item]) => [key, withoutDiscoveryDetails(item)]),
    ) as T;
  return value;
}
