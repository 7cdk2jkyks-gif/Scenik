export const SCENIK_MOODS = [
  "Peaceful",
  "Adventurous",
  "Romantic",
  "Curious",
  "Joyful",
  "Reflective",
  "Energetic",
  "Cosy",
] as const;
export const SCENIK_THEMES = [
  "Coastal",
  "Mountain",
  "Forest",
  "Countryside",
  "Historic",
  "Villages",
  "Lakes & rivers",
  "Open landscapes",
] as const;
export const SCENIK_DISCOVER = [
  "Food & drink",
  "Wildlife",
  "Waterfalls",
  "Viewpoints",
  "Dog friendly",
  "Castles & ruins",
  "Arts & culture",
  "Stargazing",
] as const;
export const FOOD_SUBTYPES = [
  "You choose",
  "Coffee & cake",
  "Country pub",
  "Somewhere to eat",
  "Local food",
] as const;
export type ScenikDiscover = (typeof SCENIK_DISCOVER)[number];
export type FoodSubtype = (typeof FOOD_SUBTYPES)[number];
export type ScenikMood = (typeof SCENIK_MOODS)[number];
export type ScenikTheme = (typeof SCENIK_THEMES)[number];

type PreferenceDefinition = Readonly<{
  searchTypes: readonly string[];
  searchNeutral?: boolean;
}>;

/** Place categories can support these moods without claiming a subjective fact
 * about the Place itself. Moods without a defensible category proxy are explicit
 * search-neutral values. */
export const MOOD_PREFERENCES: Record<ScenikMood, PreferenceDefinition> = {
  Adventurous: { searchTypes: ["hiking_area", "scenic_spot", "national_park"] },
  Romantic: { searchTypes: ["garden", "botanical_garden", "park", "marina"] },
  Peaceful: { searchTypes: ["park", "garden", "nature_preserve"] },
  Curious: { searchTypes: ["historical_place", "historical_landmark", "museum", "art_gallery"] },
  Reflective: { searchTypes: ["garden", "park", "historical_place"] },
  Joyful: { searchTypes: [], searchNeutral: true },
  Energetic: { searchTypes: ["hiking_area", "scenic_spot", "national_park"] },
  Cosy: { searchTypes: [], searchNeutral: true },
};
export const THEME_PREFERENCES: Record<ScenikTheme, PreferenceDefinition> = {
  Coastal: { searchTypes: ["beach", "marina"] },
  Mountain: { searchTypes: ["scenic_spot", "national_park", "hiking_area"] },
  Forest: { searchTypes: ["woods", "nature_preserve", "national_park", "state_park"] },
  Countryside: { searchTypes: ["park", "nature_preserve", "state_park"] },
  Historic: {
    searchTypes: ["historical_place", "historical_landmark", "castle", "history_museum", "museum"],
  },
  Villages: { searchTypes: ["locality"] },
  "Lakes & rivers": { searchTypes: ["lake", "river", "park", "nature_preserve", "marina"] },
  "Open landscapes": { searchTypes: ["scenic_spot", "national_park", "nature_preserve"] },
};
export const FOOD_PLACE_TYPES = [
  "farmers_market",
  "winery",
  "farm",
  "cafe",
  "coffee_shop",
  "bakery",
  "pub",
  "restaurant",
] as const;

export const DISCOVER_PREFERENCES: Record<ScenikDiscover, PreferenceDefinition> = {
  "Food & drink": { searchTypes: [...FOOD_PLACE_TYPES] },
  Wildlife: { searchTypes: ["wildlife_refuge", "wildlife_park", "nature_preserve"] },
  Waterfalls: { searchTypes: ["scenic_spot", "nature_preserve"] },
  Viewpoints: { searchTypes: ["scenic_spot", "observation_deck"] },
  "Dog friendly": { searchTypes: ["dog_park"] },
  "Castles & ruins": { searchTypes: ["castle", "historical_place", "historical_landmark"] },
  "Arts & culture": { searchTypes: ["cultural_landmark", "museum", "art_gallery"] },
  Stargazing: { searchTypes: ["scenic_spot", "observation_deck", "national_park"] },
};
export function canonicalDiscover(value: unknown): ScenikDiscover | null {
  return typeof value === "string"
    ? (SCENIK_DISCOVER.find((v) => v.toLowerCase() === value.trim().toLowerCase()) ?? null)
    : null;
}
export function canonicalFoodSubtype(discover: unknown, value: unknown): FoodSubtype | null {
  return canonicalDiscover(discover) === "Food & drink"
    ? (FOOD_SUBTYPES.find((v) => v === value) ?? "You choose")
    : null;
}
export function discoverSearchTypes(discover: unknown, subtype?: unknown): string[] {
  const selected = canonicalDiscover(discover);
  if (!selected) return [];
  const food = canonicalFoodSubtype(selected, subtype);
  if (food === "Coffee & cake") return ["cafe", "coffee_shop", "bakery"];
  if (food === "Country pub") return ["pub"];
  if (food === "Somewhere to eat") return ["restaurant"];
  if (food === "Local food") return ["farmers_market", "winery", "farm"];
  return [...DISCOVER_PREFERENCES[selected].searchTypes];
}
/** Only unambiguous legacy Foodie becomes Discover; unrelated removed moods stay neutral. */
export function canonicalPreferenceModel(input: {
  moods?: readonly string[];
  themes?: readonly string[];
  discover?: unknown;
  foodSubtype?: unknown;
}) {
  const discover =
    canonicalDiscover(input.discover) ??
    (input.themes?.some((v) => v.trim().toLowerCase() === "foodie") ? "Food & drink" : null);
  return {
    moods: canonicalMoods(input.moods ?? []),
    themes: canonicalThemes(input.themes ?? []),
    discover,
    foodSubtype: canonicalFoodSubtype(discover, input.foodSubtype),
  };
}

