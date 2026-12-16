import type { LocalSpeechBoundary } from "./local-speech";
import type { ScenikVoiceKey } from "./scenik-voice";

type PremiumAudio = { audioBase64: string; mimeType: string };
type SpeechInput = Parameters<LocalSpeechBoundary["speak"]>[0];

export type PremiumSpeechBoundary = LocalSpeechBoundary & {
  prepare(input: SpeechInput): void;
};

type AudioLike = {
  play(): Promise<void>;
  pause(): void;
  currentTime: number;
  volume: number;
  onended: HTMLAudioElement["onended"];
  onerror: HTMLAudioElement["onerror"];
};

const MAX_CLIENT_CACHE = 12;

function normalize(text: string) {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeAudio(value: PremiumAudio) {
  const binary = atob(value.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: value.mimeType }));
}

export function createPremiumSpeechBoundary(input: {
  local: LocalSpeechBoundary | null;
  requestAudio(request: {
    text: string;
    kind: "turn" | "narration" | "preview";
    voiceKey: ScenikVoiceKey;
  }): Promise<PremiumAudio>;
  getVoiceKey?(): ScenikVoiceKey;
  createAudio?: (url: string) => AudioLike;
  decode?: (audio: PremiumAudio) => string;
}): PremiumSpeechBoundary {
  const cache = new Map<string, string>();
  const pending = new Map<string, Promise<string>>();
  let active: {
    audio: AudioLike;
    kind: SpeechInput["kind"];
    onPlayback?: SpeechInput["onPlayback"];
  } | null = null;
  let disposed = false;
  let generation = 0;

  const currentVoiceKey = () => input.getVoiceKey?.() ?? "voice_1";
  const keyFor = (request: SpeechInput) =>
    `${currentVoiceKey()}\u0000${request.kind}\u0000${normalize(request.text)}`;
  const stopCloud = () => {
    if (!active) return;
    const previous = active;
    active = null;
    previous.audio.pause();
    previous.audio.currentTime = 0;
    previous.onPlayback?.("cancelled");
  };
  const prepare = (request: SpeechInput) => {
    if (disposed) return;
    const text = normalize(request.text);
    const key = keyFor(request);
    if (!text || cache.has(key) || pending.has(key)) return;
    const operation = input
      .requestAudio({
        text,
        kind: request.kind === "navigation" ? "turn" : request.kind,
        voiceKey: currentVoiceKey(),
      })
      .then((result) => (input.decode ?? decodeAudio)(result))
      .then((url) => {
        cache.set(key, url);
        while (cache.size > MAX_CLIENT_CACHE) {
          const oldest = cache.keys().next().value as string | undefined;
          if (!oldest) break;
          const oldUrl = cache.get(oldest);
          cache.delete(oldest);
          if (oldUrl?.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
        }
        return url;
      })
      .finally(() => pending.delete(key));
    pending.set(key, operation);
    operation.catch(() => undefined);
  };

  const boundary: PremiumSpeechBoundary = {
    prepare,
    speak(request) {
      if (disposed || request.muted || request.isCurrent?.() === false) return false;
      const text = normalize(request.text);
      if (!text) return false;
      if (request.kind === "narration" && (active || input.local?.isSpeaking())) return false;
      if (request.kind === "navigation" || request.kind === "preview") {
        stopCloud();
        input.local?.cancel();
      }
      const current = ++generation;
      const key = keyFor(request);
      const url = cache.get(key);
      if (!url) {
        prepare(request);
        if (request.kind === "preview") {
          void pending
            .get(key)
            ?.then(() => {
              if (!disposed && current === generation) boundary.speak({ ...request, text });
            })
            .catch(() => {
              if (!disposed && current === generation) input.local?.speak({ ...request, text });
            });
          return true;
        }
        return input.local?.speak({ ...request, text }) ?? false;
      }
      try {
        const audio = (input.createAudio ?? ((source) => new Audio(source)))(url);
        audio.volume = Math.max(0, Math.min(1, request.volume ?? 1));
        const identity = { audio, kind: request.kind, onPlayback: request.onPlayback };
        active = identity;
        const clear = () => {
          if (active === identity) active = null;
        };
        audio.onended = () => {
          if (active !== identity) return;
          clear();
          request.onPlayback?.("completed");
        };
        const fallback = () => {
          if (disposed || current !== generation || active !== identity) return;
          clear();
          if (request.isCurrent?.() === false) {
            request.onPlayback?.("cancelled");
            return;
          }
          if (!input.local?.speak({ ...request, text })) request.onPlayback?.("failed");
        };
        audio.onerror = fallback;
        void audio.play().then(() => {
          if (active !== identity || current !== generation || disposed) return;
          if (request.isCurrent?.() === false) {
            stopCloud();
            return;
          }
          request.onPlayback?.("started");
        }, fallback);
        return true;
      } catch {
        return input.local?.speak({ ...request, text }) ?? false;
      }
    },
    prime: (profile) => input.local?.prime(profile),
    cancel() {
      generation++;
      stopCloud();
      input.local?.cancel();
    },
    isSpeaking(kind) {
      return (
        (kind ? active?.kind === kind : active != null) || (input.local?.isSpeaking(kind) ?? false)
      );
    },
    selectedVoice: (profile) => input.local?.selectedVoice(profile) ?? null,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopCloud();
      input.local?.dispose();
      for (const url of cache.values()) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      cache.clear();
      pending.clear();
    },
  };
  return boundary;
}
