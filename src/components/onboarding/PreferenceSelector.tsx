import type { ReactNode } from "react";

import { updateOnboardingSelection } from "@/lib/onboarding-experience";
import { cn } from "@/lib/utils";

export function PreferenceSelector<T extends string | number>({
  options,
  selected,
  onChange,
  max,
}: {
  options: readonly { key: T; label: string; description?: string; icon?: ReactNode }[];
  selected: readonly T[];
  onChange: (selected: T[]) => void;
  max: number;
}) {
  return (
    <div className="onboarding-options">
      {options.map(({ key, ...option }) => {
        const active = selected.includes(key);
        return (
          <OnboardingChoiceRow
            key={key}
            {...option}
            selected={active}
            disabled={max > 1 && !active && selected.length >= max}
            onClick={() => onChange(updateOnboardingSelection(selected, key, max))}
          />
        );
      })}
    </div>
  );
}

export function OnboardingChoiceRow({
  label,
  description,
  icon,
  selected,
  disabled,
  onClick,
}: {
  label: string;
  description?: string;
  icon?: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group rounded-2xl border px-4 py-3 text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        "onboarding-choice-row",
        selected
          ? "border-primary bg-primary text-primary-foreground shadow-stamp"
          : "border-border/80 bg-card/85 text-ink hover:border-primary/50 hover:bg-card disabled:cursor-not-allowed disabled:opacity-45",
      )}
    >
      <span className="flex items-start gap-3">
        {icon && (
          <span className="mt-0.5 shrink-0" aria-hidden>
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2 font-medium">
            {label}
            <span
              aria-hidden
              className={cn(
                "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs",
                selected ? "border-white/70 bg-white/15" : "border-border text-transparent",
              )}
            >
              ✓
            </span>
          </span>
          {description && (
            <span
              className={cn(
                "mt-1 block text-xs leading-relaxed",
                selected ? "text-white/80" : "text-muted-foreground",
              )}
            >
              {description}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
