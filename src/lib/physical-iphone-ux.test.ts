import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { SCENIK_VOICE_CATALOGUE } from "./scenik-voice";
const read = (path: string) => readFileSync(path, "utf8");
test("legal/support routes share safe-area shell and preserve internal navigation", () => {
  for (const name of ["help", "privacy", "terms", "refund", "delete-account"]) {
    const source = read(`src/routes/${name}.tsx`);
    expect(source).toContain("<AppContentShell>");
    expect(source).not.toContain("<Logo");
  }
  expect(read("src/components/AppContentShell.tsx")).toContain("app-screen");
  expect(read("src/styles.css")).toContain("padding-top: env(safe-area-inset-top)");
});
test("default questions use bounded scrolling content plus independent safe-area footer and all eight options", () => {
  const source = read("src/components/onboarding/OnboardingExperience.tsx");
  expect(source).toContain("onboarding-question-footer");
  expect(source).toContain("parts.filter(isAction)");
  expect(read("src/components/onboarding/PreferenceSelector.tsx")).toContain('"grid-cols-2"');
  const css = read("src/styles.css");
  expect(css).toContain("height: 100dvh");
  expect(css).toContain("overflow-y: auto");
  expect(css).not.toContain("touch-action: pan-y");
});
test("Home retains destinations, orange hierarchy and haptics with 96px primary cards", () => {
  const home = read("src/routes/index.tsx");
  expect(home).not.toContain("min-h-28");
  expect(home).toContain("min-h-24");
  for (const path of ["/plan", "/surprise", "/community"]) expect(home).toContain(`"${path}"`);
  expect(home).toContain("bg-primary");
  expect(home).toContain("playHaptic");
  expect(home).toContain("min-h-16");
  expect(read("src/routes/_authenticated/plan.tsx")).toContain("plan-route-fields");
});
test("voice identities remain stable, descriptions neutral/distinct and Full Guide premium", () => {
  expect(SCENIK_VOICE_CATALOGUE.map((v) => v.key)).toEqual(["voice_1", "voice_2"]);
  expect(new Set(SCENIK_VOICE_CATALOGUE.map((v) => v.description)).size).toBe(2);
  for (const v of SCENIK_VOICE_CATALOGUE)
    expect(v.description).not.toMatch(/British|warm|calm|male|female/i);
  const settings = read("src/routes/_authenticated/settings.tsx");
  expect(settings).toContain('option.id === "full" && !isPremium');
  expect(settings).toContain("disabled={locked}");
  const provider = read("src/lib/elevenlabs.server.ts");
  expect(provider).toContain("process.env.ELEVENLABS_VOICE_1_ID");
  expect(provider).toContain("process.env.ELEVENLABS_VOICE_2_ID");
});
test("callout prevention preserves editable content and existing reduced-motion feedback", () => {
  const css = read("src/styles.css");
  expect(css).toContain("-webkit-touch-callout: none");
  expect(css).toContain('a[href^="/"]:not([href^="//"]):not([target="_blank"])');
  expect(css).toContain("--scenik-press-scale: 1 !important");
});

test("internal legal links remain inside Scenik from consent and sign-in surfaces", () => {
  for (const file of [
    "src/components/TermsGate.tsx",
    "src/routes/auth.tsx",
    "src/components/onboarding/OnboardingExperience.tsx",
  ]) {
    const source = read(file);
    expect(source).not.toMatch(/(?:to|href)="\/(?:terms|privacy)" target="_blank"/);
  }
});
