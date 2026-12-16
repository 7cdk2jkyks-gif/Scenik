import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { PreferenceMenuContent } from "./PreferenceMenuContent";
import { ChevronDown } from "lucide-react";
import { EducationHint } from "./education/EducationHint";
import {
  SCENIK_MOODS,
  SCENIK_THEMES,
  SCENIK_DISCOVER,
  FOOD_SUBTYPES,
  canonicalPreferenceModel,
} from "@/lib/journey-preferences";
export type PreferenceValue = ReturnType<typeof canonicalPreferenceModel>;
export function JourneyPreferenceFields({
  value,
  onChange,
  surprise = false,
  categories = ["Mood", "Theme", "Discover"],
  education = true,
}: {
  value: PreferenceValue;
  onChange(value: PreferenceValue): void;
  surprise?: boolean;
  categories?: readonly ("Mood" | "Theme" | "Discover")[];
  education?: boolean;
}) {
  const update = (next: Partial<PreferenceValue>) =>
    onChange(canonicalPreferenceModel({ ...value, ...next }));
  return (
    <div className="space-y-7">
      {categories.map((label) => {
        const options =
          label === "Mood" ? SCENIK_MOODS : label === "Theme" ? SCENIK_THEMES : SCENIK_DISCOVER;
        const selected: string[] =
          label === "Mood"
            ? value.moods
            : label === "Theme"
              ? value.themes
              : value.discover
                ? [value.discover]
                : [];
        const max = label === "Discover" ? 1 : 2;
        const set = (items: string[]) =>
          update(
            label === "Mood"
              ? { moods: items as PreferenceValue["moods"] }
              : label === "Theme"
                ? { themes: items as PreferenceValue["themes"] }
                : { discover: (items[0] as PreferenceValue["discover"]) ?? null },
          );
        return (
          <div key={label} className="min-w-0 space-y-2">
            <p className="text-sm font-medium">
              {label}{" "}
              <span className="font-normal text-muted-foreground">
                · {max === 2 ? "up to 2" : "optional"}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {label === "Mood"
                ? "How should it feel?"
                : label === "Theme"
                  ? "What do you want around you?"
                  : "What would make it worthwhile?"}
            </p>
            {education && label !== "Discover" && (
              <EducationHint hint={label === "Mood" ? "mood-v1" : "theme-v1"} coach />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`${label}: ${selected.join(", ") || (surprise ? "You choose" : "No preference")}`}
                  className="min-h-12 w-full min-w-0 justify-between bg-background font-normal"
                >
                  <span className="truncate">
                    {selected.join(", ") || (surprise ? "You choose" : "No preference")}
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <PreferenceMenuContent>
                <DropdownMenuCheckboxItem
                  checked={!selected.length}
                  onCheckedChange={() => set([])}
                  onSelect={(e) => e.preventDefault()}
                >
                  {surprise ? "You choose" : "No preference"}
                </DropdownMenuCheckboxItem>
                {options.map((option) => (
                  <DropdownMenuCheckboxItem
                    key={option}
                    checked={selected.includes(option)}
                    disabled={max === 2 && selected.length >= max && !selected.includes(option)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={() =>
                      set(
                        selected.includes(option)
                          ? selected.filter((x) => x !== option)
                          : max === 1
                            ? [option]
                            : [...selected, option],
                      )
                    }
                  >
                    {option}
                  </DropdownMenuCheckboxItem>
                ))}
              </PreferenceMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      {categories.includes("Discover") && value.discover === "Food & drink" && (
        <div className="space-y-2">
          <p className="text-sm font-medium">What sounds good?</p>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="min-h-12 w-full justify-between font-normal"
              >
                {value.foodSubtype ?? "You choose"}
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <PreferenceMenuContent>
              {FOOD_SUBTYPES.map((option) => (
                <DropdownMenuCheckboxItem
                  key={option}
                  checked={value.foodSubtype === option}
                  onCheckedChange={() => update({ foodSubtype: option })}
                >
                  {option}
                </DropdownMenuCheckboxItem>
              ))}
            </PreferenceMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
