import { describe, expect, test } from "bun:test";

import type { LocalSpeechBoundary } from "./local-speech";
import {
  observeOnboardingNarrationPreview,
  startOnboardingNarrationPreview,
  stopOnboardingNarrationPreview,
} from "./onboarding-narration";

const nativeSource = await Bun.file(
  new URL("../../ios/App/App/AppDelegate.swift", import.meta.url),
).text();

function speech(result = true) {
  const calls: string[] = [];
  const boundary: LocalSpeechBoundary = {
    speak(input) {
      calls.push(`speak:${input.kind}`);
      return result;
    },
    prime() {},
    cancel() {
      calls.push("cancel");
    },
    isSpeaking: () => false,
    selectedVoice: () => null,
    dispose() {},
  };
  return { boundary, calls };
}

describe("onboarding narration preview", () => {
  test("uses the native local speech bridge when available and can stop", () => {
    const messages: unknown[] = [];
    const target = {
      webkit: {
        messageHandlers: {
          scenikNarrationPreview: { postMessage: (message: unknown) => messages.push(message) },
        },
      },
    } as unknown as Window;
    const fallback = speech();
    expect(startOnboardingNarrationPreview(target, fallback.boundary)).toBe("native");
    stopOnboardingNarrationPreview(target, fallback.boundary);
    expect(messages).toEqual([{ action: "play" }, { action: "stop" }]);
    expect(fallback.calls).toEqual(["cancel"]);
  });

  test("falls back locally and reports unsupported speech without throwing", () => {
    const target = {} as Window;
    const available = speech();
    expect(startOnboardingNarrationPreview(target, available.boundary)).toBe("browser");
    expect(available.calls).toEqual(["speak:preview"]);
    expect(startOnboardingNarrationPreview(target, null)).toBe("unavailable");
  });

  test("observes only bounded native playback states", () => {
    const target = new EventTarget() as Window;
    const states: string[] = [];
    const cleanup = observeOnboardingNarrationPreview(target, (state) => states.push(state));
    target.dispatchEvent(
      new CustomEvent("scenik:narration-preview-state", { detail: { state: "playing" } }),
    );
    target.dispatchEvent(
      new CustomEvent("scenik:narration-preview-state", { detail: { state: "invalid" } }),
    );
    target.dispatchEvent(
      new CustomEvent("scenik:narration-preview-state", { detail: { state: "stopped" } }),
    );
    cleanup();
    expect(states).toEqual(["playing", "stopped"]);
  });

  test("native preview is local, bounded and crash-safe", () => {
    expect(nativeSource).toContain("AVSpeechSynthesizer");
    expect(nativeSource).toContain('name: "scenikNarrationPreview"');
    expect(nativeSource).toContain('guard action == "play"');
    expect(nativeSource).toContain(".duckOthers");
    expect(nativeSource).toContain(".notifyOthersOnDeactivation");
    expect(nativeSource).not.toContain("fatalError(");
    expect(nativeSource).not.toContain("try!");
  });
});