export const GENERIC_SCENIC_TYPES = [
  "park",
  "nature_preserve",
  "scenic_spot",
  "tourist_attraction",
  "museum",
  "beach",
  "lake",
  "river",
  "woods",
  "marina",
  "historical_place",
  "locality",
  "national_park",
] as const;

export const MIN_PREFERENCE_EVIDENCE_BEFORE_FALLBACK = 2;

export function preferenceFirstSearchAllocation(input: {
  totalSearches: number;
  hasPreferenceTypes: boolean;
  preferenceEvidenceFound?: number;
}): { preferenceSearches: number; remainingSearches: number; useGenericFallback: boolean } {
  const totalSearches = Math.max(0, Math.floor(input.totalSearches));
  if (!input.hasPreferenceTypes)
    return { preferenceSearches: 0, remainingSearches: totalSearches, useGenericFallback: true };
  const preferenceSearches = Math.ceil(totalSearches / 2);
  return {
    preferenceSearches,
    remainingSearches: totalSearches - preferenceSearches,
    useGenericFallback:
      (input.preferenceEvidenceFound ?? 0) < MIN_PREFERENCE_EVIDENCE_BEFORE_FALLBACK,
  };
}

function canonicalValues<T extends string>(
  values: readonly string[],
  definitions: Readonly<Record<T, PreferenceDefinition>>,
): T[] {
  const canonical = new Map(Object.keys(definitions).map((value) => [value.toLowerCase(), value]));
  return values.flatMap((value) => {
    const match = canonical.get(value.trim().toLowerCase());
    return match ? [match as T] : [];
  });
}

export function canonicalMoods(values: readonly string[]): ScenikMood[] {
  return [...new Set(canonicalValues(values, MOOD_PREFERENCES))].slice(0, 2);
}

export function canonicalThemes(values: readonly string[]): ScenikTheme[] {
  return [...new Set(canonicalValues(values, THEME_PREFERENCES))].slice(0, 2);
}

export function preferenceSearchTypes(input: {
  moods: readonly string[];
  themes: readonly string[];
}): { moodTypes: string[]; themeTypes: string[]; preferenceTypes: string[] } {
  const moodTypes = canonicalMoods(input.moods).flatMap(
    (mood) => MOOD_PREFERENCES[mood].searchTypes,
  );
  const themeTypes = canonicalThemes(input.themes).flatMap(
    (theme) => THEME_PREFERENCES[theme].searchTypes,
  );
  return {
    moodTypes: [...new Set(moodTypes)],
    themeTypes: [...new Set(themeTypes)],
    preferenceTypes: [...new Set([...themeTypes, ...moodTypes])],
  };
}

export function classifyPlacePreferenceSupport(
  place: { primaryType: string; types: string[] },
  input: { moodTypes: ReadonlySet<string>; themeTypes: ReadonlySet<string> },
): { supportsMood: boolean; supportsTheme: boolean; tier: 0 | 1 | 2 | 3 } {
  const types = [place.primaryType, ...place.types];
  const supportsMood = types.some((type) => input.moodTypes.has(type));
  const supportsTheme = types.some((type) => input.themeTypes.has(type));
  return {
    supportsMood,
    supportsTheme,
    tier: supportsMood && supportsTheme ? 0 : supportsTheme ? 1 : supportsMood ? 2 : 3,
  };
}

export type PreferenceEvidenceCounts = {
  natural: number;
  historic: number;
  cultural: number;
  coastal: number;
  viewpoint: number;
  wildlife: number;
  food: number;
  otherPoi: number;
};

export function canonicalEvidenceSupportCounts(input: {
  evidence: PreferenceEvidenceCounts;
  moods: readonly string[];
  themes: readonly string[];
}) {
  const { evidence } = input;
  const theme = Math.max(
    0,
    ...canonicalThemes(input.themes).map((selectedTheme) => {
      if (selectedTheme === "Historic") return evidence.historic;
      if (["Coastal", "Lakes & rivers"].includes(selectedTheme))
        return evidence.coastal + evidence.natural * 0.5;
      if (["Forest", "Countryside", "Mountain"].includes(selectedTheme)) return evidence.natural;
      if (selectedTheme === "Open landscapes") return evidence.viewpoint;
      if (selectedTheme === "Villages") return evidence.otherPoi;
      return 0;
    }),
  );
  const mood = Math.max(
    0,
    ...canonicalMoods(input.moods).map((selectedMood) => {
      if (["Peaceful", "Reflective", "Romantic"].includes(selectedMood))
        return evidence.natural + evidence.coastal + evidence.historic * 0.4;
      if (["Adventurous", "Energetic"].includes(selectedMood))
        return evidence.viewpoint + evidence.natural * 0.5 + evidence.wildlife * 0.5;
      if (selectedMood === "Curious") return evidence.historic + evidence.cultural;
      return 0;
    }),
  );
  return { natural: evidence.natural, theme, mood };
}
