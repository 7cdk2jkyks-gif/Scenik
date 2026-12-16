import { annualSavingPercent, type DisplayPrice, type Plan } from "@/lib/subscription-presentation";
export type { Plan } from "@/lib/subscription-presentation";

export function PlanChoices({
  selected,
  onChange,
  monthly,
  annual,
  disabled = false,
}: {
  selected: Plan;
  onChange: (plan: Plan) => void;
  monthly?: DisplayPrice | null;
  annual?: DisplayPrice | null;
  disabled?: boolean;
}) {
  const saving = annualSavingPercent(monthly, annual);
  return (
    <fieldset className="subscription-plan-options" disabled={disabled}>
      <legend className="sr-only">Choose billing period</legend>
      {(["monthly", "annual"] as const).map((plan) => {
        const price = plan === "monthly" ? monthly : annual;
        return (
          <label
            key={plan}
            className={`subscription-plan ${selected === plan ? "is-selected" : ""}`}
          >
            <input
              type="radio"
              name="scenik-billing"
              value={plan}
              checked={selected === plan}
              onChange={() => onChange(plan)}
            />
            <span>
              <strong>{plan === "monthly" ? "Monthly" : "Annual"}</strong>
              <span className="subscription-plan-price">
                {price?.priceString ?? "Price unavailable"}
                {price ? (plan === "monthly" ? " / month" : " / year") : ""}
              </span>
            </span>
            {plan === "annual" && saving !== null ? (
              <small>
                Save {saving}%<span>vs monthly</span>
              </small>
            ) : null}
          </label>
        );
      })}
    </fieldset>
  );
}
