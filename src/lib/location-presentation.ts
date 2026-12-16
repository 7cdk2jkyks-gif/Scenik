/** Prefer the most precise returned address; this label never replaces GPS coordinates. */
export function reverseLocationLabel(results: readonly unknown[]): string | undefined {
  let best: { label: string; rank: number } | undefined;
  for (const result of results) {
    if (!result || typeof result !== "object") continue;
    const components = (result as { address_components?: unknown }).address_components;
    if (!Array.isArray(components)) continue;
    const part = (type: string) =>
      components
        .find(
          (c) =>
            c &&
            Array.isArray(c.types) &&
            c.types.includes(type) &&
            typeof c.long_name === "string",
        )
        ?.long_name?.trim() as string | undefined;
    const town = part("postal_town") || part("locality") || part("sublocality_level_1");
    const region = part("administrative_area_level_2") || part("administrative_area_level_1");
    const street = part("route");
    const number = part("street_number");
    const formatted = (result as { formatted_address?: unknown }).formatted_address;
    const fullAddress = typeof formatted === "string" ? formatted.trim() : "";
    const rank = street && number ? 3 : street ? 2 : town ? 1 : 0;
    const label = street
      ? number && fullAddress
        ? fullAddress
        : [
            ...new Set(
              [[number, street].filter(Boolean).join(" "), town || region].filter(Boolean),
            ),
          ].join(", ")
      : town
        ? [...new Set([town, region].filter(Boolean))].join(", ")
        : "";
    if (label && (!best || rank > best.rank)) best = { label, rank };
  }
  return best?.label;
}
