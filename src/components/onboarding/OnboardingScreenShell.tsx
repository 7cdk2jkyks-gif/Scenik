import { useContext, useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OnboardingExitContext } from "./OnboardingExitContext";

export function OnboardingScreenShell({
  children,
  eyebrow,
  title,
  description,
  onBack,
  progress,
  variant = "default",
  actions,
  questionCount,
}: {
  children: ReactNode;
  actions?: ReactNode;
  questionCount: number;
  eyebrow?: string;
  title: string;
  description?: string;
  onBack?: () => void;
  progress?: number;
  variant?: "default" | "question" | "reveal" | "value" | "result";
}) {
  const exit = useContext(OnboardingExitContext);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <main className={`onboarding-preview-shell onboarding-${variant}`}>
      <div className="onboarding-preview-chrome">
        {onBack ? (
          <button
            className="onboarding-back"
            type="button"
            onClick={onBack}
            disabled={exit?.saving}
            aria-label="Go back"
          >
            <ArrowLeft aria-hidden="true" />
          </button>
        ) : (
          <span />
        )}
        {exit ? (
          <button
            type="button"
            className="onboarding-text-action"
            onClick={exit.cancel}
            disabled={exit.saving}
          >
            Cancel
          </button>
        ) : (
          <span className="onboarding-preview-badge">Your Scenik</span>
        )}
      </div>
      {typeof progress === "number" && (
        <div
          className="onboarding-progress"
          role="progressbar"
          aria-label={`Onboarding question ${progress + 1} of ${questionCount}`}
          aria-valuemin={1}
          aria-valuemax={questionCount}
          aria-valuenow={progress + 1}
        >
          <span
            style={{
              width: `${((progress + 1) / questionCount) * 100}%`,
            }}
          />
        </div>
      )}
      <section className="onboarding-preview-content">
        <header className="onboarding-heading">
          {eyebrow && <p className="onboarding-eyebrow">{eyebrow}</p>}
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {description && <p>{description}</p>}
        </header>
        {variant === "question" || variant === "reveal" ? (
          <div className="onboarding-middle">{children}</div>
        ) : (
          children
        )}
      </section>
      {actions && <footer className="onboarding-question-footer">{actions}</footer>}
    </main>
  );
}

export function ContinueButton({
  children = "Continue",
  disabled,
  onClick,
}: {
  children?: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button className="onboarding-primary-action" size="lg" disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}
