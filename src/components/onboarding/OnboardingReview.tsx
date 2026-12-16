import { useState } from "react";
import { OnboardingFlow } from "./OnboardingExperience";
import { ONBOARDING_REVIEW_PROFILES } from "@/lib/onboarding-review-profiles";
import type { OnboardingScreen } from "@/lib/onboarding-experience";
import { PlanChoices, type Plan } from "@/components/subscription/PlanChoices";
import { Button } from "@/components/ui/button";

const screens = [
  "extra_time",
  "profile_building",
  "ready",
  "unlock_preview",
  "choose_plan",
] as const;
/** Development-only, uses actual presentation components; no purchase or auth action. */
export function OnboardingReview() {
  const [screen, setScreen] = useState<(typeof screens)[number]>("extra_time");
  const [profile, setProfile] = useState<"A" | "B" | "C">("A");
  const [billing, setBilling] = useState<Plan>("monthly");
  return (
    <>
      <aside className="review-controls">
        <strong>LOCAL REVIEW · synthetic store prices</strong>
        <label>
          Screen
          <select value={screen} onChange={(e) => setScreen(e.target.value as typeof screen)}>
            {screens.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Profile
          <select value={profile} onChange={(e) => setProfile(e.target.value as typeof profile)}>
            {Object.keys(ONBOARDING_REVIEW_PROFILES).map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      </aside>
      {screen === "choose_plan" ? (
        <main className="subscription-screen">
          <header className="subscription-chrome">
            Scenik <span>Not now</span>
          </header>
          <section className="subscription-content">
            <header className="subscription-heading">
              <p className="onboarding-eyebrow">Your next chapter</p>
              <h1>Choose your Scenik plan</h1>
              <p>A little more journey. Your choice of plan.</p>
            </header>
            <PlanChoices
              selected={billing}
              onChange={setBilling}
              monthly={{ priceString: "£4.99", price: 4.99, currencyCode: "GBP" }}
              annual={{ priceString: "£49.99", price: 49.99, currencyCode: "GBP" }}
            />
            <div className="subscription-purchase">
              <p>
                Billed {billing === "monthly" ? "£4.99 per month" : "£49.99 per year"}.
                Automatically renews until you cancel in Settings › Apple ID › Subscriptions.
              </p>
              <Button size="lg" disabled>
                Subscribe — {billing === "monthly" ? "£4.99 / month" : "£49.99 / year"}
              </Button>
            </div>
            <footer className="subscription-legal">
              <p>
                Payment is charged to your Apple ID. Cancel in Settings › Apple ID › Subscriptions
                at least 24 hours before renewal. Access continues to the end of the billing period.
              </p>
              <Button variant="ghost" disabled>
                Restore Purchases
              </Button>
              <nav aria-label="Subscription terms">
                <a href="/terms">Terms</a>
                <a href="/privacy">Privacy</a>
                <a href="/refund">Refunds</a>
              </nav>
              <p>By subscribing you agree to the terms above.</p>
            </footer>
          </section>
        </main>
      ) : (
        <OnboardingFlow
          key={`${screen}:${profile}`}
          mode="preview"
          returning={false}
          replay={false}
          review={{
            screen: screen as OnboardingScreen,
            preferences: ONBOARDING_REVIEW_PROFILES[profile],
          }}
        />
      )}
    </>
  );
}
