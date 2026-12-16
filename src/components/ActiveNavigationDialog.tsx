import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** Navigation is owned by this view; dismissal must never leave a hidden running session. */
export function ActiveNavigationDialog({
  open,
  title,
  onEnd,
  children,
  guidance,
  information,
  footer,
}: {
  open: boolean;
  title: string;
  onEnd(): void;
  children: ReactNode;
  guidance?: ReactNode;
  information?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onEnd();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="!max-w-none !max-h-none !w-full !h-[100dvh] !left-0 !top-0 !translate-x-0 !translate-y-0 !rounded-none p-0 !border-0 !gap-0 flex flex-col overflow-hidden"
        style={{ padding: 0 }}
      >
        <DialogTitle className="sr-only">Navigate: {title}</DialogTitle>
        <div className="active-navigation-surface">
          {children}
          <button
            type="button"
            aria-label="End navigation"
            onClick={onEnd}
            className="active-navigation-end inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center self-start rounded-full border border-border bg-background px-4 text-sm font-medium text-ink shadow-paper transition-colors active:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            End
          </button>
          <section className="active-navigation-panel" aria-label="Navigation controls">
            <div className="active-navigation-guidance">
              <div className="min-w-0">{guidance}</div>
            </div>
            {information}
          </section>
          {footer && <div className="active-navigation-footer">{footer}</div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
