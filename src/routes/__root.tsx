import { AppViewport } from "@/components/AppViewport";
import { ScenikPressFeedback } from "@/components/ScenikPressFeedback";
import { OverflowDiagnostics } from "@/components/OverflowDiagnostics";
import { EducationProvider } from "@/components/education/EducationProvider";
import { clearPlannerSession, readPlannerSession } from "@/lib/planner-session";
import { readPlannerContinuation } from "@/lib/planner-continuation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import { AnalyticsProvider } from "@/components/AnalyticsProvider";
import { useRevenueCatBootstrap } from "@/hooks/useRevenueCat";
import { clearSensitiveRouteCache, setVerifiedSensitiveCacheOwner } from "@/lib/offline-cache";
import { installNativeDynamicTypeListener } from "@/lib/dynamic-type";
import { bootActiveJourneyDocument, bindActiveJourneyOwner } from "@/lib/active-journey-native";

function NotFoundComponent() {
  return (
    <div className="app-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="font-serif text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Off the map</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          That road doesn't exist. Let's get you back on a scenic route.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="app-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="font-serif text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. Try again or head home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: "Scenik — drives worth taking" },
      {
        name: "description",
        content: "Plan memorable drives around your mood, preferred scenery, and available time.",
      },
      { property: "og:title", content: "Scenik — drives worth taking" },
      {
        property: "og:description",
        content:
          "Romantic, adventurous, historic — Scenik plans drives worth taking the long way for.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700;9..144,800&family=Inter:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <AppViewport>{children}</AppViewport>
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  useEffect(() => installNativeDynamicTypeListener(), []);
  useEffect(() => bootActiveJourneyDocument(), []);
  useEffect(
    () =>
      router.subscribe("onResolved", () => {
        window.dispatchEvent(new Event("scenik:viewport-navigation"));
      }),
    [router],
  );

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      console.log("[WebAuth] auth state event:", event, "session:", Boolean(session));
      if (session?.user) {
        void bindActiveJourneyOwner(session.user.id);
        readPlannerSession(session.user.id);
        readPlannerContinuation(session.user.id);
        void setVerifiedSensitiveCacheOwner(session.user.id);
      } else if (event === "SIGNED_OUT") {
        void bindActiveJourneyOwner(null);
        clearPlannerSession();
        void clearSensitiveRouteCache().then(() => setVerifiedSensitiveCacheOwner(null));
      }
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => sub.subscription.unsubscribe();
  }, [router, queryClient]);

  useEffect(() => {
    const refreshNativeAuth = () => {
      console.log("[Auth] root auth state refreshed after native completion");
      void router.invalidate();
      void queryClient.invalidateQueries();
    };
    window.addEventListener("scenik:native-auth-completed", refreshNativeAuth);
    return () => window.removeEventListener("scenik:native-auth-completed", refreshNativeAuth);
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <ScenikPressFeedback />
      <OverflowDiagnostics />
      <RevenueCatBoot />
      <EducationProvider>
        <Outlet />
      </EducationProvider>
      <Toaster position="top-center" />
      <AnalyticsProvider />
    </QueryClientProvider>
  );
}

function RevenueCatBoot() {
  useRevenueCatBootstrap();
  return null;
}
