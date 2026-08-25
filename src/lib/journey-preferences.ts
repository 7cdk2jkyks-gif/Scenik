export const SCENIK_MOODS = [
  "Adventurous",
  "Romantic",
  "Peaceful",
  "Curious",
  "Reflective",
  "Joyful",
  "Relaxed",
  "Energetic",
  "Nostalgic",
  "Inspired",
  "Playful",
  "Cosy",
  "Awestruck",
  "Spontaneous",
  "Focused",
] as const;

export const SCENIK_THEMES = [
  "Coastal",
  "Mountain",
  "Forest",
  "Countryside",
  "Historic",
  "Foodie",
  "Wildlife",
  "Waterfalls",
  "Villages",
  "Scenic Viewpoints",
  "Dog Friendly",
  "Lakes & Rivers",
  "Castles & Ruins",
  "Art & Culture",
  "Stargazing",
] as const;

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
  Curious: {
    searchTypes: ["historical_place", "historical_landmark", "museum", "art_gallery"],
  },
  Reflective: { searchTypes: ["garden", "park", "historical_place"] },
  Joyful: { searchTypes: [], searchNeutral: true },
  Relaxed: { searchTypes: ["park", "garden", "nature_preserve"] },
  Energetic: { searchTypes: ["hiking_area", "scenic_spot", "national_park"] },
  Nostalgic: {
    searchTypes: ["historical_place", "historical_landmark", "history_museum"],
  },
  Inspired: { searchTypes: ["cultural_landmark", "museum", "art_gallery"] },
  Playful: { searchTypes: [], searchNeutral: true },
  Cosy: { searchTypes: [], searchNeutral: true },
  Awestruck: { searchTypes: ["scenic_spot", "observation_deck", "national_park"] },
  Spontaneous: { searchTypes: [], searchNeutral: true },
  Focused: { searchTypes: [], searchNeutral: true },
};

export const THEME_PREFERENCES: Record<ScenikTheme, PreferenceDefinition> = {
  Coastal: { searchTypes: ["beach", "marina"] },
  Mountain: { searchTypes: ["scenic_spot", "national_park", "hiking_area"] },
  Forest: { searchTypes: ["woods", "nature_preserve", "national_park", "state_park"] },
  Countryside: { searchTypes: ["park", "nature_preserve", "state_park"] },
  Historic: {
    searchTypes: ["historical_place", "historical_landmark", "castle", "history_museum", "museum"],
  },
  Foodie: { searchTypes: ["farmers_market", "winery"] },
  Wildlife: { searchTypes: ["wildlife_refuge", "wildlife_park", "nature_preserve"] },
  Waterfalls: { searchTypes: ["scenic_spot", "nature_preserve"] },
  Villages: { searchTypes: ["locality"] },
  "Scenic Viewpoints": { searchTypes: ["scenic_spot", "observation_deck"] },
  "Dog Friendly": { searchTypes: ["dog_park", "park"] },
  "Lakes & Rivers": { searchTypes: ["lake", "river", "park", "nature_preserve", "marina"] },
  "Castles & Ruins": {
    searchTypes: ["castle", "historical_place", "historical_landmark"],
  },
  "Art & Culture": { searchTypes: ["cultural_landmark", "museum", "art_gallery"] },
  Stargazing: { searchTypes: ["scenic_spot", "observation_deck", "national_park"] },
};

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
  return canonicalValues(values, MOOD_PREFERENCES);
}

export function canonicalThemes(values: readonly string[]): ScenikTheme[] {
  return canonicalValues(values, THEME_PREFERENCES);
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
  const theme = canonicalThemes(input.themes).reduce((sum, selectedTheme) => {
    if (["Historic", "Castles & Ruins"].includes(selectedTheme)) return sum + evidence.historic;
    if (selectedTheme === "Art & Culture") return sum + evidence.cultural + evidence.historic * 0.5;
    if (["Coastal", "Lakes & Rivers", "Waterfalls"].includes(selectedTheme))
      return sum + evidence.coastal + evidence.natural * 0.5;
    if (["Forest", "Countryside", "Mountain", "Dog Friendly"].includes(selectedTheme))
      return sum + evidence.natural;
    if (["Scenic Viewpoints", "Stargazing"].includes(selectedTheme))
      return sum + evidence.viewpoint;
    if (selectedTheme === "Wildlife") return sum + evidence.wildlife + evidence.natural * 0.25;
    if (selectedTheme === "Foodie") return sum + evidence.food;
    if (selectedTheme === "Villages") return sum + evidence.otherPoi;
    return sum;
  }, 0);
  const mood = canonicalMoods(input.moods).reduce((sum, selectedMood) => {
    if (["Peaceful", "Relaxed", "Reflective", "Romantic"].includes(selectedMood))
      return sum + evidence.natural + evidence.coastal + evidence.historic * 0.4;
    if (["Adventurous", "Awestruck", "Energetic"].includes(selectedMood))
      return sum + evidence.viewpoint + evidence.natural * 0.5 + evidence.wildlife * 0.5;
    if (["Curious", "Inspired", "Nostalgic"].includes(selectedMood))
      return sum + evidence.historic + evidence.cultural;
    return sum;
  }, 0);
  return { natural: evidence.natural, theme, mood };
}
