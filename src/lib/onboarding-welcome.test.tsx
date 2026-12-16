import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OnboardingIntroduction } from "../components/onboarding/OnboardingIntroduction";
import { initialOnboardingPresentation, showFirstLaunchAtHome } from "./onboarding-welcome";
import { sanitizeAnalyticsProperties } from "./analytics/privacy";
import { ONBOARDING_SCREENS } from "./onboarding-domain";

const welcome = renderToStaticMarkup(
  <OnboardingIntroduction step="welcome" onContinue={() => {}} />,
);
const personalisation = renderToStaticMarkup(
  <OnboardingIntroduction step="idea" onContinue={() => {}} onBack={() => {}} />,
);
const read = (path: string) => Bun.file(`${process.cwd()}/${path}`).text();

describe("first-launch welcome presentation", () => {
  test("fresh signed-out home presents Welcome; pending, subscribers and OAuth returns do not", () => {
    expect(showFirstLaunchAtHome(false, false)).toBe(true);
    expect(showFirstLaunchAtHome(null, false)).toBe(false);
    expect(showFirstLaunchAtHome(true, false)).toBe(false);
    expect(showFirstLaunchAtHome(false, true)).toBe(false);
    expect(initialOnboardingPresentation({})).toBe("welcome");
  });

  test("returning signed-in users skip introductory presentation without deciding access", () => {
    expect(initialOnboardingPresentation({ returning: true })).toBe("priorities");
    expect(initialOnboardingPresentation({ returning: true, restoredScreen: "idea" })).toBe(
      "priorities",
    );
  });

  test("replay starts questions and ignores a prior presentation position", () => {
    expect(initialOnboardingPresentation({ replay: true, restoredScreen: "unlock_preview" })).toBe(
      "priorities",
    );
    expect(initialOnboardingPresentation({ replay: true, restoredScreen: "welcome" })).toBe(
      "priorities",
    );
  });

  test("existing versioned progress and account handoff resume unchanged", () => {
    for (const restoredScreen of ["themes", "account", "ready", "unlock_preview"] as const) {
      expect(initialOnboardingPresentation({ restoredScreen, returning: true })).toBe(
        restoredScreen,
      );
    }
    expect(initialOnboardingPresentation({ restoredScreen: "idea" })).toBe("idea");
    expect(ONBOARDING_SCREENS.slice(0, 3)).toEqual(["welcome", "idea", "priorities"]);
  });

  test("introduction explains the product with the intended CTAs and no premature requests", () => {
    expect(welcome).toContain("Welcome to ");
    expect(welcome).toContain("What’s the fastest way there?");
    expect(welcome).toContain("What’s the best way there?");
    expect(welcome).toContain("Continue");
    expect(personalisation).toContain("Scenik yours.");
    expect(personalisation).toContain("Every driver enjoys different roads.");
    expect(personalisation).toContain("Shape my Scenik");
    for (const html of [welcome, personalisation]) {
      expect(html).not.toMatch(
        /subscription|trial|payment|premium|Google|Apple login|email|AI-powered|algorithm|Plan my drive|survey|questionnaire/i,
      );
      expect(html).not.toMatch(/<input|<form|href="\/auth"|role="progressbar"/);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('<h1 id="welcome-heading" tabindex="-1">');
    }
  });

  test("welcome contains no auth, location, provider, entitlement or storage operations", async () => {
    const source = await read("src/components/onboarding/OnboardingIntroduction.tsx");
    expect(source).not.toMatch(
      /supabase|useServerFn|fetch\(|geolocation|RevenueCat|purchase|localStorage|sessionStorage|signIn|createBrowserSpeech/,
    );
  });

  test("question progress starts at priorities and replay Back does not reopen Welcome", async () => {
    const flow = await read("src/components/onboarding/OnboardingExperience.tsx");
    const questions = flow.slice(
      flow.indexOf("const QUESTION_SCREENS"),
      flow.indexOf("function initialPreferences"),
    );
    expect(questions).toContain('"priorities"');
    expect(questions).not.toMatch(/"welcome"|"idea"/);
    expect(flow).toContain("returning || replay ? 2 : 0");
    expect(flow).toContain("!replay && !accountPreferences && draftStorage");
    expect(flow).toContain("handoffPreAuthOnboardingDraft");
    expect(flow).toContain("onboardingContinuationState(result)");
  });

  test("motion is decorative, has an immediate reduced-motion state, and scrolling is not forced smooth", async () => {
    const css = await read("src/styles.css");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.onboarding-intro-content,[\s\S]*?animation: none !important/,
    );
    expect(css).toContain("stroke-dashoffset: 0");
    expect(css).toContain("min-height: 100dvh");
    expect(css).toContain("-webkit-text-size-adjust: var(--scenik-display-text-adjust)");
    const flow = await read("src/components/onboarding/OnboardingExperience.tsx");
    expect(flow).toContain('behavior: "auto"');
    const shell = await read("src/components/onboarding/OnboardingScreenShell.tsx");
    expect(shell).toContain("heading.current?.focus({ preventScroll: true })");
  });

  test("welcome analytics discard all supplied properties", () => {
    for (const event of [
      "onboarding_welcome_viewed",
      "onboarding_welcome_continued",
      "onboarding_personalization_started",
    ] as const) {
      expect(
        sanitizeAnalyticsProperties(event, {
          answer: "private",
          identity: "private",
          latitude: 51,
          arbitrary: "private",
        }),
      ).toBeUndefined();
    }
  });

  test("activation still requires the existing server response and enters the real planner", async () => {
    const pricing = await read("src/routes/pricing.tsx");
    expect(pricing).toContain("waitForServerPremium");
    expect(pricing).toContain('activation === "active"');
    const arrival = pricing.slice(
      pricing.indexOf("if (justActivated)"),
      pricing.indexOf('return (\n    <div className="app-screen">'),
    );
    expect(arrival).toContain("The road just opened up.");
    expect(arrival).toContain('navigate({ to: "/plan" })');
  });
});
