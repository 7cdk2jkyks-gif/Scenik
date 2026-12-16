import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { HOME_TOUR, tourEligible } from "@/lib/product-education";
import { useEducation } from "./EducationProvider";
import { capture } from "@/lib/analytics/client";
import { Button } from "@/components/ui/button";

export function HomeTour() {
  const { ownerId } = useEducation();
  return ownerId ? <HomeTourSession key={ownerId} /> : null;
}
function HomeTourSession() {
  const education = useEducation();
  const { record } = education;
  const location = useRouterState({ select: (s) => s.location });
  const navigate = useNavigate();
  const [replay] = useState(Boolean(location.state.appTourReplay));
  const [closed, setClosed] = useState(false);
  const [step, setStep] = useState(0);
  const started = useRef(false);
  const eligible =
    replay ||
    tourEligible({
      ownerId: education.ownerId,
      loadedOwnerId: education.snapshot?.ownerId ?? null,
      onboardingComplete: education.snapshot?.onboardingComplete ?? false,
      pathname: location.pathname,
      state: education.snapshot?.state ?? null,
    });
  const open = Boolean(education.ownerId && eligible && !closed);
  const finish = useCallback(
    (outcome: "completed" | "skipped") => {
      setClosed(true);
      if (!replay) record({ kind: "tour", version: 1, outcome });
    },
    [replay, record],
  );
  useEffect(() => {
    if (replay)
      void navigate({
        to: "/",
        replace: true,
        state: (previous) => ({ ...previous, appTourReplay: undefined }),
      });
  }, [replay, navigate]);
  useEffect(() => {
    if (open && !started.current) {
      started.current = true;
      capture("tour_started", { version: 1, replay });
    }
  }, [open, replay]);
  useEffect(() => {
    if (!open) return;
    const back = () => finish("skipped");
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [open, finish]);
  if (!open) return null;
  return (
    <HomeCoach
      step={step}
      onSkip={() => finish("skipped")}
      onNext={() => (step === 2 ? finish("completed") : setStep(step + 1))}
    />
  );
}

export function HomeCoach({
  step,
  onSkip,
  onNext,
}: {
  step: number;
  onSkip(): void;
  onNext(): void;
}) {
  const item = HOME_TOUR[step];
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const [layout, setLayout] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    target: DOMRect;
    radius: string;
  } | null>(null);
  useLayoutEffect(() => {
    const element = document.getElementById(item.target);
    target.current = element;
    if (!element) {
      onSkip();
      return;
    }
    element.scrollIntoView({ block: "center", behavior: "instant" });
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = (viewport?.offsetTop ?? 0) + 16;
      const height = viewport?.height ?? window.innerHeight;
      const width = viewport?.width ?? window.innerWidth;
      const bottom = top + height - 48;
      const cardHeight = card.current?.scrollHeight ?? 220;
      const below = bottom - rect.bottom - 12,
        above = rect.top - top - 12;
      const useBelow = below >= Math.min(cardHeight, 220) || below >= above;
      const available = Math.max(120, useBelow ? below : above);
      const y = useBelow ? rect.bottom + 12 : rect.top - 12 - Math.min(cardHeight, available);
      setLayout({
        top: Math.max(top, Math.min(y, bottom - 120)),
        left: Math.max(16, Math.min(rect.left, width - Math.min(360, width - 32) - 16)),
        width: Math.min(360, width - 32),
        maxHeight: Math.min(available, height - 64),
        target: rect,
        radius: getComputedStyle(element).borderRadius,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (card.current) observer.observe(card.current);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    const frame = requestAnimationFrame(() => {
      measure();
      if (card.current) observer.observe(card.current);
      title.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
    };
  }, [item.target, onSkip]);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onSkip();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70]" />
        {layout && (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-[71] border-2 border-primary"
            style={{
              top: layout.target.top,
              left: layout.target.left,
              width: layout.target.width,
              height: layout.target.height,
              borderRadius: layout.radius,
              boxSizing: "border-box",
              boxShadow: "0 0 0 100vmax rgb(0 0 0 / 0.28)",
            }}
          />
        )}
        <Dialog.Content
          ref={card}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            title.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            target.current?.focus({ preventScroll: true });
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          className="fixed z-[72] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-4 text-ink shadow-paper outline-none"
          style={
            layout
              ? {
                  top: `max(${layout.top}px, env(safe-area-inset-top))`,
                  left: layout.left,
                  width: layout.width,
                  maxHeight: layout.maxHeight,
                  paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
                }
              : { visibility: "hidden" }
          }
        >
          <p className="text-xs text-muted-foreground">
            {step + 1} of 3 · {item.label}
          </p>
          <Dialog.Title ref={title} tabIndex={-1} className="mt-2 font-serif text-lg outline-none">
            <span className="sr-only">{item.label}: </span>
            {item.title}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm">{item.copy}</Dialog.Description>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" className="min-h-11" onClick={onSkip}>
              Skip
            </Button>
            <Button className="min-h-11" onClick={onNext}>
              {step === 2 ? "Finish" : "Next"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
