import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { illustrativeJourney, selectedProfileLabels } from "./illustrative-journey";
import { ONBOARDING_REVIEW_PROFILES } from "./onboarding-review-profiles";
import {
  PersonalizationLoading,
  ProfileReveal,
  ScenicIllustration,
} from "../components/onboarding/PersonalizedJourney";
import { PlanChoices } from "../components/subscription/PlanChoices";
import { annualSavingPercent } from "./subscription-presentation";
import { onboardingPreferencesSchema } from "./onboarding-domain";

const profiles = Object.values(ONBOARDING_REVIEW_PROFILES);
describe("personalized illustrative journey", () => {
  test("contrasting profiles differ in title, summary, discoveries, character and context", () => {
    const journeys = profiles.map(illustrativeJourney);
    for (const field of ["title", "summary", "discoveries", "character", "context"] as const)
      expect(new Set(journeys.map((j) => JSON.stringify(j[field]))).size).toBe(3);
    for (const p of profiles) {
      expect(onboardingPreferencesSchema.safeParse(p).success).toBe(true);
      expect(illustrativeJourney(structuredClone(p))).toEqual(illustrativeJourney(p));
    }
  });
  test("reveal includes all selected preferences; transition focuses on the discovery", () => {
    for (const p of profiles) {
      const journey = illustrativeJourney(p);
      const reveal = renderToStaticMarkup(<ProfileReveal journey={journey} />);
      const loading = renderToStaticMarkup(
        <PersonalizationLoading journey={journey} reducedMotion />,
      );
      for (const label of selectedProfileLabels(p)) {
        expect(reveal).toContain(label);
      }
      for (const other of profiles.filter((q) => q !== p))
        for (const label of [...other.preferredMoods, ...other.preferredThemes])
          expect(reveal).not.toContain(`>${label}<`);
      expect(loading).toContain("motion-still");
      expect(journey.extraMinutes).toBe(p.preferredExtraTime);
    }
  });
  test("multiple selections retained; empty categories add no selected alternatives", () => {
    const p = {
      ...profiles[0],
      preferredMoods: ["Peaceful", "Curious"] as const,
    };
    expect(selectedProfileLabels({ ...p, preferredMoods: [...p.preferredMoods] })).toContain(
      "Curious",
    );
    expect(
      selectedProfileLabels({
        ...profiles[0],
        preferredMoods: [],
        preferredThemes: [],
        drivingPriorities: [],
      }),
    ).toEqual(["Up to 30 min"]);
  });
  test("diagram explains A direct to C versus orange A via B to C without real-world evidence claims", () => {
    for (const p of profiles) {
      const j = illustrativeJourney(p),
        html = renderToStaticMarkup(<ScenicIllustration journey={j} />);
      expect(html).toContain("A, Start, to C, Destination");
      expect(html).toContain("orange Scenik route goes via B");
      expect(html).toContain(j.detourPlace);
      expect(j).not.toHaveProperty("scenicScore");
      expect(j).not.toHaveProperty("fastestMinutes");
    }
  });
});
describe("subscription plan presentation", () => {
  const monthly = { priceString: "£4.99", price: 4.99, currencyCode: "GBP" },
    annual = { priceString: "£49.99", price: 49.99, currencyCode: "GBP" };
  test("truthful saving requires matching available currencies and positive prices", () => {
    expect(annualSavingPercent(monthly, annual)).toBe(16);
    expect(annualSavingPercent(monthly, { ...annual, currencyCode: "USD" })).toBeNull();
    expect(annualSavingPercent(undefined, annual)).toBeNull();
    expect(annualSavingPercent({ ...monthly, price: 0 }, annual)).toBeNull();
    expect(annualSavingPercent(monthly, { ...annual, price: 100 })).toBeNull();
  });
  test("both plans show store strings, selection, no repeated benefits and no invented trial", () => {
    const html = renderToStaticMarkup(
      <PlanChoices
        selected="annual"
        onChange={() => {}}
        monthly={{ ...monthly, priceString: "€5,99" }}
        annual={{ ...annual, priceString: "€59,99" }}
      />,
    );
    expect(html).toContain("€5,99");
    expect(html).toContain("€59,99");
    expect(html).toMatch(/checked="" value="annual"/);
    expect(html).not.toContain("Unlimited");
    expect(html).not.toContain("free trial");
    const missing = renderToStaticMarkup(<PlanChoices selected="monthly" onChange={() => {}} />);
    expect(missing).toContain("Price unavailable");
    expect(missing).not.toContain("£");
    expect(missing).not.toContain("Save");
  });
});
