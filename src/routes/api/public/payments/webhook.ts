import { createFileRoute } from "@tanstack/react-router";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { verifyWebhook, type PaddleEnv } from "@/lib/paddle.server";
import { serverCapture } from "@/lib/analytics/server";
import { AnalyticsEvent } from "@/lib/analytics/events";
import {
  executePaddleSubscriptionCreatedWebhook,
  type PaddleProviderSubscription,
} from "@/lib/paddle-subscription-persistence.server";
import { executePaddleWebhookRequest } from "@/lib/paddle-webhook-handler.server";

let _supabase: SupabaseClient<Database> | null = null;
type PaddleWebhookSubscription = PaddleProviderSubscription & {
  cancellationReason?: string;
  cancelReason?: string;
  billingDetails?: { address?: { countryCode?: string } };
  address?: { countryCode?: string };
};
function getSupabase() {
  if (!_supabase) {
    _supabase = createClient<Database>(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }
  return _supabase;
}

function billingPeriodFromPriceId(priceId?: string): "monthly" | "annual" | "unknown" {
  if (!priceId) return "unknown";
  if (priceId.includes("annual")) return "annual";
  if (priceId.includes("monthly")) return "monthly";
  return "unknown";
}

async function handleSubscriptionCreated(data: unknown, env: PaddleEnv) {
  const value = data as PaddleWebhookSubscription;
  await executePaddleSubscriptionCreatedWebhook(value, env, {
    userExists: async (userId) => {
      const { data: user, error } = await getSupabase().auth.admin.getUserById(userId);
      return !error && !!user.user;
    },
    upsert: async (row) => {
      const { error } = await getSupabase()
        .from("subscriptions")
        .upsert(row, { onConflict: "paddle_subscription_id" });
      if (error) throw error;
    },
    afterPersist: async (persisted) => {
      const billing = billingPeriodFromPriceId(persisted.price_id);
      const isTrial = persisted.status === "trialing";
      await serverCapture(
        isTrial
          ? AnalyticsEvent.PremiumTrialStarted
          : AnalyticsEvent.PremiumSubscriptionCreatedWebhook,
        persisted.user_id,
        {
          plan: persisted.product_id,
          price_id: persisted.price_id,
          billing_period: billing,
          status: persisted.status,
          environment: env,
          paddle_subscription_id: persisted.paddle_subscription_id,
          country: value.billingDetails?.address?.countryCode ?? value.address?.countryCode ?? null,
        },
      );
    },
  });
}

async function handleSubscriptionUpdated(data: unknown, env: PaddleEnv) {
  const { id, status, currentBillingPeriod, scheduledChange } = data as PaddleWebhookSubscription;
  if (!id || !status) return;
  await getSupabase()
    .from("subscriptions")
    .update({
      status,
      current_period_start: currentBillingPeriod?.startsAt,
      current_period_end: currentBillingPeriod?.endsAt,
      cancel_at_period_end: scheduledChange?.action === "cancel",
      updated_at: new Date().toISOString(),
    })
    .eq("paddle_subscription_id", id)
    .eq("environment", env);

  // Look up userId for the distinct ID.
  const { data: sub } = await getSupabase()
    .from("subscriptions")
    .select("user_id")
    .eq("paddle_subscription_id", id)
    .maybeSingle();
  if (sub?.user_id) {
    await serverCapture(AnalyticsEvent.PremiumSubscriptionUpdatedWebhook, sub.user_id, {
      status,
      cancel_at_period_end: scheduledChange?.action === "cancel",
      environment: env,
      paddle_subscription_id: id,
    });
  }
}

async function handleSubscriptionCanceled(data: unknown, env: PaddleEnv) {
  const value = data as PaddleWebhookSubscription;
  if (!value.id) return;
  const { data: sub } = await getSupabase()
    .from("subscriptions")
    .select("user_id,price_id")
    .eq("paddle_subscription_id", value.id)
    .maybeSingle();

  await getSupabase()
    .from("subscriptions")
    .update({ status: "canceled", updated_at: new Date().toISOString() })
    .eq("paddle_subscription_id", value.id)
    .eq("environment", env);

  if (sub?.user_id) {
    await serverCapture(AnalyticsEvent.PremiumSubscriptionCanceledWebhook, sub.user_id, {
      environment: env,
      billing_period: billingPeriodFromPriceId(sub.price_id ?? undefined),
      cancellation_reason: value.cancellationReason ?? value.cancelReason ?? null,
      paddle_subscription_id: value.id,
    });
  }
}

export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          await executePaddleWebhookRequest(request, {
            verify: verifyWebhook,
            subscriptionCreated: handleSubscriptionCreated,
            subscriptionUpdated: handleSubscriptionUpdated,
            subscriptionCanceled: handleSubscriptionCanceled,
          });
          return Response.json({ received: true });
        } catch (e) {
          console.error("Webhook error:", e);
          return new Response("Webhook error", { status: 400 });
        }
      },
    },
  },
});
