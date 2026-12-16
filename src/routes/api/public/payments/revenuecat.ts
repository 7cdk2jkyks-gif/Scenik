import { createFileRoute } from "@tanstack/react-router";
import {
  revenueCatPermanentUserExists,
  trustedRevenueCatEvent,
} from "@/lib/revenuecat-webhook.server";

import { parseTransfer, localOwners, readOwnership } from "@/lib/revenuecat-transfer.server";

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

        try {
          const transfer = parseTransfer(payload);
          const event = trustedRevenueCatEvent(payload);
          if (!transfer && !event) return Response.json({ received: true, applied: false });
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const permanentUser = async (id: string) => {
            const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
            return revenueCatPermanentUserExists(data.user, error);
          };
          if (transfer) {
            const { data: complete, error } = await supabaseAdmin.rpc(
              "receive_revenuecat_transfer",
              { p_id: transfer.id, p_at: transfer.at, p_from: transfer.from, p_to: transfer.to },
            );
            if (error) throw error;
            if (complete) return Response.json({ received: true, applied: false });
          }
          const { data: clock, error: clockError } = await supabaseAdmin
            .from("revenuecat_reconciliation_clock")
            .select("revision")
            .eq("singleton", true)
            .single();
          if (clockError || !clock) throw Error("Reconciliation unavailable");
          if (transfer) {
            const owners = localOwners(transfer);
            const { data: rows, error } = owners.length
              ? await supabaseAdmin
                  .from("subscriptions")
                  .select("store_transaction_id,user_id,product_id")
                  .eq("provider", "apple")
                  .eq("environment", "live")
                  .in("user_id", owners)
                  .limit(21)
              : { data: [], error: null };
            if (error || !rows || rows.length > 20) throw Error("Reconciliation unavailable");
            const started = Date.now();
            const evidence = [];
            for (const row of rows) {
              if (Date.now() - started > 20000) throw Error("Reconciliation deadline");
              if (!row.store_transaction_id) throw Error("Missing transaction identity");
              evidence.push(
                await readOwnership(
                  { ...row, store_transaction_id: row.store_transaction_id },
                  permanentUser,
                ),
              );
            }
            const result = await supabaseAdmin.rpc("apply_revenuecat_transfer", {
              p_id: transfer.id,
              p_revision: clock.revision,
              p_evidence: evidence,
            });
            if (result.error) throw result.error;
            return Response.json({ received: true, applied: result.data === true });
          }
          if (!event) throw Error("Invalid event");
          const evidence = await readOwnership(
            {
              store_transaction_id: event.transactionId,
              user_id: event.userId,
              product_id: event.productId,
            },
            permanentUser,
          );
          // Current provider ownership wins over historical event identity; never use aliases.
          // An unbound destination revokes an existing row but cannot create a new entitlement.
          const { data: current, error: readError } = await supabaseAdmin
            .from("subscriptions")
            .select("user_id")
            .eq("provider", "apple")
            .eq("store_transaction_id", event.transactionId)
            .maybeSingle();
          if (readError) throw readError;
          const owner = evidence.owner ?? current?.user_id;
          if (!owner) return Response.json({ received: true, applied: false });
          const result = await supabaseAdmin.rpc("apply_revenuecat_verified_event", {
            p_revision: clock.revision,
            p_event: {
              ...event,
              userId: owner,
              status: evidence.status,
              periodEnd: evidence.end,
              observedAt: evidence.observed_at,
            },
          });
          if (result.error) throw result.error;
          return Response.json({ received: true, applied: result.data === true });
        } catch {
          return new Response("Webhook unavailable", { status: 503 });
        }
      },
    },
  },
});
