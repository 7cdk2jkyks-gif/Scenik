import { otpRetryPolicy, type OtpRetry } from "@/lib/email-otp-diagnostics";
import { createFileRoute, Link, useNavigate, type SearchSchemaInput } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Logo } from "@/components/Logo";
import {
  readOnboardingTermsAcceptance,
  clearOnboardingTermsAcceptance,
} from "@/lib/onboarding-auth-navigation";
import { GuestAccountConversion } from "@/components/GuestAccountConversion";
import { readGuestLinkAttempt } from "@/lib/guest-conversion";
import { AppleSignInButton } from "@/components/AppleSignInButton";
import { SupabaseCaptcha } from "@/components/SupabaseCaptcha";
import { capture } from "@/lib/analytics/client";
import { AnalyticsEvent } from "@/lib/analytics/events";
import { canUseNativeAuth, nativeSignIn } from "@/lib/native-auth";
import { getPublicOrigin, isNativePlatform, isIOS } from "@/lib/native";
import { exchangeNativeGoogleToken } from "@/lib/native-google.functions";
import { markNativeAuthCompleted, restoreNativeSession } from "@/lib/native-auth-transition";
import {
  authReturnPath,
  safeAuthReturnIntent,
  selectOAuthPlatformFlow,
  startWebOAuth,
  webOAuthErrorMessage,
  type WebOAuthErrorKind,
} from "@/lib/web-auth";
import {
  authFailureMessage,
  classifyAuthFailure,
  safeEmailAuthMessage,
  type AuthFailureStage,
} from "@/lib/auth-hardening";
import {
  createAuthenticationAttemptCoordinator,
  executeGuestAuthentication,
  executeSocialAuthentication,
} from "@/lib/auth-attempt-coordinator";

