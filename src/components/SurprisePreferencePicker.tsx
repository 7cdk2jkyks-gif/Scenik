import { PreferenceMenuContent } from "@/components/PreferenceMenuContent";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { EducationHint } from "@/components/education/EducationHint";

/** Planner menu primitives, with one nullable Surprise choice instead of multi-select. */
export function SurprisePreferencePicker({
  label,
  options,
  value,
  onChange,
}: {
  label: "Mood" | "Theme";
  options: readonly string[];
  value: string | null;
  onChange(value: string | null): void;
}) {
  return (
    <div className="min-w-0 space-y-2 [&:has([data-coach-active=true])>button]:ring-2 [&:has([data-coach-active=true])>button]:ring-primary/40">
      <p id={`surprise-${label}-label`} className="text-sm font-medium text-ink">
        {label}
      </p>
      <EducationHint hint={label === "Mood" ? "mood-v1" : "theme-v1"} coach />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-labelledby={`surprise-${label}-label surprise-${label}-value`}
            className="min-h-12 w-full min-w-0 justify-between bg-background font-normal"
          >
            <span id={`surprise-${label}-value`} className="truncate">
              {value ?? "You choose"}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </DropdownMenuTrigger>
        <PreferenceMenuContent>
          <DropdownMenuRadioGroup
            value={value ?? ""}
            onValueChange={(next) => onChange(next || null)}
          >
            {["", ...options].map((option) => (
              <DropdownMenuRadioItem key={option} value={option} className="min-h-11 rounded-xl">
                {option || "You choose"}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </PreferenceMenuContent>
      </DropdownMenu>
    </div>
  );
}
