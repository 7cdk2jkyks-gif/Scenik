import { Arrow } from "@radix-ui/react-popover";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useEffect, useId, useRef } from "react";
import { HINTS, hintEligible, type HintId } from "@/lib/product-education";
import { useEducation } from "./EducationProvider";

/** Optional anchored coach marks retain the shared education/dismissal lifecycle. */
export function EducationHint({ hint, coach = false }: { hint: HintId; coach?: boolean }) {
  const { snapshot, activeHint, requestHint, dismissHint, record } = useEducation();
  const anchor = useRef<HTMLDivElement>(null);
  const id = useId();
  const messageRef = useRef<HTMLElement>(null);
  const eligible = snapshot?.onboardingComplete && hintEligible(snapshot.state, hint);
  const visible = eligible && activeHint === hint;
  useEffect(() => {
    const node = anchor.current;
    if (!eligible || !node) return;
    const request = () => requestHint(hint);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.9)) request();
        else if (activeHint === hint) dismissHint();
      },
      { threshold: 0.9 },
    );
    observer.observe(node);
    const control = node.parentElement;
    control?.addEventListener("focusin", request);
    return () => {
      observer.disconnect();
      control?.removeEventListener("focusin", request);
    };
  }, [eligible, hint, requestHint, activeHint, dismissHint]);
  function dismiss() {
    const focused =
      anchor.current?.contains(document.activeElement) ||
      messageRef.current?.contains(document.activeElement);
    record({ kind: "hint", hint });
    dismissHint();
    if (focused)
      anchor.current?.parentElement
        ?.querySelector<HTMLElement>('input,select,[role="slider"],button:not([data-hint-dismiss])')
        ?.focus({ preventScroll: true });
  }
  const message = (
    <aside
      ref={messageRef}
      aria-labelledby={id}
      className={
        coach
          ? "text-sm"
          : "my-2 flex min-w-0 flex-wrap items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm"
      }
    >
      {coach && (
        <p className="mb-2 font-serif text-lg text-ink">
          {HINTS[hint].label === "Mood" ? "Find your feeling" : "Follow your curiosity"}
        </p>
      )}
      <p id={id} role="status" className="min-w-0 flex-1 basis-32 break-words">
        <span className="sr-only">{HINTS[hint].label}: </span>
        {HINTS[hint].copy}
      </p>
      <button
        type="button"
        data-hint-dismiss
        aria-label={`Dismiss ${HINTS[hint].label.toLowerCase()} hint`}
        onClick={dismiss}
        className="min-h-11 shrink-0 px-2 font-medium text-primary"
      >
        Got it
      </button>
    </aside>
  );
  const marker = (
    <div
      ref={anchor}
      data-coach-active={coach && visible ? "true" : undefined}
      className="min-h-px min-w-0"
      onKeyDown={(event) => {
        if (visible && event.key === "Escape") {
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      {!coach && visible && message}
    </div>
  );
  return coach ? (
    <Popover
      open={Boolean(visible)}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <PopoverAnchor asChild>{marker}</PopoverAnchor>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={12}
        collisionPadding={16}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        className="w-[min(300px,calc(100vw-2rem))] rounded-2xl border-primary/25 bg-card p-5 shadow-paper"
      >
        {message}
        <Arrow className="fill-card" width={16} height={8} />
      </PopoverContent>
    </Popover>
  ) : (
    marker
  );
}
