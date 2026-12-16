import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  premiumSpeechRuntimeStatsForTests,
  resetPremiumSpeechRuntimeForTests,
  synthesizePremiumSpeech,
  validatePremiumSpeechRequest,
} from "./elevenlabs.server";

const original = {
  key: process.env.ELEVENLABS_API_KEY,
  voice1: process.env.ELEVENLABS_VOICE_1_ID,
  voice2: process.env.ELEVENLABS_VOICE_2_ID,
};

function audioResponse(status = 200, contentType = "audio/mpeg") {
  return new Response(new Uint8Array(128).fill(1), {
    status,
    headers: { "content-type": contentType },
  });
}

beforeEach(() => {
  process.env.ELEVENLABS_API_KEY = "test-key-never-sent";
  process.env.ELEVENLABS_VOICE_1_ID = "test-voice-one";
  process.env.ELEVENLABS_VOICE_2_ID = "test-voice-two";
  resetPremiumSpeechRuntimeForTests();
});

afterEach(() => {
  process.env.ELEVENLABS_API_KEY = original.key;
  process.env.ELEVENLABS_VOICE_1_ID = original.voice1;
  process.env.ELEVENLABS_VOICE_2_ID = original.voice2;
  resetPremiumSpeechRuntimeForTests();
});

describe("ElevenLabs server boundary", () => {
  test("sends only bounded speech configuration and caches identical audio", async () => {
    const requests: RequestInit[] = [];
    const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(init ?? {});
      return audioResponse();
    };
    const first = await synthesizePremiumSpeech(
      { text: " In 300 metres, turn left. ", kind: "turn" },
      { fetchImpl },
    );
    const second = await synthesizePremiumSpeech(
      { text: "In 300 metres, turn left.", kind: "turn" },
      { fetchImpl },
    );
    expect(first.cache).toBe("miss");
    expect(second.cache).toBe("hit");
    expect(requests).toHaveLength(1);
    expect(String(requests[0]?.body)).not.toContain("user");
  });

  test("maps exactly two public voice keys and separates their cache entries", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string | URL | Request) => {
      urls.push(String(url));
      return audioResponse();
    };
    await synthesizePremiumSpeech(
      { text: "Continue straight.", kind: "turn", voiceKey: "voice_1" },
      { fetchImpl },
    );
    await synthesizePremiumSpeech(
      { text: "Continue straight.", kind: "turn", voiceKey: "voice_2" },
      { fetchImpl },
    );
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("test-voice-one");
    expect(urls[1]).toContain("test-voice-two");
  });

  test("defaults legacy internal calls and rejects arbitrary provider voice input", () => {
    expect(validatePremiumSpeechRequest({ text: "Continue.", kind: "turn" }).voiceKey).toBe(
      "voice_1",
    );
    expect(() =>
      validatePremiumSpeechRequest({ text: "Continue.", kind: "turn", voiceKey: "injected-id" }),
    ).toThrow("TTS_VOICE_INVALID");
  });

  test("deduplicates concurrent identical requests", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchImpl = async () => {
      calls += 1;
      await gate;
      return audioResponse();
    };
    const operations = Array.from({ length: 10 }, () =>
      synthesizePremiumSpeech({ text: "Continue straight.", kind: "turn" }, { fetchImpl }),
    );
    release();
    await Promise.all(operations);
    expect(calls).toBe(1);
  });

  test("rejects work beyond the bounded provider concurrency", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchImpl = async () => {
      await gate;
      return audioResponse();
    };
    const active = Array.from({ length: 4 }, (_, index) =>
      synthesizePremiumSpeech(
        { text: `Distinct active instruction ${index}.`, kind: "turn" },
        { fetchImpl },
      ),
    );
    await expect(
      synthesizePremiumSpeech(
        { text: "One request beyond the limit.", kind: "turn" },
        { fetchImpl },
      ),
    ).rejects.toThrow("TTS_BUSY");
    release();
    await Promise.all(active);
  });

  test("bounds cache entries", async () => {
    for (let index = 0; index < 70; index += 1) {
      await synthesizePremiumSpeech(
        { text: `Turn instruction number ${index}.`, kind: "turn" },
        { fetchImpl: async () => audioResponse() },
      );
    }
    expect(premiumSpeechRuntimeStatsForTests().cacheEntries).toBeLessThanOrEqual(64);
  });

  test("rejects overlong input before provider work", () => {
    expect(() => validatePremiumSpeechRequest({ text: "x".repeat(241), kind: "turn" })).toThrow(
      "TTS_INPUT_INVALID",
    );
  });

  test("maps provider rate limit, server failure and malformed audio", async () => {
    await expect(
      synthesizePremiumSpeech(
        { text: "Turn left.", kind: "turn" },
        { fetchImpl: async () => audioResponse(429) },
      ),
    ).rejects.toThrow("TTS_RATE_LIMITED");
    resetPremiumSpeechRuntimeForTests();
    await expect(
      synthesizePremiumSpeech(
        { text: "Turn right.", kind: "turn" },
        { fetchImpl: async () => audioResponse(500) },
      ),
    ).rejects.toThrow("TTS_FAILED");
    resetPremiumSpeechRuntimeForTests();
    await expect(
      synthesizePremiumSpeech(
        { text: "Continue.", kind: "turn" },
        { fetchImpl: async () => audioResponse(200, "application/json") },
      ),
    ).rejects.toThrow("TTS_INVALID_AUDIO");
  });

  test("times out provider work", async () => {
    await expect(
      synthesizePremiumSpeech(
        { text: "At the junction, turn left.", kind: "turn" },
        {
          fetchImpl: (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("aborted", "AbortError")),
              );
            }),
        },
      ),
    ).rejects.toThrow("TTS_TIMEOUT");
  }, 2_000);
});
