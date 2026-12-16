import { SCENIK_MOODS, SCENIK_THEMES } from "./journey-preferences";
export const MEMORIES_VERSION = 1 as const;
export const MEMORIES_SLIDES = [
  [
    "Your journey, your memories",
    "Optional personal keepsakes, included with every paid Scenik tier.",
  ],
  [
    "Your choice, your safety",
    "Only use Memories when safely and legally parked. Never while driving or stopped in traffic. Scenik cannot verify safe parking.",
  ],
  [
    "Your photographs",
    "Choose a photo you have the right to use. Respect people, children, private property and photography restrictions.",
  ],
  [
    "Private by default",
    "Photos stay in this app on this device. Nothing is automatically uploaded or published. Manage and delete copies in Settings.",
  ],
  [
    "A postcard worth keeping",
    "Review your photo and details, then save or share. You can switch Memories off in Settings without deleting saved copies.",
  ],
] as const;
export function memoriesOwnerMatches(expected: string, actual: string | undefined) {
  return /^[0-9a-f-]{36}$/i.test(expected) && expected === actual;
}
export function memoryDetails(input: {
  score?: number | null;
  mood?: string;
  theme?: string;
  source: "saved" | "completed" | "manual";
}) {
  // Only user-selected vocabulary, never provider place names or free-text route labels.
  const moods = SCENIK_MOODS.map((value) => value.toLowerCase());
  const mood = input.mood
    ?.split(/[,·]/)
    .map((v) => v.trim().toLowerCase())
    .filter((v) => moods.includes(v))
    .join(" · ");
  const theme = input.theme
    ?.split(/[,·]/)
    .map((v) => v.trim().toLowerCase())
    .filter((v) => SCENIK_THEMES.some((t) => t.toLowerCase() === v))
    .join(" · ");
  return {
    ...(theme ? { theme } : {}),
    source: input.source,
    score:
      typeof input.score === "number" &&
      Number.isFinite(input.score) &&
      input.score >= 0 &&
      input.score <= 100
        ? Math.round(input.score)
        : null,
    ...(mood ? { mood } : {}),
  };
}
