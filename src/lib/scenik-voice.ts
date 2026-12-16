export const SCENIK_VOICE_KEYS = ["voice_1", "voice_2"] as const;
export type ScenikVoiceKey = (typeof SCENIK_VOICE_KEYS)[number];

export const DEFAULT_SCENIK_VOICE: ScenikVoiceKey = "voice_1";

export function scenikVoiceQueryKey(ownerId: string | null) {
  return ["scenik-voice", ownerId] as const;
}

export const SCENIK_VOICE_CATALOGUE: ReadonlyArray<{
  key: ScenikVoiceKey;
  label: string;
  description: string;
}> = [
  { key: "voice_1", label: "Voice 1", description: "Default narration voice" },
  { key: "voice_2", label: "Voice 2", description: "Alternative narration voice" },
];

export function parseScenikVoiceKey(value: unknown): ScenikVoiceKey {
  return value === "voice_2" ? "voice_2" : DEFAULT_SCENIK_VOICE;
}

export function isScenikVoiceKey(value: unknown): value is ScenikVoiceKey {
  return value === "voice_1" || value === "voice_2";
}
