import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OnboardingSelectionSummary } from "../components/onboarding/OnboardingSelectionSummary";
import { OnboardingIntroduction } from "../components/onboarding/OnboardingIntroduction";
import {
  ONBOARDING_MOOD_OPTIONS,
  onboardingPreferencesSchema,
  type OnboardingPreferences,
} from "./onboarding-domain";
import { canonicalMoods } from "./journey-preferences";

const preferences: OnboardingPreferences = {
  onboardingVersion: 1,
  onboardingCompletedAt: null,
  preferredMoods: ["Joyful"],
  preferredThemes: ["Forest"],
  preferredExtraTime: 45,
  drivingPriorities: [],
  detourPriorities: [],
  journeyOccasions: [],
  travelCompanions: [],
};
const read = (path: string) => Bun.file(`${process.cwd()}/${path}`).text();

describe("physical onboarding presentation", () => {
  test("eight canonical moods remove unrelated legacy values", () => {
    expect(ONBOARDING_MOOD_OPTIONS.map(({ key }) => key)).toEqual([
      "Peaceful",
      "Adventurous",
      "Romantic",
      "Curious",
      "Joyful",
      "Reflective",
      "Energetic",
      "Cosy",
    ]);
    expect(canonicalMoods(["Relaxed", "Nostalgic"])).toEqual([]);
    expect(
      onboardingPreferencesSchema.safeParse({ ...preferences, preferredMoods: ["Relaxed"] })
        .success,
    ).toBe(false);
  });
  test("page two contains no route illustration and Welcome uses best", () => {
    const welcome = renderToStaticMarkup(
      <OnboardingIntroduction step="welcome" onContinue={() => {}} />,
    );
    const second = renderToStaticMarkup(
      <OnboardingIntroduction step="idea" onContinue={() => {}} />,
    );
    expect(welcome).toContain("What’s the best way there?");
    expect(welcome).toContain("welcome-scenik-route");
    expect(second).not.toContain("welcome-scenik-route");
    expect(second).not.toContain('viewBox="0 0 360 132"');
  });
  test("summary contains selections only, omits empty categories and every answer control", () => {
    const html = renderToStaticMarkup(<OnboardingSelectionSummary preferences={preferences} />);
    expect(html).toContain("Joyful");
    expect(html).toContain("Forest");
    expect(html).toContain("Up to 45 min");
    expect(html).not.toMatch(
      /Adventurous|Peaceful|Romantic|<button|<input|aria-pressed|Your roads|Worth a detour/,
    );
    expect((html.match(/<dt>/g) ?? []).length).toBe(3);
  });
  test("existing legacy selections remain accurately shown", () => {
    const html = renderToStaticMarkup(
      <OnboardingSelectionSummary
        preferences={{ ...preferences, preferredMoods: canonicalMoods(["Relaxed", "Nostalgic"]) }}
      />,
    );
    expect(html).not.toContain("Relaxed");
    expect(html).not.toContain("Joyful");
  });
  test("social auth failures have one inline surface and no simultaneous preparation status", async () => {
    const source = await read("src/routes/auth.tsx");
    const report = source
      .split("function reportStageFailure")[1]
      .split("function withAuthTimeout")[0];
    expect(report).toContain("setAuthError(message)");
    expect(report).not.toContain("toast.");
    expect(source).toContain('!authError && (authMethod === "google" || authMethod === "apple")');
  });
  test("Apple init no longer requires Google configuration and crypto remains fail-closed", async () => {
    const source = await read("src/lib/native-auth.ts");
    const init = source.split('if (provider === "apple") {')[1].split("} else {")[0];
    expect(init).toContain("SocialLogin.initialize({ apple: {} })");
    expect(init).not.toMatch(/if \(!IOS_CLIENT_ID|if \(!WEB_CLIENT_ID/);
    expect(source).toContain('reason: "secure_crypto_unavailable"');
    expect(source).toContain('options: { scopes: ["email", "name"], nonce: hashedNonce }');
  });
});
