import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalSpeechBoundary, createBrowserSpeechBoundary } from "./local-speech";
import { createPremiumSpeechBoundary } from "./premium-speech";

test("browser playback distinguishes start, cancel, failure and completion; stale events are ignored", () => {
  const utterances: SpeechSynthesisUtterance[] = [];
  const events: string[] = [];
  let valid = true;
  const b = createLocalSpeechBoundary({
    locale: "en-GB",
    createUtterance: () => ({}) as SpeechSynthesisUtterance,
    synthesis: {
      speaking: false,
      paused: false,
      getVoices: () => [],
      resume() {},
      cancel() {},
      speak: (u) => {
        utterances.push(u);
      },
    },
  });
  const input = {
    text: "Take the second exit.",
    kind: "navigation" as const,
    profile: "calm" as const,
    isCurrent: () => valid,
    onPlayback: (s: string) => events.push(s),
  };
  assert.equal(b.speak(input), true);
  assert.deepEqual(events, []);
  utterances[0].onstart?.({} as SpeechSynthesisEvent);
  b.cancel();
  b.speak(input);
  utterances[0].onend?.({} as SpeechSynthesisEvent);
  utterances[1].onerror?.({} as SpeechSynthesisErrorEvent);
  b.speak(input);
  utterances[2].onend?.({} as SpeechSynthesisEvent);
  assert.deepEqual(events, ["started", "cancelled", "failed", "completed"]);
  b.speak(input);
  valid = false;
  utterances[3].onstart?.({} as SpeechSynthesisEvent);
  assert.equal(events.at(-1), "cancelled");
  assert.equal(b.speak(input), false);
  b.dispose();
});

test("native speech correlates outcomes; old or uncorrelated callbacks cannot finish a new cue", () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const messages: Array<{ action: string; id?: string }> = [];
  const target = Object.assign(new EventTarget(), {
    webkit: {
      messageHandlers: {
        scenikLocalSpeech: {
          postMessage: (m: { action: string; id?: string }) => messages.push(m),
        },
      },
    },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: target });
  try {
    const b = createBrowserSpeechBoundary()!;
    const events: string[] = [];
    const input = {
      text: "Take the second exit.",
      kind: "navigation" as const,
      profile: "calm" as const,
      onPlayback: (s: string) => events.push(s),
    };
    const publish = (id: string | undefined, outcome: string) =>
      target.dispatchEvent(
        new CustomEvent("scenik:local-speech-state", { detail: { id, outcome } }),
      );
    b.speak(input);
    const first = messages.at(-1)!.id;
    publish(first, "started");
    b.cancel();
    b.speak(input);
    const second = messages.at(-1)!.id;
    publish(first, "completed");
    publish(undefined, "completed");
    assert.equal(b.isSpeaking(), true);
    publish(second, "failed");
    assert.deepEqual(events, ["started", "cancelled", "failed"]);
    assert.equal(b.isSpeaking(), false);
    b.dispose();
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("premium playback cannot fall back after GPS invalidation or emit a late completion", async () => {
  let valid = true,
    localCalls = 0;
  const events: string[] = [];
  let reject!: (error: Error) => void;
  const audio = {
    play: () =>
      new Promise<void>((_, r) => {
        reject = r;
      }),
    pause() {},
    currentTime: 0,
    volume: 1,
    onended: null as ((event: Event) => void) | null,
    onerror: null as ((event: string | Event) => void) | null,
  };
  const b = createPremiumSpeechBoundary({
    local: {
      speak: () => {
        localCalls++;
        return true;
      },
      cancel() {},
      dispose() {},
      prime() {},
      isSpeaking: () => false,
      selectedVoice: () => null,
    },
    requestAudio: async () => ({ audioBase64: "", mimeType: "audio/mpeg" }),
    decode: () => "test:audio",
    createAudio: () => audio,
  });
  const input = {
    text: "Turn left.",
    kind: "navigation" as const,
    profile: "calm" as const,
    isCurrent: () => valid,
    onPlayback: (s: string) => events.push(s),
  };
  b.prepare(input);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  b.speak(input);
  valid = false;
  reject(new Error("audio failed"));
  await Promise.resolve();
  await Promise.resolve();
  audio.onended?.(new Event("ended"));
  assert.equal(localCalls, 0);
  assert.deepEqual(events, ["cancelled"]);
  b.dispose();
});

test("legacy native stop clears busy state without fabricating a completed or failed cue", () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const target = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { scenikLocalSpeech: { postMessage() {} } } },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: target });
  try {
    const b = createBrowserSpeechBoundary()!;
    const events: string[] = [];
    b.speak({
      text: "Turn left.",
      kind: "navigation",
      profile: "calm",
      onPlayback: (state) => events.push(state),
    });
    target.dispatchEvent(
      new CustomEvent("scenik:local-speech-state", { detail: { state: "stopped" } }),
    );
    assert.equal(b.isSpeaking(), false);
    assert.deepEqual(events, []);
    b.dispose();
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
