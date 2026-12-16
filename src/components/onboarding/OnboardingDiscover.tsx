import {
  SCENIK_DISCOVER,
  FOOD_SUBTYPES,
  canonicalPreferenceModel,
} from "@/lib/journey-preferences";
import type { PreferenceValue } from "@/components/JourneyPreferenceFields";
import { PreferenceSelector, OnboardingChoiceRow } from "./PreferenceSelector";

export function OnboardingDiscover({
  value,
  onChange,
}: {
  value: PreferenceValue;
  onChange: (value: PreferenceValue) => void;
}) {
  return (
    <div className="onboarding-discover-list">
      <PreferenceSelector
        max={1}
        options={SCENIK_DISCOVER.map((key) => ({ key, label: key }))}
        selected={value.discover ? [value.discover] : []}
        onChange={(items) =>
          onChange(canonicalPreferenceModel({ ...value, discover: items[0] ?? null }))
        }
      />
      <OnboardingChoiceRow
        label="No preference"
        selected={!value.discover}
        onClick={() => onChange(canonicalPreferenceModel({ ...value, discover: null }))}
      />
      {value.discover === "Food & drink" && (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">What sounds good?</p>
          <PreferenceSelector
            max={1}
            options={FOOD_SUBTYPES.map((key) => ({ key, label: key }))}
            selected={[value.foodSubtype ?? "You choose"]}
            onChange={(items) =>
              onChange(
                canonicalPreferenceModel({ ...value, foodSubtype: items[0] ?? "You choose" }),
              )
            }
          />
        </div>
      )}
    </div>
  );
}