import {
  EMAIL_OTP_LENGTH,
  maskedOtpEmail,
  normalizeOtpEmail,
  requestEmailOtp,
  requireSafeEmailSession,
  verifyEmailOtp,
  resendSecondsRemaining,
} from "@/lib/email-otp";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown> & SearchSchemaInput) => ({
    oauthError:
      search.oauthError === "cancelled" || search.oauthError === "failed"
        ? (search.oauthError as WebOAuthErrorKind)
        : undefined,
    authIntent: safeAuthReturnIntent(search.authIntent, import.meta.env.DEV),
    authMethod:
      search.authMethod === "apple" ||
      search.authMethod === "google" ||
      search.authMethod === "email"
        ? search.authMethod
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Sign in — Scenik" },
      {
        name: "description",
        content: "Sign in to save and revisit your scenic drives.",
      },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { oauthError, authIntent, authMethod } = Route.useSearch();
  const postAuthPath = authReturnPath(authIntent);
  const googleBridge = useServerFn(exchangeNativeGoogleToken);
  const [mode] = useState<"signin" | "signup">(
    authMethod && authIntent !== "app" ? "signup" : "signin",
  );
  const [email, setEmail] = useState("");
  // Guest entry and conversion share the same explicit rollout boundary.
  // Production keeps this off while anonymous Auth is disabled.
  const guestEnabled = import.meta.env.VITE_SCENIK_GUEST_CONVERSION_ENABLED === "true";
  const [guestOwnerId, setGuestOwnerId] = useState<string | null>(null);
  const [emailStep, setEmailStep] = useState<"options" | "email" | "code">(
    authMethod === "email" ? "email" : "options",
  );
  const [sentEmail, setSentEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [retryKind, setRetryKind] = useState<OtpRetry["kind"]>("none");
  function applyRetry(retry: OtpRetry) {
    if (!mounted.current) return;
    setRetryKind(retry.kind);
    setResendAt(retry.seconds ? Date.now() + retry.seconds * 1000 : 0);
    setNow(Date.now());
  }
  const [now, setNow] = useState(Date.now);
  const [captchaGeneration, setCaptchaGeneration] = useState(0);
  const resendSeconds = resendSecondsRemaining(resendAt, now);
  useEffect(() => {
    if (!resendAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);
  const [acceptedTerms, setAcceptedTerms] = useState(() => {
    if (typeof window === "undefined" || !authMethod || authIntent === "app") return false;
    try {
      return readOnboardingTermsAcceptance(window.sessionStorage);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!authMethod || authIntent === "app") return;
    try {
      clearOnboardingTermsAcceptance(window.sessionStorage);
    } catch {
      // Consent remains unchecked when browser storage is unavailable.
    }
    if (import.meta.env.DEV)
      console.info("[OnboardingAuthDestination]", { authMethod, authIntent });
  }, [authMethod, authIntent]);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaProvider = import.meta.env.VITE_SUPABASE_CAPTCHA_PROVIDER as
    "turnstile" | "hcaptcha" | undefined;
  const captchaSiteKey = import.meta.env.VITE_SUPABASE_CAPTCHA_SITE_KEY as string | undefined;
  const captchaRequired = import.meta.env.VITE_SUPABASE_CAPTCHA_REQUIRED === "true";
  // `loading` is ONLY ever set by an explicit user interaction. Nothing on
  // mount — native or web — may set it true.
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  const attemptCoordinator = useRef<ReturnType<
    typeof createAuthenticationAttemptCoordinator
  > | null>(null);
  if (!attemptCoordinator.current) {
    attemptCoordinator.current = createAuthenticationAttemptCoordinator({
      isMounted: () => mounted.current,
      setLoading,
    });
  }
  const [authError, setAuthError] = useState<string | null>(() => webOAuthErrorMessage(oauthError));
  const directSocialStarted = useRef(false);
  const directSocialHandler = useRef<(provider: "google" | "apple") => Promise<void>>(
    async () => {},
  );
  function log(line: string) {
    console.log("[Auth]", line);
  }

  function reportStageFailure(input: {
    provider: "apple" | "google";
    stage: AuthFailureStage;
    error: unknown;
    native: boolean;
  }) {
    const classification = classifyAuthFailure({
      error: input.error,
      stage: input.stage,
      nativeProvider: input.native ? input.provider : undefined,
    });
    console.error("[Auth]", {
      classification,
      provider: input.provider,
      stage: input.stage,
    });
    const message = authFailureMessage(classification);
    if (mounted.current) {
      setAuthError(message);
    }
  }

  function withAuthTimeout<T>(promise: PromiseLike<T>, label: string, ms = 30_000): Promise<T> {
    return Promise.race([
      Promise.resolve(promise),
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timed out. Please try again.`)), ms),
      ),
    ]);
  }

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const native = isNativePlatform();
    // Defensive: nothing may leave a persisted "loading" flag behind.
    try {
      for (const store of [window.localStorage, window.sessionStorage]) {
        for (const key of Object.keys(store)) {
          if (/auth[-_.]?loading|scenik[-_.]?loading|pending[-_.]?auth/i.test(key))
            store.removeItem(key);
        }
      }
    } catch {
      /* storage unavailable */
    }
    setLoading(false);
    log(`native platform detected: ${native ? (isIOS() ? "ios" : "android") : "no (web)"}`);
    log("auth page mounted");

    // Passive session restore. Never touches the loading state, always bounded,
    // always resolves — failure leaves every sign-in option enabled.
    log("session restore started");
    const restore = native
      ? restoreNativeSession("auth page")
      : withAuthTimeout(supabase.auth.getSession(), "Session restore", 8_000).then(
          ({ data }) => data.session,
        );
    restore
      .then((session) => {
        if (cancelled) return;
        log(`session restore completed (session: ${session ? "yes" : "no"})`);
        if (import.meta.env.VITE_SCENIK_GUEST_CONVERSION_ENABLED === "true" && session?.user) {
          const pending = readGuestLinkAttempt(window.localStorage);
          if (session.user.is_anonymous || pending?.ownerId === session.user.id)
            setGuestOwnerId(session.user.id);
        }
      })
      .catch(() => {
        if (cancelled) return;
        console.error("[Auth]", {
          classification: "AUTH_SESSION_FAILED",
          stage: "session_restore",
        });
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, [navigate]);

  async function sendCode() {
    if (!acceptedTerms) {
      setAuthError("Please accept the Terms & Conditions to continue.");
      return;
    }
    try {
      normalizeOtpEmail(emailStep === "code" ? sentEmail : email);
    } catch (error) {
      setAuthError(safeEmailAuthMessage(error));
      return;
    }
    if (resendSecondsRemaining(resendAt) > 0) return;
    setAuthError(null);
    await attemptCoordinator.current?.run({
      method: "email",
      execute: async () => {
        try {
          return await requestEmailOtp({
            auth: supabase.auth,
            email: emailStep === "code" ? sentEmail : email,
            captchaToken: captchaToken ?? undefined,
            captchaRequired,
            onFailure: (failure) => {
              console.warn("[EmailOTP]", failure);
              applyRetry(otpRetryPolicy(failure));
            },
          });
        } finally {
          if (mounted.current) {
            setCaptchaToken(null);
            setCaptchaGeneration((value) => value + 1);
          }
        }
      },
      onSuccess: (normalizedEmail) => {
        applyRetry(otpRetryPolicy());
        setSentEmail(normalizedEmail);
        setOtp("");
        setEmailStep("code");
      },
      onFailure: (error) => setAuthError(safeEmailAuthMessage(error)),
    });
  }

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!acceptedTerms) {
      setAuthError("Please accept the Terms & Conditions to continue.");
      return;
    }
    if (emailStep !== "code") return sendCode();
    setAuthError(null);
    await attemptCoordinator.current?.run({
      method: "email",
      execute: () => verifyEmailOtp({ auth: supabase.auth, email: sentEmail, token: otp }),
      onSuccess: async () => {
        setOtp("");
        capture(AnalyticsEvent.UserSignedIn, { method: "email" });
        if (isNativePlatform()) markNativeAuthCompleted();
        await navigate({ to: postAuthPath, replace: true });
      },
      onFailure: (error) => {
        setOtp("");
        setAuthError(safeEmailAuthMessage(error));
      },
    });
  }

  async function handleOAuth(provider: "google" | "apple") {
    console.log(`[Auth] ${provider === "google" ? "Google" : "Apple"} button tapped`);
    if (!acceptedTerms) {
      toast.error("Please accept the Terms & Conditions to continue.");
      return;
    }
    setAuthError(null);
    try {
      await requireSafeEmailSession(supabase.auth);
    } catch (error) {
      setAuthError(safeEmailAuthMessage(error));
      return;
    }
    const native = canUseNativeAuth(provider);
    await attemptCoordinator.current?.run({
      method: provider,
      retainLockOnSuccess: !native,
      execute: () => {
        log(`${provider} OAuth started (user interaction)`);
        return executeSocialAuthentication({
          provider,
          nativeAvailable: selectOAuthPlatformFlow(native) === "native",
          nativeSignIn: (selectedProvider) =>
            nativeSignIn(
              selectedProvider,
              selectedProvider === "google" ? googleBridge : undefined,
            ),
          startWebOAuth: (selectedProvider) =>
            startWebOAuth({
              auth: supabase.auth,
              provider: selectedProvider,
              origin: getPublicOrigin(),
              returnIntent: authIntent,
              allowDevelopmentPreview: import.meta.env.DEV,
            }),
        });
      },
      onSuccess: async (outcome) => {
        if (outcome.flow === "web") return;
        const result = outcome.result;
        log(`[${result.requestId}] ${provider} native result received`);
        log(`[${result.requestId}] Supabase session confirmed`);
        capture(mode === "signup" ? AnalyticsEvent.UserSignedUp : AnalyticsEvent.UserSignedIn, {
          method: provider,
        });
        markNativeAuthCompleted();
        log(`[${result.requestId}] home/root auth refresh requested`);
        log(`[${result.requestId}] navigation to /plan started`);
        console.log(`[Auth][${result.requestId}] RevenueCat identification started`);
        void import("@/lib/revenuecat")
          .then((module) => module.configureRevenueCat(result.session.user.id))
          .then(() => log(`[${result.requestId}] RevenueCat identification completed`))
          .catch(() =>
            console.warn(`[Auth][${result.requestId}]`, {
              classification: "AUTH_SESSION_FAILED",
              stage: "revenuecat_identification",
            }),
          );
        try {
          await navigate({ to: postAuthPath, replace: true });
          log(`[${result.requestId}] navigation to /plan completed`);
        } catch {
          console.warn(`[Auth][${result.requestId}]`, {
            classification: "AUTH_SESSION_FAILED",
            stage: "post_auth_navigation",
          });
        }
      },
      onFailure: (error) =>
        reportStageFailure({
          provider,
          stage: native ? "provider" : "start",
          error,
          native,
        }),
    });
  }

  directSocialHandler.current = handleOAuth;

  useEffect(() => {
    if (
      directSocialStarted.current ||
      !acceptedTerms ||
      (authMethod !== "google" && authMethod !== "apple")
    )
      return;
    directSocialStarted.current = true;
    void directSocialHandler.current(authMethod);
  }, [acceptedTerms, authMethod]);

  if (guestOwnerId)
    return (
      <GuestAccountConversion
        ownerId={guestOwnerId}
        onContinue={async () => {
          if (isNativePlatform()) markNativeAuthCompleted();
          await navigate({ to: "/plan", replace: true });
        }}
      />
    );

  return (
    <div className="app-screen keyboard-scroll flex items-start justify-center overflow-y-auto px-4 py-5 sm:items-center sm:px-6 sm:py-12">
      <div className="w-full min-w-0 max-w-md">
        <Link to="/" className="mb-5 flex items-center justify-center gap-2 sm:mb-8">
          <Logo className="h-6 w-6 text-primary" />
          <span className="font-serif text-xl font-semibold text-ink">Scenik</span>
        </Link>

        <Card className="border-border bg-card p-4 shadow-paper sm:p-8">
          <h1 className="font-serif text-2xl font-semibold text-ink sm:text-3xl">
            {authMethod === "apple"
              ? "Continue with Apple"
              : authMethod === "google"
                ? "Continue with Google"
                : emailStep === "code"
                  ? "Check your email"
                  : emailStep === "email"
                    ? "Continue with email"
                    : "Welcome to Scenik"}
          </h1>
          <p className="mt-1 break-words text-sm text-muted-foreground">
            {emailStep === "code"
              ? `We sent a code to ${maskedOtpEmail(sentEmail)}.`
              : emailStep === "email"
                ? "We’ll send you a code to continue."
                : "Sign in to plan and save scenic drives."}
          </p>

          {(!authMethod || !acceptedTerms) && (
            <label className="mt-5 flex items-start gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-primary"
              />
              <span className="leading-snug">
                I agree to the{" "}
                <Link to="/terms" className="text-primary underline">
                  Terms &amp; Conditions
                </Link>{" "}
                and{" "}
                <Link to="/privacy" className="text-primary underline">
                  Privacy Notice
                </Link>
                .
              </span>
            </label>
          )}

          {(!authMethod || authMethod === "email") && emailStep === "options" && (
            <AppleSignInButton onClick={() => handleOAuth("apple")} disabled={loading} />
          )}

          {(!authMethod || authMethod === "email") && emailStep === "options" && (
            <Button
              type="button"
              variant="outline"
              className="mt-6 w-full"
              onClick={() => handleOAuth("google")}
              disabled={loading}
            >
              <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24" aria-hidden>
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.75 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.99.66-2.25 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.11A6.6 6.6 0 0 1 5.48 12c0-.73.13-1.45.36-2.11V7.05H2.18A11 11 0 0 0 1 12c0 1.78.43 3.46 1.18 4.95l3.66-2.84z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.97c1.62 0 3.06.56 4.21 1.65l3.15-3.15C17.45 1.62 14.97.58 12 .58 7.7.58 3.99 3.04 2.18 7.05l3.66 2.84C6.71 6.9 9.14 4.97 12 4.97z"
                />
              </svg>
              Continue with Google
            </Button>
          )}

          {!authError && (authMethod === "google" || authMethod === "apple") && (
            <p className="mt-5 text-sm text-muted-foreground" role="status">
              {loading ? "Opening secure sign-in…" : "Preparing secure sign-in…"}
            </p>
          )}

          {authError?.startsWith("Your guest journeys are safe.") && (
            <Link to="/plan" className="mt-4 block text-primary underline">
              Return to your journeys
            </Link>
          )}
          {authError && (
            <p
              id="auth-error"
              role="alert"
              className="mt-3 whitespace-pre-wrap rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
            >
              {authError}
            </p>
          )}

          {(!authMethod || authMethod === "email") && emailStep === "options" && (
            <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-widest text-muted-foreground">
              <span className="h-px flex-1 bg-border" /> or{" "}
              <span className="h-px flex-1 bg-border" />
            </div>
          )}

          {(!authMethod || authMethod === "email") && emailStep === "options" && (
            <Button
              type="button"
              variant="outline"
              className="w-full h-auto min-h-11 whitespace-normal"
              disabled={loading}
              onClick={() => {
                setAuthError(null);
                setEmailStep("email");
              }}
            >
              Continue with email
            </Button>
          )}

          {emailStep !== "options" && (
            <form onSubmit={handleEmail} className="mt-5 space-y-4">
              {emailStep === "email" ? (
                <div>
                  <Label htmlFor="email">Email address</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    inputMode="email"
                    required
                    maxLength={254}
                    className="h-auto min-h-11"
                    disabled={loading}
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-describedby={authError ? "auth-error" : undefined}
                  />
                </div>
              ) : (
                <div>
                  <Label htmlFor="email-otp">{EMAIL_OTP_LENGTH}-digit code</Label>
                  <Input
                    key="otp"
                    id="email-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    pattern={`[0-9]{${EMAIL_OTP_LENGTH}}`}
                    maxLength={EMAIL_OTP_LENGTH}
                    required
                    autoFocus
                    disabled={loading}
                    className="h-auto min-h-11"
                    value={otp}
                    onChange={(e) =>
                      setOtp(e.target.value.replace(/[^0-9]/g, "").slice(0, EMAIL_OTP_LENGTH))
                    }
                    aria-describedby={authError ? "auth-error" : undefined}
                  />
                </div>
              )}
              <Button
                type="submit"
                className="w-full h-auto min-h-11 whitespace-normal shadow-stamp"
                disabled={
                  loading ||
                  (emailStep === "email" &&
                    (resendSeconds > 0 || (captchaRequired && !captchaToken)))
                }
              >
                {loading
                  ? "Just a moment…"
                  : emailStep === "code"
                    ? "Verify"
                    : resendSeconds > 0
                      ? `${retryKind === "success" ? "Send code" : "Try again"} in ${resendSeconds}s`
                      : "Send code"}
              </Button>
              {emailStep === "code" && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-auto min-h-11 whitespace-normal"
                  disabled={loading || resendSeconds > 0 || (captchaRequired && !captchaToken)}
                  onClick={sendCode}
                >
                  {resendSeconds > 0
                    ? `${retryKind === "success" ? "Resend code" : "Try again"} in ${resendSeconds}s`
                    : "Resend code"}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                className="w-full h-auto min-h-11 whitespace-normal"
                disabled={loading}
                onClick={() => {
                  setOtp("");
                  setAuthError(null);
                  setSentEmail("");
                  setEmailStep(emailStep === "code" ? "email" : "options");
                }}
              >
                {emailStep === "code" ? "Change email" : "Back"}
              </Button>
            </form>
          )}
          {(emailStep !== "options" || !authMethod || authMethod === "email") &&
            captchaProvider &&
            captchaSiteKey && (
              <div className="mt-4">
                <SupabaseCaptcha
                  key={captchaGeneration}
                  provider={captchaProvider}
                  siteKey={captchaSiteKey}
                  onToken={setCaptchaToken}
                />
              </div>
            )}
          {captchaRequired && (!captchaProvider || !captchaSiteKey) && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Secure sign-in is temporarily unavailable. Please try again later.
            </p>
          )}

          {guestEnabled && (!authMethod || authMethod === "email") && emailStep === "options" && (
            <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-widest text-muted-foreground">
              <span className="h-px flex-1 bg-border" /> or{" "}
              <span className="h-px flex-1 bg-border" />
            </div>
          )}

          {guestEnabled && (!authMethod || authMethod === "email") && emailStep === "options" && (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={loading}
              onClick={async () => {
                if (!acceptedTerms) {
                  toast.error("Please accept the Terms & Conditions to continue.");
                  return;
                }
                await attemptCoordinator.current?.run({
                  method: "guest",
                  execute: async () => {
                    const { data, error } = await supabase.auth.getSession();
                    if (error) throw error;
                    if (data.session) return;
                    try {
                      await executeGuestAuthentication(supabase.auth, {
                        captchaToken: captchaToken ?? undefined,
                        captchaRequired,
                      });
                    } finally {
                      if (mounted.current) {
                        setCaptchaToken(null);
                        setCaptchaGeneration((value) => value + 1);
                      }
                    }
                  },
                  onSuccess: async () => {
                    capture(AnalyticsEvent.UserSignedIn, { method: "guest" });
                    toast.success("You're in — try Scenik as a guest.");
                    await navigate({ to: postAuthPath });
                  },
                  onFailure: () => {
                    console.error("[Auth]", {
                      classification: "AUTH_START_FAILED",
                      stage: "guest_session",
                    });
                    toast.error("We couldn’t start a guest session. Please try again.");
                  },
                });
              }}
            >
              Continue as guest
            </Button>
          )}
          {guestEnabled && (!authMethod || authMethod === "email") && emailStep === "options" && (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Try Scenik on this device.
            </p>
          )}
        </Card>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          <Link to="/privacy" className="hover:text-primary">
            Privacy
          </Link>
          {" · "}
          <Link to="/terms" className="hover:text-primary">
            Terms
          </Link>
          {" · "}
          <Link to="/delete-account" className="hover:text-primary">
            Delete account
          </Link>
        </p>
      </div>
    </div>
  );
}
