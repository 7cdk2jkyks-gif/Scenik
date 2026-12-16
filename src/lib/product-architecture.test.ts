import { describe, expect, test } from "bun:test";

import {
  ILLUSTRATIVE_DEMO_JOURNEY,
  JOURNEY_SKETCH_STAGE_COPY,
  demoJourneySchema,
  nextJourneySketchStage,
} from "./journey-sketch";
import {
  sanitizeOnboardingAnalytics,
  mayPromiseSevenDayTrial,
  nextPremiumActivationState,
  paywallStateSchema,
} from "./premium-conversion";
import { authoritativeProductEntitlement } from "./product-entitlement.server";
import { productFeatureAllowed } from "./product-policy";

const USER = "11111111-1111-4111-8111-111111111111";
const base = {
  user_id: USER,
  provider: "apple",
  environment: "live",
  status: "active",
  product_id: "com.GoScenik.premium.monthly",
  entitlement_id: "premium",
  current_period_end: "2030-01-01T00:00:00Z",
};

describe("product architecture", () => {
  test("maps only server-authoritative subscription records to product entitlement", () => {
    expect(
      authoritativeProductEntitlement({ records: [base], verifiedUserId: USER, production: true }),
    ).toEqual({ access: "premium", trialClassification: "unknown" });
    expect(
      authoritativeProductEntitlement({
        records: [{ ...base, status: "trialing" }],
        verifiedUserId: USER,
        production: true,
      }),
    ).toEqual({ access: "premium_trial", trialClassification: "authoritative_trial" });
    expect(
      authoritativeProductEntitlement({
        records: [{ ...base, environment: "sandbox" }],
        verifiedUserId: USER,
        production: true,
      }).access,
    ).toBe("non_subscriber");
    expect(
      authoritativeProductEntitlement({
        records: [{ ...base, user_id: "22222222-2222-4222-8222-222222222222" }],
        verifiedUserId: USER,
        production: true,
      }).access,
    ).toBe("non_subscriber");
  });

  test("keeps provider-heavy, narration, multi-stop and new saves Premium-only", () => {
    for (const feature of [
      "live_route_generation",
      "scenic_narration",
      "multi_stop",
      "save_new_journey",
      "redrive_saved_journey",
    ] as const) {
      expect(productFeatureAllowed("non_subscriber", feature)).toBe(false);
      expect(productFeatureAllowed("premium_trial", feature)).toBe(true);
      expect(productFeatureAllowed("premium", feature)).toBe(true);
    }
    expect(productFeatureAllowed("non_subscriber", "view_existing_saved_journey")).toBe(true);
    expect(productFeatureAllowed("non_subscriber", "preview_narration_demo")).toBe(true);
  });

  test("validates the static illustrative demo and deterministic sketch progression", () => {
    expect(demoJourneySchema.safeParse(ILLUSTRATIVE_DEMO_JOURNEY).success).toBe(true);
    expect(nextJourneySketchStage("fastest_route")).toBe("looking_beyond");
    expect(nextJourneySketchStage("shaping_journey")).toBe("complete");
    expect(nextJourneySketchStage("complete")).toBe("complete");
    expect(Object.values(JOURNEY_SKETCH_STAGE_COPY)).toEqual([
      "Fastest route",
      "Scenik looks beyond it…",
      "Finding places worth passing…",
      "Your Scenik route",
      "Your journey is ready.",
    ]);
    expect(Object.values(JOURNEY_SKETCH_STAGE_COPY).join(" ")).not.toContain("%");
  });

  test("requires StoreKit/RevenueCat metadata and never invents a price or trial", () => {
    expect(mayPromiseSevenDayTrial({ eligibility: "eligible", verifiedDurationDays: 7 })).toBe(
      true,
    );
    expect(mayPromiseSevenDayTrial({ eligibility: "eligible", verifiedDurationDays: null })).toBe(
      false,
    );
    expect(mayPromiseSevenDayTrial({ eligibility: "unknown", verifiedDurationDays: 7 })).toBe(
      false,
    );
    expect(
      paywallStateSchema.safeParse({
        plans: [
          {
            id: "monthly",
            productIdentifier: "monthly.example",
            localizedPrice: null,
            trialEligibility: "unknown",
            trialDurationDays: null,
            metadataSource: "unavailable",
          },
          {
            id: "annual",
            productIdentifier: "annual.example",
            localizedPrice: null,
            trialEligibility: "unknown",
            trialDurationDays: null,
            metadataSource: "unavailable",
          },
        ],
        selectedPlan: null,
        purchaseState: "idle",
        restoreState: "idle",
      }).success,
    ).toBe(true);
    expect(
      paywallStateSchema.safeParse({
        plans: [
          {
            id: "monthly",
            productIdentifier: "monthly.example",
            localizedPrice: "£4.99",
            trialEligibility: "eligible",
            trialDurationDays: 7,
            metadataSource: "unavailable",
          },
          {
            id: "monthly",
            productIdentifier: "monthly.example",
            localizedPrice: null,
            trialEligibility: "unknown",
            trialDurationDays: null,
            metadataSource: "unavailable",
          },
        ],
        selectedPlan: null,
        purchaseState: "idle",
        restoreState: "idle",
      }).success,
    ).toBe(false);
  });

  test("models server activation after store completion", () => {
    let state = nextPremiumActivationState({ current: "idle", event: "store_completed" });
    state = nextPremiumActivationState({ current: state, event: "poll_started" });
    expect(state).toBe("activation_pending");
    expect(nextPremiumActivationState({ current: state, event: "server_authorized" })).toBe(
      "premium_authorized",
    );
    expect(nextPremiumActivationState({ current: state, event: "timed_out" })).toBe(
      "activation_timeout",
    );
  });

  test("analytics contract drops coordinates, identifiers and raw answers", () => {
    expect(
      sanitizeOnboardingAnalytics({
        step: 2,
        plan: "annual",
        latitude: 51.5,
        userId: USER,
        preferredMood: "Peaceful",
      }),
    ).toBeUndefined();
    expect(sanitizeOnboardingAnalytics({ step: 2, plan: "annual" })).toEqual({
      step: 2,
      plan: "annual",
    });
  });
});
