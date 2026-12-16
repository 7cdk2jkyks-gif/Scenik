import { z } from "zod";

export const JOURNEY_SKETCH_STAGES = [
  "fastest_route",
  "looking_beyond",
  "finding_discoveries",
  "shaping_journey",
  "complete",
] as const;
export type JourneySketchStage = (typeof JOURNEY_SKETCH_STAGES)[number];

export const JOURNEY_SKETCH_STAGE_COPY: Record<JourneySketchStage, string> = {
  fastest_route: "Fastest route",
  looking_beyond: "Scenik looks beyond it…",
  finding_discoveries: "Finding places worth passing…",
  shaping_journey: "Your Scenik route",
  complete: "Your journey is ready.",
};

export function journeySketchDescription(theme: string, mood: string, extraMinutes: number) {
  return `Comparison between the fastest route and a Scenik route shaped around ${theme}, ${mood} driving and ${extraMinutes} extra minutes.`;
}

export function nextJourneySketchStage(stage: JourneySketchStage): JourneySketchStage {
  const index = JOURNEY_SKETCH_STAGES.indexOf(stage);
  return JOURNEY_SKETCH_STAGES[Math.min(index + 1, JOURNEY_SKETCH_STAGES.length - 1)];
}

export const demoJourneySchema = z
  .object({
    illustrative: z.literal(true),
    title: z.string().min(1).max(80),
    fastestMinutes: z.number().int().positive().max(1_440),
    scenikMinutes: z.number().int().positive().max(1_440),
    extraMinutes: z.number().int().nonnegative().max(240),
    scenicScore: z.number().int().min(0).max(100),
    discoveries: z.array(z.string().min(1).max(80)).max(6),
    theme: z.string().min(1).max(40),
    mood: z.string().min(1).max(40),
    narrationPreviewId: z.string().min(1).max(80).nullable(),
    waypointLabels: z.array(z.string().min(1).max(80)).max(4),
  })
  .strict()
  .refine((value) => value.scenikMinutes - value.fastestMinutes === value.extraMinutes, {
    message: "Demo duration must reconcile",
  });

export type DemoJourney = z.infer<typeof demoJourneySchema>;

export const ILLUSTRATIVE_DEMO_JOURNEY: DemoJourney = {
  illustrative: true,
  title: "Woodland Escape",
  fastestMinutes: 62,
  scenikMinutes: 87,
  extraMinutes: 25,
  scenicScore: 84,
  discoveries: ["Ancient woodland", "Historic village", "Hilltop viewpoint", "Quiet country roads"],
  theme: "Forest",
  mood: "Peaceful",
  narrationPreviewId: "bundled-woodland-preview-v1",
  waypointLabels: ["Country park", "Historic village"],
};
