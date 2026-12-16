import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  DEFAULT_SCENIK_VOICE,
  SCENIK_VOICE_CATALOGUE,
  parseScenikVoiceKey,
  scenikVoiceQueryKey,
} from "./scenik-voice";

describe("curated Scenik voices", () => {
  test("uses two stable public keys and safe legacy fallback", () => {
    expect(SCENIK_VOICE_CATALOGUE.map(({ key }) => key)).toEqual(["voice_1", "voice_2"]);
    expect(DEFAULT_SCENIK_VOICE).toBe("voice_1");
    expect(parseScenikVoiceKey("voice_2")).toBe("voice_2");
    for (const invalid of [undefined, null, "Rowan", "provider-voice-id", {}, []]) {
      expect(parseScenikVoiceKey(invalid)).toBe("voice_1");
    }
  });

  test("keeps persistence owner-bound and Settings controls semantic", async () => {
    const server = await readFile("src/lib/voice-preferences.functions.ts", "utf8");
    const settings = await readFile("src/routes/_authenticated/settings.tsx", "utf8");
    expect(server).toContain('.eq("id", context.userId)');
    expect(server).toContain('z.enum(["voice_1", "voice_2"])');
    expect(settings).toContain('type="radio"');
    expect(settings).toContain('name="scenik-voice"');
    expect(settings).toContain("scenikVoiceQueryKey(voiceOwnerId)");
    expect(settings).toContain("speechBoundaryRef.current?.cancel()");
  });

  test("isolates cached preferences across an A to B account switch", () => {
    expect(scenikVoiceQueryKey("account-a")).not.toEqual(scenikVoiceQueryKey("account-b"));
    expect(scenikVoiceQueryKey(null)).not.toEqual(scenikVoiceQueryKey("account-a"));
  });
});
