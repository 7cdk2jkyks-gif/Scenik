import { z } from "zod";

export const paywallPlanSchema = z
  .object({
    id: z.enum(["monthly", "annual"]),
    productIdentifier: z.string().min(1).max(200),
    localizedPrice: z.string().min(1).max(80).nullable(),
    trialEligibility: z.enum(["eligible", "ineligible", "unknown", "unavailable"]),
    trialDurationDays: z.number().int().positive().max(31).nullable(),
    metadataSource: z.enum(["storekit_revenuecat", "unavailable"]),
  })
  .strict();

export const paywallStateSchema = z
  .object({
    plans: z.array(paywallPlanSchema).length(2),
    selectedPlan: z.enum(["monthly", "annual"]).nullable(),
    purchaseState: z.enum([
      "idle",
      "loading",
      "pending",
      "completed",
      "activation_pending",
      "activation_timeout",
      "error",
    ]),
    restoreState: z.enum(["idle", "loading", "completed", "error"]),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = value.plans.map((plan) => plan.id);
    if (new Set(ids).size !== 2 || !ids.includes("monthly") || !ids.includes("annual")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Monthly and annual are required",
      });
    }
    for (const plan of value.plans) {
      if (
        plan.metadataSource === "unavailable" &&
        (plan.localizedPrice !== null ||
          plan.trialDurationDays !== null ||
          !["unknown", "unavailable"].includes(plan.trialEligibility))
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Unavailable metadata cannot imply price or trial eligibility",
        });
      }
    }
  });

export type PaywallState = z.infer<typeof paywallStateSchema>;

export function mayPromiseSevenDayTrial(input: {
  eligibility: "eligible" | "ineligible" | "unknown" | "unavailable";
  verifiedDurationDays: number | null;
}): boolean {
  return input.eligibility === "eligible" && input.verifiedDurationDays === 7;
}

export type PremiumActivationState =
  | "idle"
  | "store_transaction_completed"
  | "activation_pending"
  | "premium_authorized"
  | "activation_timeout"
  | "activation_error";

export function nextPremiumActivationState(input: {
  current: PremiumActivationState;
  event: "store_completed" | "poll_started" | "server_authorized" | "timed_out" | "failed";
}): PremiumActivationState {
  if (input.event === "store_completed" && input.current === "idle")
    return "store_transaction_completed";
  if (input.event === "poll_started" && input.current === "store_transaction_completed")
    return "activation_pending";
  if (input.current === "activation_pending" && input.event === "server_authorized")
    return "premium_authorized";
  if (input.current === "activation_pending" && input.event === "timed_out")
    return "activation_timeout";
  if (input.event === "failed") return "activation_error";
  return input.current;
}

export const ONBOARDING_ANALYTICS_EVENTS = [
  "onboarding_started",
  "onboarding_question_completed",
  "driving_profile_created",
  "demo_started",
  "demo_completed",
  "narration_preview_played",
  "signup_started",
  "signup_completed",
  "paywall_viewed",
  "plan_selected",
  "trial_purchase_started",
  "store_transaction_completed",
  "premium_server_activated",
  "activation_timeout",
  "first_premium_route_started",
  "first_premium_route_completed",
] as const;
export type OnboardingAnalyticsEvent = (typeof ONBOARDING_ANALYTICS_EVENTS)[number];

const analyticsMetadataSchema = z
  .object({
    step: z.number().int().min(0).max(20).optional(),
    plan: z.enum(["monthly", "annual"]).optional(),
    platform: z.enum(["ios", "android", "web"]).optional(),
    outcome: z.enum(["completed", "cancelled", "failed", "timed_out"]).optional(),
    source: z.enum(["onboarding", "settings", "pricing", "demo"]).optional(),
  })
  .strict();

export function sanitizeOnboardingAnalytics(
  metadata: unknown,
): z.infer<typeof analyticsMetadataSchema> | undefined {
  const parsed = analyticsMetadataSchema.safeParse(metadata);
  return parsed.success && Object.keys(parsed.data).length ? parsed.data : undefined;
}
