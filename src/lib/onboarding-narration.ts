import type { LocalSpeechBoundary } from "./local-speech";

export const ONBOARDING_NARRATION_PREVIEW =
  "Ancient woodland is coming up along your route. A quieter stretch follows beyond it.";

type PreviewState = "playing" | "stopped";

type PreviewWindow = Window & {
  webkit?: {
    messageHandlers?: {
      scenikNarrationPreview?: {
        postMessage(message: { action: "play" | "stop" }): void;
      };
    };
  };
};

export function startOnboardingNarrationPreview(
  target: PreviewWindow,
  speech: LocalSpeechBoundary | null,
): "native" | "browser" | "unavailable" {
  const native = target.webkit?.messageHandlers?.scenikNarrationPreview;
  if (native) {
    native.postMessage({ action: "play" });
    return "native";
  }
  return speech?.speak({
    text: ONBOARDING_NARRATION_PREVIEW,
    kind: "preview",
    profile: "calm",
  })
    ? "browser"
    : "unavailable";
}

export function stopOnboardingNarrationPreview(
  target: PreviewWindow,
  speech: LocalSpeechBoundary | null,
) {
  target.webkit?.messageHandlers?.scenikNarrationPreview?.postMessage({ action: "stop" });
  speech?.cancel();
}

export function observeOnboardingNarrationPreview(
  target: Window,
  listener: (state: PreviewState) => void,
) {
  const receive = (event: Event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (state === "playing" || state === "stopped") listener(state);
  };
  target.addEventListener("scenik:narration-preview-state", receive);
  return () => target.removeEventListener("scenik:narration-preview-state", receive);
}
