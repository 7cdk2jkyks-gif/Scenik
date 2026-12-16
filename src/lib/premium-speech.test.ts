import { describe, expect, test } from "bun:test";
import type { LocalSpeechBoundary } from "./local-speech";
import { createPremiumSpeechBoundary } from "./premium-speech";

function localBoundary(calls: string[]): LocalSpeechBoundary {
  return {
    speak: ({ text }) => (calls.push(text), true),
    prime() {},
    cancel() {},
    isSpeaking: () => false,
    selectedVoice: () => null,
    dispose() {},
  };
}

describe("premium speech fallback", () => {
  test("keeps client preparation separate when the curated voice changes", async () => {
    let voiceKey: "voice_1" | "voice_2" = "voice_1";
    const requested: string[] = [];
    const boundary = createPremiumSpeechBoundary({
      local: null,
      getVoiceKey: () => voiceKey,
      requestAudio: async (request) => {
        requested.push(request.voiceKey);
        return { audioBase64: "AA==", mimeType: "audio/mpeg" };
      },
      decode: ({ audioBase64 }) => `test:${audioBase64}:${voiceKey}`,
    });
    const request = { text: "Continue.", kind: "navigation" as const, profile: "calm" as const };
    boundary.prepare(request);
    await Promise.resolve();
    voiceKey = "voice_2";
    boundary.prepare(request);
    await Promise.resolve();
    expect(requested).toEqual(["voice_1", "voice_2"]);
  });

  test("navigation uses local speech immediately on a cache miss", () => {
    const local: string[] = [];
    const boundary = createPremiumSpeechBoundary({
      local: localBoundary(local),
      requestAudio: () => new Promise(() => {}),
      decode: () => "test:audio",
    });
    expect(boundary.speak({ text: "Turn left.", kind: "navigation", profile: "calm" })).toBe(true);
    expect(local).toEqual(["Turn left."]);
  });

  test("prepared audio plays and a playback failure falls back locally", async () => {
    const local: string[] = [];
    const boundary = createPremiumSpeechBoundary({
      local: localBoundary(local),
      requestAudio: async () => ({ audioBase64: "AA==", mimeType: "audio/mpeg" }),
      decode: () => "test:audio",
      createAudio: () => ({
        play: async () => {
          throw new Error("playback failed");
        },
        pause() {},
        currentTime: 0,
        volume: 1,
        onended: null,
        onerror: null,
      }),
    });
    const request = { text: "Turn right.", kind: "navigation" as const, profile: "warm" as const };
    boundary.prepare(request);
    await Promise.resolve();
    await Promise.resolve();
    boundary.speak(request);
    await Promise.resolve();
    expect(local).toEqual(["Turn right."]);
  });

  test("turn guidance interrupts scenic narration", async () => {
    let paused = 0;
    const boundary = createPremiumSpeechBoundary({
      local: null,
      requestAudio: async () => ({ audioBase64: "AA==", mimeType: "audio/mpeg" }),
      decode: () => "test:audio",
      createAudio: () => ({
        play: async () => {},
        pause: () => (paused += 1),
        currentTime: 0,
        volume: 1,
        onended: null,
        onerror: null,
      }),
    });
    const narration = {
      text: "A woodland is ahead.",
      kind: "narration" as const,
      profile: "calm" as const,
    };
    const turn = { text: "Turn left.", kind: "navigation" as const, profile: "calm" as const };
    boundary.prepare(narration);
    boundary.prepare(turn);
    await Promise.resolve();
    await Promise.resolve();
    boundary.speak(narration);
    boundary.speak(turn);
    expect(paused).toBe(1);
  });
});
