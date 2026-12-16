import { describe, expect, test } from "bun:test";

const routeSource = await Bun.file(
  new URL("../components/onboarding/OnboardingExperience.tsx", import.meta.url),
).text();
const productRouteSource = await Bun.file(new URL("./onboarding.tsx", import.meta.url)).text();
const previewRouteSource = await Bun.file(
  new URL("./onboarding-preview.tsx", import.meta.url),
).text();
const landingSource = await Bun.file(new URL("./index.tsx", import.meta.url)).text();
const pricingSource = await Bun.file(new URL("./pricing.tsx", import.meta.url)).text();
const planSource = await Bun.file(new URL("./_authenticated/plan.tsx", import.meta.url)).text();
const authSource = await Bun.file(new URL("./auth.tsx", import.meta.url)).text();
const journeySketchSource = await Bun.file(
  new URL("../components/onboarding/JourneySketch.tsx", import.meta.url),
).text();

describe("live onboarding boundary", () => {
  test("is linked for new signed-out users without forcing authenticated users", () => {
    expect(landingSource).toContain('authed ? "/plan" : "/onboarding"');
    expect(productRouteSource).toContain('<OnboardingExperience mode="product" />');
  });

  test("keeps the preview development-only while the product continuation is public", () => {
    expect(previewRouteSource).toContain("if (!import.meta.env.DEV)");
    expect(previewRouteSource).toContain("const Review = import.meta.env.DEV");
    expect(previewRouteSource).toContain('redirect({ to: "/" })');
    expect(previewRouteSource).toContain('<OnboardingExperience mode="preview" />');
    expect(productRouteSource).not.toContain("import.meta.env.DEV");
  });

  test("uses static presentation only and contains no route/provider invocation", () => {
    expect(routeSource).not.toContain("fetch(");
    expect(routeSource).not.toContain("generateRoute");
    expect(routeSource).not.toContain("computeRoutes");
    expect(routeSource).not.toContain("google-maps");
    expect(routeSource).not.toContain("RevenueCat");
  });

  test("uses existing auth with an explicit return seam and a non-live narration preview", () => {
    expect(routeSource).toContain("navigateToOnboardingAuth");
    expect(routeSource).toContain('preview: mode === "preview"');
    expect(routeSource).toContain("createBrowserSpeechBoundary");
    expect(routeSource).not.toContain("narration.functions");
  });

  test("carries one bounded onboarding auth method instead of reopening the generic chooser", () => {
    expect(routeSource).toContain('openAuth(authMethod: "apple" | "google" | "email")');
    expect(routeSource).toContain('openAuth("apple")');
    expect(routeSource).toContain('openAuth("google")');
    expect(routeSource).toContain('openAuth("email")');
    expect(authSource).toContain('search.authMethod === "apple"');
    expect(authSource).toContain('emailStep === "options"');
    expect(authSource).toContain("<AppleSignInButton");
  });

  test("labels the fastest and Scenik routes with a single non-visual comparison", () => {
    expect(journeySketchSource).toContain("ScenicIllustration");
    expect(journeySketchSource).toContain("journey={journey}");
  });

  test("uses the bounded Production onboarding intent for immediate and callback auth", () => {
    expect(authSource).toContain("safeAuthReturnIntent(search.authIntent, import.meta.env.DEV)");
    expect(authSource).toContain("authReturnPath(authIntent)");
    expect(authSource).toContain("verifyEmailOtp");
    expect(authSource).toContain("to: postAuthPath, replace: true");
    expect(authSource).toContain("returnIntent: authIntent");
    expect(authSource).not.toContain("returnTo:");
  });

  test("keeps Production drafts across an external confirmation handoff without auth material", () => {
    expect(routeSource).toContain('mode === "product"');
    expect(routeSource).toContain("window.localStorage");
    expect(routeSource).toContain("window.sessionStorage");
    expect(routeSource).not.toContain("access_token");
    expect(routeSource).not.toContain("refresh_token");
  });

  test("does not expose ready state when auth returns without a valid draft", () => {
    expect(routeSource).toContain("onboardingContinuationState(result)");
    expect(routeSource).toContain('continuation === "restart"');
    expect(routeSource).toContain('setScreen("welcome")');
  });

  test("keeps the companion question optional", () => {
    expect(routeSource).toContain("Who's normally along for the ride?");
    expect(routeSource).toMatch(/>\s*Skip\s*<\/button>/);
  });

  test("hands off to the live paywall without embedding a price or provider call", () => {
    expect(routeSource).toContain('navigate({ to: "/pricing" })');
    expect(routeSource).not.toContain("£4.99");
    expect(routeSource).not.toContain("purchasePackage");
    expect(routeSource).not.toContain("restorePurchases");
  });

  test("analytics wiring contains no preference answer payloads", () => {
    expect(routeSource).toContain("OnboardingQuestionCompleted");
    expect(routeSource).toContain("step: questionIndex + 1");
    const captures = routeSource.match(/capture\([\s\S]{0,180}?\);/g)?.join("\n") ?? "";
    expect(captures).not.toContain("preferredThemes");
    expect(captures).not.toContain("preferredMoods");
    expect(captures).not.toContain("drivingPriorities");
  });

  test("new subscription UI uses Scenik branding and planner opens the paywall", () => {
    expect(pricingSource).toContain("Try Scenik free for 7 days.");
    expect(pricingSource).not.toContain("Scenik Premium");
    expect(pricingSource).not.toContain("Free plan");
    expect(planSource).toContain("SCENIK_SUBSCRIPTION_REQUIRED");
    expect(planSource).toContain('navigate({ to: "/pricing"');
  });

  test("pricing has a visible non-subscriber escape without a plan loop", () => {
    expect(pricingSource).toContain(
      'to: surpriseContext ? "/surprise" : plannerContext ? "/plan" : "/"',
    );
    expect(pricingSource).toContain("postponePlannerContinuation(userId)");
    expect(pricingSource).toContain("postponeSurpriseContinuation(userId)");
    expect(pricingSource).toContain("<IntroductoryNotNow");
    expect(pricingSource).not.toContain('<Link to="/plan">\n          <Button variant="ghost"');
    expect(planSource).not.toContain('navigate({ to: "/pricing", replace: true })');
  });

  test("public product copy does not advertise the retired Free or Premium tiers", async () => {
    const terms = await Bun.file(new URL("./terms.tsx", import.meta.url)).text();
    const refunds = await Bun.file(new URL("./refund.tsx", import.meta.url)).text();
    const publicCopy = [pricingSource, terms, refunds].join("\n");
    expect(publicCopy).not.toMatch(/free tier|Scenik Premium|Premium access|Premium features/i);
    expect(publicCopy).not.toContain("priority AI processing");
  });
});
