import { DRIVING_PRIORITY_OPTIONS, type OnboardingPreferences } from "./onboarding-domain";

/** Local illustration only: no coordinates, evidence claims, scores or provider requests. */
const landscapes = {
  Coastal: {
    title: "Coastal Horizons",
    place: "A sheltered cove",
    context: "coast",
    discoveries: ["Sea views", "Sheltered coves", "Coastal villages"],
  },
  Forest: {
    title: "Woodland Ways",
    place: "A woodland clearing",
    context: "woodland",
    discoveries: ["Woodland clearings", "Tree-lined roads", "Forest viewpoints"],
  },
  Historic: {
    title: "Stories Along the Road",
    place: "An old village square",
    context: "village",
    discoveries: ["Village squares", "Local heritage", "Old stone lanes"],
  },
  Countryside: {
    title: "Country Lanes",
    place: "A valley outlook",
    context: "countryside",
    discoveries: ["Rolling fields", "Country lanes", "Valley outlooks"],
  },
  "Scenic Viewpoints": {
    title: "Beyond the Horizon",
    place: "A hilltop viewpoint",
    context: "viewpoint",
    discoveries: ["Hilltop views", "Open horizons", "Valley panoramas"],
  },
} as const;
export type IllustrationContext = (typeof landscapes)[keyof typeof landscapes]["context"];

function landscapeFor(theme: string | undefined) {
  if (theme && theme in landscapes) return landscapes[theme as keyof typeof landscapes];
  if (theme === "Villages" || theme === "Castles & Ruins" || theme === "Art & Culture")
    return landscapes.Historic;
  if (theme === "Mountain" || theme === "Open landscapes") return landscapes["Scenic Viewpoints"];
  if (theme === "Wildlife" || theme === "Dog Friendly") return landscapes.Forest;
  if (theme === "Waterfalls" || theme === "Lakes & rivers")
    return {
      title: "By the Water",
      place: "A waterside outlook",
      context: "coast" as const,
      discoveries: ["Waterside views", "Quiet banks", "Riverside lanes"],
    };
  return landscapes.Countryside;
}

export function selectedProfileLabels(p: OnboardingPreferences): string[] {
  return [
    ...p.preferredMoods,
    ...p.preferredThemes,
    ...(p.preferredDiscover ? [p.preferredDiscover] : []),
    ...(p.preferredDiscover === "Food & drink" && p.foodSubtype && p.foodSubtype !== "You choose"
      ? [p.foodSubtype]
      : []),
    ...p.drivingPriorities.map((key) => DRIVING_PRIORITY_OPTIONS.find((x) => x.key === key)!.label),
    `Up to ${p.preferredExtraTime} min`,
  ];
}

export function illustrativeJourney(p: OnboardingPreferences) {
  const landscape = landscapeFor(p.preferredThemes[0]);
  const mood = p.preferredMoods[0];
  const priorities = p.drivingPriorities.map((key) =>
    DRIVING_PRIORITY_OPTIONS.find((x) => x.key === key)!.label.toLowerCase(),
  );
  const character = p.preferredMoods.length ? p.preferredMoods.join(" · ") : "Your own pace";
  return {
    illustrative: true as const,
    title: `${mood ? `${mood} · ` : ""}${landscape.title}`,
    summary: `${p.preferredThemes.length ? p.preferredThemes.join(" and ") : "Open countryside"} roads, ${priorities.length ? priorities.join(" and ") : "discoveries along the way"}, and a little more time to explore.`,
    character,
    context: landscape.context,
    detourPlace: landscape.place,
    discoveries: [...landscape.discoveries],
    extraMinutes: p.preferredExtraTime,
    labels: selectedProfileLabels(p),
  };
}
export type IllustrativeJourney = ReturnType<typeof illustrativeJourney>;
