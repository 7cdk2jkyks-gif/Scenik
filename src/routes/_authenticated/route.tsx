import { reportRevenueCatSync } from "@/lib/revenuecat-sync-diagnostics";
import { readReturningOnboarding } from "@/lib/returning-onboarding";
import { getMyJourneyPreferences } from "@/lib/onboarding.functions";
import { AppPageHeader } from "@/components/AppPageHeader";
import { createFileRoute, Outlet, redirect, Link, useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

import { TermsGate } from "@/components/TermsGate";
import { AuthenticatedBottomNavigation } from "@/components/AuthenticatedBottomNavigation";
import { setVerifiedSensitiveCacheOwner } from "@/lib/offline-cache";
import { isNativePlatform } from "@/lib/native";
import { prepareAuthenticatedRouteEntry } from "@/lib/authenticated-route-entry";
import { nativeStorageDebug } from "@/lib/native-journey-storage";
import {
  classifyOAuthReturnError,
  restoreWebOAuthSession,
  webSessionOutcome,
} from "@/lib/web-auth";

const OAUTH_RESTORE_TIMEOUT_MS = 2_000;

function isOAuthReturn(): boolean {
  if (typeof window === "undefined") return false;
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return query.has("code") || query.has("error") || hash.has("access_token") || hash.has("error");
}

async function restoreBrowserOAuthSession() {
  console.log("[WebAuth] session restore started");
  const restored = await restoreWebOAuthSession(supabase.auth, OAUTH_RESTORE_TIMEOUT_MS);
  console.log("[WebAuth] session restore completed:", Boolean(restored.data.session));
  return restored;
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    nativeStorageDebug("plan_cta_path_entered");
    nativeStorageDebug("authenticated_guard_started");
    console.log("[WebAuth] /plan guard started");
    const oauthError =
      typeof window === "undefined" ? null : classifyOAuthReturnError(window.location.search);
    if (oauthError) {
      console.log("[WebAuth] OAuth provider returned a sanitized error state");
      throw redirect({ to: "/auth", search: { oauthError } });
    }
    const oauthReturn = isOAuthReturn();
    if (oauthReturn) console.log("[WebAuth] OAuth return detected");
    if (typeof window !== "undefined")
      console.log("[WebAuth] current pathname:", window.location.pathname);
    const { data: sessionData, error } = oauthReturn
      ? await restoreBrowserOAuthSession()
      : await supabase.auth.getSession();
    const sessionOutcome = webSessionOutcome({ data: sessionData, error });
    const sessionUser = (sessionData as { session?: { user?: User } | null }).session?.user;
    console.log("[WebAuth] /plan guard session:", sessionOutcome === "authenticated");
    const entry = await prepareAuthenticatedRouteEntry({
      sessionOutcome,
      userId: sessionUser?.id ?? null,
      activateOwner: setVerifiedSensitiveCacheOwner,
    });
    if (entry.kind === "session_failed") {
      console.error("[Auth]", {
        classification: "AUTH_SESSION_FAILED",
        stage: "session_restore",
      });
      throw redirect({ to: "/auth", search: { oauthError: "failed" } });
    }
    if (entry.kind === "authenticated" && sessionUser) {
      if (!sessionUser.is_anonymous) {
        const { completed } = await readReturningOnboarding(getMyJourneyPreferences);
        if (!completed) throw redirect({ to: "/onboarding" });
      }
      console.log("[Auth] /plan auth check resolved from session");
      console.log("[WebAuth] navigation completed");
      return {
        user: sessionUser,
        cacheOwnerActivated: entry.ownerActivation === "activated",
      };
    }
    console.log("[Auth] /plan auth check redirected to /auth");
    console.log("[WebAuth] redirecting to:", "/auth");
    throw redirect({ to: "/auth" });
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const retaking = pathname === "/retake-preferences";
  const user = Route.useRouteContext().user as { id?: string; is_anonymous?: boolean } | undefined;
  const isGuest = user?.is_anonymous === true;

  // On native (iOS/Android), configure RevenueCat with the signed-in user id
  // so purchases and entitlements are attached to the correct account.
  useEffect(() => {
    reportRevenueCatSync(
      "authenticated_layout",
      !!user?.id && !isGuest,
      !isNativePlatform()
        ? "not_native"
        : !user?.id
          ? "missing_user"
          : isGuest
            ? "anonymous_user"
            : undefined,
    );
    if (!isNativePlatform() || !user?.id || isGuest) return;
    void import("@/lib/revenuecat").then((m) => m.configureRevenueCat(user.id!));
  }, [user?.id, isGuest]);

  if (retaking)
    return (
      <>
        <Outlet />
        {!isGuest && <TermsGate />}
      </>
    );

  return (
    <div
      className="min-h-screen pb-20"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "calc(5rem + env(safe-area-inset-bottom))",
      }}
    >
      <AppPageHeader backTo={pathname.replace(/\/$/, "") === "/memories" ? "/settings" : "/"} />
      {isGuest && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-900 sm:text-sm">
          You're browsing as a guest.{" "}
          <Link to="/auth" search={{ authIntent: "app" }} className="font-medium underline">
            Keep my Scenik
          </Link>{" "}
          to save routes across devices.
        </div>
      )}
      <Outlet />
      {!isGuest && <TermsGate />}
      <AuthenticatedBottomNavigation />
    </div>
  );
}
