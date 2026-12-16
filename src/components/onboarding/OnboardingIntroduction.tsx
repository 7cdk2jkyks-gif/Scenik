import { useEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";

export function OnboardingEntryPending() {
  return (
    <main className="onboarding-introduction onboarding-entry-pending" aria-busy="true">
      <Logo className="h-9 w-9 text-primary" aria-hidden="true" />
      <p role="status">Opening Scenik…</p>
    </main>
  );
}

export function OnboardingIntroduction({
  step,
  onContinue,
  onBack,
}: {
  step: "welcome" | "idea";
  onContinue: () => void;
  onBack?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const welcome = step === "welcome";

  return (
    <main className="onboarding-introduction">
      <div className="onboarding-intro-chrome">
        {onBack ? (
          <button type="button" className="onboarding-back" onClick={onBack} aria-label="Go back">
            <ArrowLeft aria-hidden="true" />
          </button>
        ) : (
          <Logo className="h-8 w-8 text-primary" aria-hidden="true" />
        )}
        <span className="font-serif text-lg text-ink">Scenik</span>
      </div>
      <section className="onboarding-intro-content" key={step} aria-labelledby="welcome-heading">
        <h1 id="welcome-heading" ref={heading} tabIndex={-1}>
          {welcome ? "Welcome to " : "Make "}
          <em>{welcome ? "Scenik." : "Scenik yours."}</em>
        </h1>

        {welcome ? (
          <div className="onboarding-welcome-route" aria-hidden="true">
            <svg viewBox="0 0 360 132" fill="none">
              <path className="welcome-direct-route" d="M24 106 L336 26" />
              <path
                className="welcome-scenik-route"
                pathLength="1"
                d="M24 106 C78 108 50 20 108 29 S141 116 202 93 S252 9 288 28 S319 52 336 26"
              />
              <circle cx="24" cy="106" r="4" />
              <circle cx="336" cy="26" r="4" />
            </svg>
          </div>
        ) : (
          <div className="onboarding-personalisation-motif" aria-hidden="true">
            <span>Your roads</span>
            <span>Your pace</span>
            <span>Your interests</span>
          </div>
        )}

        {welcome ? (
          <>
            <div className="onboarding-welcome-contrast">
              <p>Ordinary navigation asks:</p>
              <p className="welcome-direct-question">“What’s the fastest way there?”</p>
              <p>Scenik asks:</p>
              <p className="welcome-scenik-question">“What’s the best way there?”</p>
            </div>
            <p className="onboarding-intro-copy">
              With the time you have and the things you love, Scenik shapes a journey worth
              remembering.
            </p>
          </>
        ) : (
          <div className="onboarding-intro-copy onboarding-personalisation-copy">
            <p>Every driver enjoys different roads.</p>
            <p>
              A few quick choices about what you love will shape the journeys Scenik creates for
              you.
            </p>
          </div>
        )}

        <Button
          size="lg"
          className="onboarding-primary-action onboarding-intro-action"
          onClick={onContinue}
        >
          {welcome ? "Continue" : "Shape my Scenik"}
        </Button>
        {welcome && (
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <a href="/auth?authIntent=onboarding" className="font-medium text-primary underline">
              Sign in
            </a>
          </p>
        )}
      </section>
    </main>
  );
}
