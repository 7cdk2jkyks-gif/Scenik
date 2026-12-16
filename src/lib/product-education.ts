export const TOUR_VERSION = 1;
export const HOME_TOUR = [
  {
    target: "home-plan",
    label: "Plan my drive",
    title: "Know where you’re going?",
    copy: "Scenik finds the better road there.",
  },
  {
    target: "home-surprise",
    label: "Surprise me",
    title: "Don’t know where to go?",
    copy: "Choose your time and feeling. Scenik chooses the experience.",
  },
  {
    target: "home-community",
    label: "Community",
    title: "See where others have been.",
    copy: "Browse journeys and try one yourself.",
  },
] as const;
export const HINTS = {
  "mood-v1": { label: "Mood", copy: "Shapes how the journey feels." },
  "theme-v1": { label: "Theme", copy: "Shapes what Scenik looks for." },
  "extra-time-v1": { label: "Extra time", copy: "Give Scenik room to find the better road." },
  "drive-time-v1": { label: "Drive time", copy: "How long you want to drive before you arrive." },
} as const;
export type HintId = keyof typeof HINTS;
export type EducationState = {
  tour_version: number;
  tour_outcome: "completed" | "skipped" | null;
  tour_outcome_at: string | null;
  completed_hints: string[];
};
export const emptyEducation = (): EducationState => ({
  tour_version: 0,
  tour_outcome: null,
  tour_outcome_at: null,
  completed_hints: [],
});
export type EducationAction =
  | { kind: "tour"; version: number; outcome: "completed" | "skipped" }
  | { kind: "hint"; hint: HintId };
export function mergeEducation(
  state: EducationState,
  action: EducationAction,
  now = new Date().toISOString(),
): EducationState {
  if (action.kind === "hint")
    return { ...state, completed_hints: [...new Set([...state.completed_hints, action.hint])] };
  if (action.version !== TOUR_VERSION) return state;
  if (state.tour_version >= TOUR_VERSION && state.tour_outcome) return state;
  // The existing bounded history array retains older version outcomes on deliberate upgrades.
  const archive =
    state.tour_outcome && state.tour_outcome_at
      ? [`tour:v${state.tour_version}:${state.tour_outcome}:${state.tour_outcome_at}`]
      : [];
  return {
    ...state,
    tour_version: TOUR_VERSION,
    tour_outcome: action.outcome,
    tour_outcome_at: now,
    completed_hints: [...new Set([...state.completed_hints, ...archive])],
  };
}
export function tourEligible(input: {
  ownerId: string | null;
  loadedOwnerId: string | null;
  onboardingComplete: boolean;
  pathname: string;
  state: EducationState | null;
}) {
  return Boolean(
    input.ownerId &&
    input.ownerId === input.loadedOwnerId &&
    input.pathname === "/" &&
    input.onboardingComplete &&
    input.state &&
    !(input.state.tour_version >= TOUR_VERSION && input.state.tour_outcome),
  );
}
export function hintEligible(state: EducationState | null, hint: HintId) {
  return Boolean(state && !state.completed_hints.includes(hint));
}
export type EducationSnapshot = {
  ownerId: string;
  onboardingComplete: boolean;
  state: EducationState;
};
// No account inputs or location data. A future guest adapter can implement this same boundary locally.
export interface EducationRepository {
  load(ownerId: string): Promise<EducationSnapshot>;
  save(ownerId: string, action: EducationAction): Promise<EducationState>;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    appTourReplay?: boolean;
  }
}
