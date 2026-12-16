import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/Logo";

/** Explicit app parent avoids sending direct arrivals back to auth or an external site. */
export function AppPageHeader({
  backTo = "/",
  onBack,
}: {
  backTo?: "/" | "/community" | "/settings";
  onBack?: () => void;
}) {
  return (
    <header className="border-b border-border bg-card/70 backdrop-blur">
      <div className="mx-auto flex w-full min-w-0 max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            data-scenik-press="secondary"
            className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-2 text-sm font-medium text-ink"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" /> Go back
          </button>
        ) : (
          <Link
            to={backTo}
            data-scenik-press="secondary"
            className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-2 text-sm font-medium text-ink"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" /> Go back
          </Link>
        )}
        <div aria-label="Scenik" className="flex min-w-0 items-center gap-2">
          <Logo className="h-5 w-5 shrink-0 text-primary" />
          <span className="truncate font-serif text-lg font-semibold text-ink">Scenik</span>
        </div>
      </div>
    </header>
  );
}
