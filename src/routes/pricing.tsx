import { IntroductoryNotNow } from "@/components/IntroductoryJourney";
import {
  readSurpriseContinuation,
  armSurpriseContinuation,
  postponeSurpriseContinuation,
} from "@/lib/planner-continuation";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loader2, ExternalLink } from "lucide-react";
import { PlanChoices } from "@/components/subscription/PlanChoices";
import { Logo } from "@/components/Logo";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";
import { useSubscription } from "@/hooks/useSubscription";
import { useRCOffering, useRCStoreState } from "@/hooks/useRevenueCat";
import { usePaddleCheckout } from "@/hooks/usePaddleCheckout";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelMySubscription,
  getCustomerPortalUrl,
  resumeMySubscription,
  getPaddleCheckoutBinding,
} from "@/lib/payments.functions";
import { getPaddleEnvironment } from "@/lib/paddle";
import { toast } from "sonner";
import { capture } from "@/lib/analytics/client";
import { AnalyticsEvent } from "@/lib/analytics/events";
import { isNativePlatform, getPlatform } from "@/lib/native";
import {
  APPLE_MANAGE_SUBSCRIPTIONS_URL,
  getRevenueCatTrialEligibility,
  purchaseRevenueCatPlan,
  restoreRevenueCatPurchases,
  waitForServerPremium,
  type RevenueCatTransactionResult,
} from "@/lib/revenuecat";
import { getPublicOrigin } from "@/lib/native";
import { mayPromiseSevenDayTrial } from "@/lib/premium-conversion";
import { revenueCatTrialEligibilityQueryKey } from "@/lib/revenuecat-client-gate";
import {
  armPlannerContinuation,
  readPlannerContinuation,
  postponePlannerContinuation,
} from "@/lib/planner-continuation";

export const Route = createFileRoute("/pricing")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { from?: "planner" | "surprise"; checkout?: "success" } => ({
    from: search.from === "planner" || search.from === "surprise" ? search.from : undefined,
    checkout: search.checkout === "success" ? "success" : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Unlock Scenik — scenic journeys without limits" },
      {
        name: "description",
        content:
          "Unlock Scenik for unlimited journeys, every mood and theme, Scenic Narration, and multi-stop planning.",
      },
    ],
  }),
  component: PricingPage,
});

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function showNativeTransactionError(outcome: RevenueCatTransactionResult): void {
  const message =
    outcome.status === "busy"
      ? "Another subscription action is already in progress."
      : outcome.status === "identity_error"
        ? "We couldn’t verify the subscription account. Please sign in again and retry."
        : outcome.status === "offering_error"
          ? "The App Store subscription products are unavailable or incorrectly configured."
          : "Subscriptions are temporarily unavailable. Please try again later.";
  toast.error(message);
}

function PricingPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [userEmail, setUserEmail] = useState<string | undefined>();
  const [userId, setUserId] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);
  const sub = useSubscription();
  const { openCheckout, loading } = usePaddleCheckout();
  const portalFn = useServerFn(getCustomerPortalUrl);
  const cancelFn = useServerFn(cancelMySubscription);
  const resumeFn = useServerFn(resumeMySubscription);
  const checkoutBindingFn = useServerFn(getPaddleCheckoutBinding);
  const qc = useQueryClient();
  const [portalLoading, setPortalLoading] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [purchaseLoading, setPurchaseLoading] = useState(false);
  const [billing, setBilling] = useState<"monthly" | "annual">("monthly");
  const [justActivated, setJustActivated] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const u = data.user;
      const realUser = !!u && !(u as { is_anonymous?: boolean }).is_anonymous;
      setUserEmail(realUser ? (u!.email ?? undefined) : undefined);
      setUserId(realUser ? u!.id : null);
      setAuthed(realUser);
    });
  }, []);

  const native = isNativePlatform();
  const rcOffering = useRCOffering();
  const rcStore = useRCStoreState(userId);
  const trialEligibility = useQuery({
    queryKey: revenueCatTrialEligibilityQueryKey(userId),
    queryFn: () => getRevenueCatTrialEligibility(userId!),
    enabled: native && !!userId,
    staleTime: 60_000,
  });
  const isPremium = sub.data?.isPremium ?? false;
  const surpriseContext =
    search.from === "surprise" && !!userId && !!readSurpriseContinuation(userId);
  const continuationPath = surpriseContext ? ("/surprise" as const) : ("/plan" as const);
  const plannerContext = search.from === "planner" && !!userId && !!readPlannerContinuation(userId);

  useEffect(() => {
    if (
      (!plannerContext && !surpriseContext) ||
      !userId ||
      (!isPremium && search.checkout !== "success")
    )
      return;
    let cancelled = false;
    // A checkout URL or StoreKit outcome is not authority. Read the server again
    // and confirm the same signed-in owner before arming the one-use intent.
    void (async () => {
      const activation = await waitForServerPremium({
        readAuthoritativePremium: async () => {
          if (cancelled) return false;
          const fresh = await sub.refetch();
          return !fresh.error && fresh.data?.isPremium === true;
        },
      });
      const { data } = await supabase.auth.getUser();
      if (
        !cancelled &&
        activation === "active" &&
        data.user?.id === userId &&
        (surpriseContext ? armSurpriseContinuation(userId) : armPlannerContinuation(userId))
      ) {
        void navigate({ to: continuationPath });
      }
    })().catch(() => {
      /* Keep the draft and offer Restore Purchases on failure. */
    });
    return () => {
      cancelled = true;
    };
    // Refetch is a query method; only owner, context and authority transitions restart this check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    plannerContext,
    surpriseContext,
    continuationPath,
    userId,
    isPremium,
    search.checkout,
    navigate,
  ]);
  const isNativePremium = native && isPremium && sub.data?.accessSubscription?.provider === "apple";
  const priceId = billing === "monthly" ? "scenik_premium_monthly_v2" : "scenik_premium_annual_v2";

  // Native pricing is shown only from validated StoreKit metadata. Web Paddle
  // pricing remains unchanged.
  const rcPkg = billing === "monthly" ? rcOffering.data?.monthly : rcOffering.data?.annual;
  const selectedTrialEligibility = trialEligibility.data?.[billing] ?? "unknown";
  const trialEligible =
    native &&
    mayPromiseSevenDayTrial({
      eligibility: selectedTrialEligibility,
      verifiedDurationDays: rcPkg?.trialDurationDays ?? null,
    });

  useEffect(() => {
    capture(AnalyticsEvent.PaywallViewed, { source: "pricing" });
  }, []);
  const priceLabel = native
    ? (rcPkg?.priceString ?? "Price unavailable")
    : billing === "monthly"
      ? "£4.99"
      : "£49.99";
  const periodLabel = billing === "monthly" ? "/ month" : "/ year";
  const renewalCopy = native
    ? rcPkg
      ? trialEligible
        ? `£0 today. Automatically renews at ${priceLabel} per ${billing === "monthly" ? "month" : "year"} after 7 days unless cancelled.`
        : `Billed ${priceLabel} per ${billing === "monthly" ? "month" : "year"}. Automatically renews until you cancel in Settings › Apple ID › Subscriptions.`
      : "App Store pricing is currently unavailable. No purchase can be started."
    : billing === "monthly"
      ? "Billed £4.99 every month. Automatically renews until you cancel."
      : "Billed £49.99 every year. Automatically renews until you cancel.";

  async function handleUpgrade() {
    if (!authed || !userId) {
      navigate({ to: "/auth" });
      return;
    }
    // App Store & Google Play policy: digital subscriptions inside a native
    // app must go through StoreKit / Play Billing. Route native purchases
    // through RevenueCat instead of Paddle.
    if (native) {
      capture(AnalyticsEvent.PlanSelected, { plan: billing });
      if (trialEligible)
        capture(AnalyticsEvent.TrialPurchaseStarted, {
          plan: billing,
          platform: getPlatform(),
        });
      capture(AnalyticsEvent.PremiumCheckoutOpened, {
        price_id: priceId,
        billing_period: billing,
        plan: "scenik_premium",
        source: "pricing_page_native",
        platform: getPlatform(),
      });

      setPurchaseLoading(true);
      try {
        const outcome = await purchaseRevenueCatPlan(userId, billing);
        if (outcome.status === "cancelled") return;
        if (outcome.status === "pending") {
          toast.message(
            "Payment is pending approval. Scenik will activate after Apple confirms it.",
          );
          return;
        }
        if (outcome.status !== "store_completed") {
          showNativeTransactionError(outcome);
          return;
        }
        capture(AnalyticsEvent.StoreTransactionCompleted, {
          plan: billing,
          platform: getPlatform(),
        });
        toast.message("Activating Scenik…");
        const activation = await waitForServerPremium({
          readAuthoritativePremium: async () => {
            const refreshed = await sub.refetch();
            return refreshed.data?.isPremium === true;
          },
        });
        await qc.invalidateQueries({ queryKey: ["subscription"] });
        if (activation === "active") {
          capture(AnalyticsEvent.PremiumServerActivated, {
            plan: billing,
            platform: getPlatform(),
          });
          toast.success("Welcome to Scenik. The road just opened up.");
          if (!plannerContext && !surpriseContext) setJustActivated(true);
        } else {
          capture(AnalyticsEvent.ActivationTimeout, {
            plan: billing,
            platform: getPlatform(),
          });
          toast.message(
            "Your purchase completed, but Scenik is still activating. You can safely try Restore Purchases shortly.",
          );
        }
        return;
      } catch {
        toast.error("Subscriptions aren’t available in this test build yet.");
        return;
      } finally {
        setPurchaseLoading(false);
      }
    }
    capture(AnalyticsEvent.PremiumCheckoutOpened, {
      price_id: priceId,
      billing_period: billing,
      plan: "scenik_premium",
      source: "pricing_page",
    });

    try {
      const ownership = await checkoutBindingFn({ data: {} });
      await openCheckout({
        priceId,
        customerEmail: userEmail,
        customData: ownership,
        successUrl: `${getPublicOrigin()}/pricing?checkout=success${surpriseContext ? "&from=surprise" : plannerContext ? "&from=planner" : ""}`,
      });
    } catch (e: unknown) {
      capture(AnalyticsEvent.PremiumCheckoutError, {
        error_code: "CHECKOUT_OPEN_FAILED",
        billing_period: billing,
      });
      toast.error(errorMessage(e, "Checkout failed to open"));
    }
  }

  async function handleRestore() {
    if (!authed || !userId) {
      navigate({ to: "/auth" });
      return;
    }
    setRestoreLoading(true);
    try {
      if (native) {
        const outcome = await restoreRevenueCatPurchases(userId);
        if (outcome.status === "cancelled") return;
        if (outcome.status === "pending") {
          toast.message("The restored purchase is still pending approval.");
          return;
        }
        if (outcome.status !== "store_completed") {
          showNativeTransactionError(outcome);
          return;
        }
        toast.message("Checking your Scenik access…");
        const activation = await waitForServerPremium({
          readAuthoritativePremium: async () => {
            const refreshed = await sub.refetch();
            return refreshed.data?.isPremium === true;
          },
        });
        if (activation === "active") toast.success("Scenik restored.");
        else toast.message("No server-verified Scenik subscription is active on this account yet.");
        return;
      }
      await qc.invalidateQueries({ queryKey: ["subscription"] });
      await qc.invalidateQueries({ queryKey: ["usage"] });
      const refreshed = await sub.refetch();
      const found = refreshed.data?.isPremium === true;
      capture(AnalyticsEvent.PremiumSubscriptionRestored, { found });
      if (found) toast.success("Scenik restored.");
      else toast.message("No active Scenik subscription found on this account.");
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Could not refresh subscription status"));
    } finally {
      setRestoreLoading(false);
    }
  }

  async function openPortal() {
    // Apple/Google policy: manage subs from the OS store, not a web portal.
    if (isNativePremium || (native && !sub.data?.subscription)) {
      const url = rcStore.data?.managementURL ?? APPLE_MANAGE_SUBSCRIPTIONS_URL;
      window.open(url, "_blank");
      return;
    }
    setPortalLoading(true);
    try {
      const url = await portalFn({
        data: { environment: getPaddleEnvironment() },
      });
      window.open(url, "_blank");
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Could not open portal"));
    } finally {
      setPortalLoading(false);
    }
  }

  async function handleDowngrade() {
    if (
      !confirm(
        "Cancel your Scenik subscription? You'll keep access until the end of your current billing period.",
      )
    )
      return;
    setCancelLoading(true);
    try {
      await cancelFn({ data: { environment: getPaddleEnvironment() } });
      await qc.invalidateQueries({ queryKey: ["subscription"] });
      capture(AnalyticsEvent.PremiumSubscriptionCanceled, {
        plan: "scenik_premium",
        source: "pricing_page",
      });
      toast.success("Subscription canceled. Scenik remains available until the end of the period.");
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Could not cancel subscription"));
    } finally {
      setCancelLoading(false);
    }
  }

  async function handleResume() {
    setResumeLoading(true);
    try {
      await resumeFn({ data: { environment: getPaddleEnvironment() } });
      await qc.invalidateQueries({ queryKey: ["subscription"] });
      capture(AnalyticsEvent.PremiumSubscriptionResumed, {
        plan: "scenik_premium",
      });
      toast.success("Your Scenik subscription will continue.");
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Could not resume subscription"));
    } finally {
      setResumeLoading(false);
    }
  }

  if (justActivated) {
    return (
      <main className="app-screen flex min-h-screen items-center justify-center px-4 py-12 text-center">
        <Card className="w-full max-w-xl border-primary/30 p-8 shadow-stamp sm:p-12">
          <Logo className="mx-auto h-10 w-10 text-primary" />
          <h1 className="mt-6 font-serif text-4xl font-semibold text-ink">Welcome to Scenik.</h1>
          <p className="mt-3 font-serif text-2xl italic text-primary">The road just opened up.</p>
          <Button className="mt-8 w-full shadow-stamp" onClick={() => navigate({ to: "/plan" })}>
            Plan my first journey
          </Button>
        </Card>
      </main>
    );
  }

  return (
    <main className="subscription-screen">
      <header className="subscription-chrome">
        <Link to="/" aria-label="Scenik home">
          <Logo className="h-7 w-7 text-primary" />
        </Link>
        <IntroductoryNotNow
          onPostpone={() => {
            if (userId) {
              postponePlannerContinuation(userId);
              postponeSurpriseContinuation(userId);
            }
          }}
          onLater={() =>
            void navigate({ to: surpriseContext ? "/surprise" : plannerContext ? "/plan" : "/" })
          }
        />
      </header>
      <section className="subscription-content">
        <header className="subscription-heading">
          <p className="onboarding-eyebrow">
            {plannerContext || surpriseContext
              ? "Your journey is ready to create"
              : "Your next chapter"}
          </p>
          <h1>{isPremium ? "Your Scenik subscription" : "Choose your Scenik plan"}</h1>
          <p>
            {isPremium
              ? "Your subscription is active."
              : trialEligible
                ? "Try Scenik free for 7 days."
                : "A little more journey. Your choice of plan."}
          </p>
        </header>
        {isPremium ? (
          <div className="subscription-management">
            {sub.data?.subscription?.cancel_at_period_end && (
              <p>
                Cancellation scheduled
                {sub.data.subscription.current_period_end
                  ? ` for ${new Date(sub.data.subscription.current_period_end).toLocaleDateString()}`
                  : " at period end"}
                .
              </p>
            )}
            <Button onClick={openPortal} disabled={portalLoading}>
              <ExternalLink aria-hidden="true" />
              {isNativePremium ? "Manage in App Store" : "Manage subscription"}
            </Button>
            {!isNativePremium &&
              (sub.data?.subscription?.cancel_at_period_end ? (
                <Button variant="outline" onClick={handleResume} disabled={resumeLoading}>
                  Resume subscription
                </Button>
              ) : (
                <Button variant="outline" onClick={handleDowngrade} disabled={cancelLoading}>
                  Cancel subscription
                </Button>
              ))}
          </div>
        ) : (
          <>
            <PlanChoices
              selected={billing}
              onChange={setBilling}
              disabled={loading || purchaseLoading}
              monthly={
                native
                  ? rcOffering.data?.monthly
                  : { priceString: "£4.99", price: 4.99, currencyCode: "GBP" }
              }
              annual={
                native
                  ? rcOffering.data?.annual
                  : { priceString: "£49.99", price: 49.99, currencyCode: "GBP" }
              }
            />
            <div className="subscription-purchase">
              <p id="subscription-renewal">{renewalCopy}</p>
              <Button
                size="lg"
                onClick={handleUpgrade}
                aria-describedby="subscription-renewal"
                disabled={
                  loading || purchaseLoading || (native && (!rcPkg || rcOffering.isFetching))
                }
              >
                {loading || purchaseLoading ? (
                  <Loader2 aria-hidden="true" className="animate-spin" />
                ) : null}
                {!authed
                  ? "Sign in to subscribe"
                  : native && !rcPkg
                    ? "App Store pricing unavailable"
                    : trialEligible
                      ? "Start my 7-day free trial"
                      : `Subscribe — ${priceLabel}${periodLabel}`}
              </Button>
            </div>
          </>
        )}
        <footer className="subscription-legal">
          <p>
            {native
              ? "Payment is charged to your Apple ID. Cancel in Settings › Apple ID › Subscriptions at least 24 hours before renewal. Access continues to the end of the billing period."
              : "Cancel any time in Manage subscription. Access continues to the end of the billing period. Payment is processed by Paddle; any applicable taxes are shown at checkout."}
          </p>
          <Button variant="ghost" onClick={handleRestore} disabled={restoreLoading}>
            {restoreLoading ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}Restore
            Purchases
          </Button>
          <nav aria-label="Subscription terms">
            <Link to="/terms">Terms</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/refund">Refunds</Link>
            {!native && (
              <a
                href="https://www.paddle.com/legal/checkout-buyer-terms"
                target="_blank"
                rel="noopener noreferrer"
              >
                Buyer Terms
              </a>
            )}
          </nav>
          <p>By subscribing you agree to the terms above.</p>
        </footer>
      </section>
    </main>
  );
}
