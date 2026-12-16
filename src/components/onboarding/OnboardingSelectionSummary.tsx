import {
  DETOUR_PRIORITY_OPTIONS,
  DRIVING_PRIORITY_OPTIONS,
  JOURNEY_OCCASION_OPTIONS,
  TRAVEL_COMPANION_OPTIONS,
  type OnboardingPreferences,
} from "@/lib/onboarding-domain";

function labels(values: readonly string[], options: readonly { key: string; label: string }[]) {
  return values.map((value) => options.find((option) => option.key === value)?.label ?? value);
}

export function OnboardingSelectionSummary({
  preferences,
}: {
  preferences: OnboardingPreferences;
}) {
  const primary = [
    ["Mood", preferences.preferredMoods],
    ["Theme", preferences.preferredThemes],
    [
      "Discover",
      preferences.preferredDiscover
        ? [
            preferences.preferredDiscover,
            ...(preferences.preferredDiscover === "Food & drink" &&
            preferences.foodSubtype &&
            preferences.foodSubtype !== "You choose"
              ? [preferences.foodSubtype]
              : []),
          ]
        : [],
    ],
    ["Extra time", [`Up to ${preferences.preferredExtraTime} min`]],
  ] as const;
  const secondary = [
    ["Your roads", labels(preferences.drivingPriorities, DRIVING_PRIORITY_OPTIONS)],
    ["Worth a detour", labels(preferences.detourPriorities, DETOUR_PRIORITY_OPTIONS)],
    ["When", labels(preferences.journeyOccasions, JOURNEY_OCCASION_OPTIONS)],
    ["With", labels(preferences.travelCompanions, TRAVEL_COMPANION_OPTIONS)],
  ] as const;
  const selectedSecondary = secondary.filter(([, values]) => values.length > 0);
  return (
    <div className="onboarding-demo-summary">
      <dl className="onboarding-summary-primary">
        {primary
          .filter(([, values]) => values.length > 0)
          .map(([label, values]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{values.join(" · ")}</dd>
            </div>
          ))}
      </dl>
      {selectedSecondary.length > 0 && (
        <dl className="onboarding-summary-secondary">
          {selectedSecondary.map(([label, values]) => (
            <div key={label}>
              <dt className="sr-only">{label}</dt>
              <dd>{values.join(" · ")}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
