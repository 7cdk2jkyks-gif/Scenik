import { createFileRoute } from "@tanstack/react-router";
import {
  processTrustedRevenueCatEvent,
  trustedRevenueCatEvent,
} from "@/lib/revenuecat-webhook.server";

export const Route = createFileRoute("/api/public/payments/revenuecat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env.REVENUECAT_WEBHOOK_AUTH;
        if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`)
          return new Response("Unauthorized", { status: 401 });

        let payload: unknown;
        try {
          payload = await request.json();
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }

        const { parseOwnerTestingEvent, processOwnerTestingWebhook } =
          await import("@/lib/owner-testing.server");
        if (parseOwnerTestingEvent(payload)) {
          try {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const result = await processOwnerTestingWebhook({
              authorization: request.headers.get("authorization"),
              expected,
              payload,
              permanentUserExists: async (userId) => {
                const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
                if (error && error.status !== 404) throw error;
                return !error && !!data.user && !data.user.is_anonymous;
              },
              apply: async (grant) => {
                const { data, error } = await supabaseAdmin.rpc("apply_owner_testing_event", {
                  p_event_id: grant.eventId,
                  p_event_at: grant.eventAt,
                  p_user_id: grant.userId,
                  p_transaction_id: grant.transactionId,
                  p_kind: grant.kind,
                  p_purchased_at: grant.purchasedAt,
                  p_expires_at: grant.expiresAt,
                });
                if (error) throw error;
                return data === true;
              },
            });
            return Response.json(result);
          } catch {
            return new Response("Webhook unavailable", { status: 503 });
          }
        }

        const event = trustedRevenueCatEvent(payload);
        // RevenueCat retries non-2xx responses. Acknowledging an untrusted or
        // unsupported event without persisting it is the fail-closed contract.
        if (!event) return Response.json({ received: true, applied: false });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        try {
          const applied = await processTrustedRevenueCatEvent(event, {
            userExists: async (userId) => {
              const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
              return !error && !!data.user;
            },
            readCurrent: async (transactionId) => {
              const { data, error } = await supabaseAdmin
                .from("subscriptions")
                .select("status,revenuecat_event_id,revenuecat_event_at")
                .eq("provider", "apple")
                .eq("store_transaction_id", transactionId)
                .maybeSingle();
              if (error) throw error;
              if (!data?.revenuecat_event_id || !data.revenuecat_event_at) return null;
              return {
                eventId: data.revenuecat_event_id,
                eventAtMs: new Date(data.revenuecat_event_at).getTime(),
                status: data.status,
              };
            },
            apply: async (trusted) => {
              const { data, error } = await supabaseAdmin.rpc(
                "apply_revenuecat_subscription_event",
                {
                  p_event_id: trusted.eventId,
                  p_event_at: trusted.eventAt,
                  p_user_id: trusted.userId,
                  p_product_id: trusted.productId,
                  p_entitlement_id: trusted.entitlementId,
                  p_store_transaction_id: trusted.transactionId,
                  p_status: trusted.status,
                  p_current_period_start: trusted.periodStart,
                  p_current_period_end: trusted.periodEnd,
                  p_cancel_at_period_end: trusted.cancelAtPeriodEnd,
                  p_period_type: trusted.periodType,
                },
              );
              if (error) throw error;
              return data === true;
            },
          });
          return Response.json({ received: true, applied });
        } catch {
          return new Response("Webhook unavailable", { status: 503 });
        }
      },
    },
  },
});
