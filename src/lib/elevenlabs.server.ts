import { createHash } from "node:crypto";
import { isScenikVoiceKey, type ScenikVoiceKey } from "./scenik-voice";

export type PremiumSpeechKind = "turn" | "narration" | "preview";

export type PremiumSpeechRequest = {
  text: string;
  kind: PremiumSpeechKind;
  voiceKey?: unknown;
};

export type PremiumSpeechAudio = {
  bytes: Uint8Array;
  mimeType: "audio/mpeg";
  cache: "hit" | "miss";
  timing: { firstAudioMs: number; playbackReadyMs: number };
};

const MAX_TEXT: Record<PremiumSpeechKind, number> = {
  turn: 240,
  narration: 420,
  preview: 180,
};
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT = 4;

type CacheEntry = { bytes: Uint8Array; mimeType: "audio/mpeg"; expiresAt: number };
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<PremiumSpeechAudio>>();
let cacheBytes = 0;
let activeRequests = 0;

function normalizedText(value: string) {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function validatePremiumSpeechRequest(input: PremiumSpeechRequest) {
  const voiceKey = input.voiceKey ?? "voice_1";
  if (!isScenikVoiceKey(voiceKey)) throw new Error("TTS_VOICE_INVALID");
  const text = normalizedText(input.text);
  if (!text || text.length > MAX_TEXT[input.kind]) throw new Error("TTS_INPUT_INVALID");
  return { ...input, text, voiceKey };
}

export function readElevenLabsConfiguration(kind: PremiumSpeechKind, voiceKey: ScenikVoiceKey) {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const voiceId = (
    voiceKey === "voice_1" ? process.env.ELEVENLABS_VOICE_1_ID : process.env.ELEVENLABS_VOICE_2_ID
  )?.trim();
  const model =
    (kind === "turn"
      ? process.env.ELEVENLABS_TURN_MODEL?.trim()
      : process.env.ELEVENLABS_NARRATION_MODEL?.trim()) ||
    (kind === "turn" ? "eleven_flash_v2_5" : "eleven_multilingual_v2");
  if (!apiKey || !voiceId) throw new Error("TTS_NOT_CONFIGURED");
  return { apiKey, voiceKey, voiceId, model, configVersion: "premium-voice-v2" };
}

function cacheKey(text: string, config: ReturnType<typeof readElevenLabsConfiguration>) {
  return createHash("sha256")
    .update(`${config.configVersion}\u0000${config.voiceId}\u0000${config.model}\u0000${text}`)
    .digest("hex");
}

function prune(now: number) {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
      cacheBytes -= entry.bytes.byteLength;
    }
  }
  while (cache.size >= MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
    const oldest = cache.entries().next().value as [string, CacheEntry] | undefined;
    if (!oldest) break;
    cache.delete(oldest[0]);
    cacheBytes -= oldest[1].bytes.byteLength;
  }
}

export async function synthesizePremiumSpeech(
  input: PremiumSpeechRequest,
  options: {
    fetchImpl?: (request: string | URL | Request, init?: RequestInit) => Promise<Response>;
    now?: () => number;
  } = {},
): Promise<PremiumSpeechAudio> {
  const request = validatePremiumSpeechRequest(input);
  const config = readElevenLabsConfiguration(request.kind, request.voiceKey);
  const now = options.now?.() ?? Date.now();
  prune(now);
  const key = cacheKey(request.text, config);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    cache.delete(key);
    cache.set(key, cached);
    return {
      bytes: cached.bytes,
      mimeType: cached.mimeType,
      cache: "hit",
      timing: { firstAudioMs: 0, playbackReadyMs: 0 },
    };
  }
  const existing = pending.get(key);
  if (existing) return existing;
  if (activeRequests >= MAX_CONCURRENT) throw new Error("TTS_BUSY");

  const operation = (async () => {
    activeRequests += 1;
    const controller = new AbortController();
    const startedAt = Date.now();
    const timeoutMs = request.kind === "turn" ? 1_200 : 2_500;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await (options.fetchImpl ?? fetch)(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.voiceId)}/stream`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            Accept: "audio/mpeg",
            "Content-Type": "application/json",
            "xi-api-key": config.apiKey,
          },
          body: JSON.stringify({
            text: request.text,
            model_id: config.model,
            output_format: "mp3_44100_128",
            voice_settings: { stability: 0.62, similarity_boost: 0.78, style: 0.18 },
          }),
        },
      );
      const firstAudioMs = Date.now() - startedAt;
      if (!response.ok)
        throw new Error(response.status === 429 ? "TTS_RATE_LIMITED" : "TTS_FAILED");
      if (!(response.headers.get("content-type") ?? "").toLowerCase().includes("audio/"))
        throw new Error("TTS_INVALID_AUDIO");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength < 64 || bytes.byteLength > 2 * 1024 * 1024)
        throw new Error("TTS_INVALID_AUDIO");
      prune(now);
      if (bytes.byteLength <= MAX_CACHE_BYTES) {
        cache.set(key, { bytes, mimeType: "audio/mpeg", expiresAt: now + CACHE_TTL_MS });
        cacheBytes += bytes.byteLength;
        prune(now);
      }
      return {
        bytes,
        mimeType: "audio/mpeg",
        cache: "miss",
        timing: { firstAudioMs, playbackReadyMs: Date.now() - startedAt },
      } as const;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw new Error("TTS_TIMEOUT");
      if (error instanceof Error && error.message.startsWith("TTS_")) throw error;
      throw new Error("TTS_FAILED");
    } finally {
      clearTimeout(timer);
      activeRequests -= 1;
    }
  })();
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}

export function resetPremiumSpeechRuntimeForTests() {
  cache.clear();
  pending.clear();
  cacheBytes = 0;
  activeRequests = 0;
}

export function premiumSpeechRuntimeStatsForTests() {
  return { cacheEntries: cache.size, cacheBytes, activeRequests, pendingRequests: pending.size };
}
