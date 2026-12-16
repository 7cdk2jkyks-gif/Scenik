import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { createGuestCandidateAuth } from "@/integrations/supabase/guest-candidate";
import { requestGuestEmailLink, requestGuestOAuthLink } from "@/lib/guest-conversion.functions";
import {
  clearGuestLinkAttempt,
  guestConversionMessage,
  linkGuestNativeIdentity,
  readGuestLinkAttempt,
  recoverGuestConversion,
  requestGuestEmail,
  saveGuestLinkAttempt,
  verifyGuestEmail,
  type GuestProvider,
} from "@/lib/guest-conversion";
import { canUseNativeAuth, nativeIdentityForGuest } from "@/lib/native-auth";
import {
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_RESEND_SECONDS,
  maskedOtpEmail,
  normalizeOtpEmail,
  resendSecondsRemaining,
} from "@/lib/email-otp";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Card } from "./ui/card";
import { SupabaseCaptcha } from "./SupabaseCaptcha";

export function GuestAccountConversion({
  ownerId,
  onContinue,
}: {
  ownerId: string;
  onContinue(): Promise<void>;
}) {
  const sendEmail = useServerFn(requestGuestEmailLink);
  const sendOAuth = useServerFn(requestGuestOAuthLink);
  const [step, setStep] = useState<"choose" | "email" | "code" | "saved">("choose");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const mounted = useRef(true);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [challenge, setChallenge] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const cooldown = resendSecondsRemaining(resendAt, now);
  const siteKey = import.meta.env.VITE_SUPABASE_CAPTCHA_SITE_KEY;
  const captchaConfigured =
    import.meta.env.VITE_SUPABASE_CAPTCHA_PROVIDER === "turnstile" && !!siteKey;

  const saved = useCallback(() => {
    clearGuestLinkAttempt(window.localStorage);
    if (mounted.current) {
      setOtp("");
      setError(null);
      setStep("saved");
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const recover = async () => {
      if (active.current) return;
      const pending = readGuestLinkAttempt(window.localStorage);
      if (!pending || pending.ownerId !== ownerId) return;
      active.current = true;
      try {
        if (
          await recoverGuestConversion({ auth: supabase.auth, ownerId, provider: pending.provider })
        )
          saved();
      } catch {
        if (mounted.current)
          setError(
            "We couldn’t restore this account change. Your journeys have not been moved. Please try again.",
          );
      } finally {
        active.current = false;
      }
    };
    void recover();
    window.addEventListener("focus", recover);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mounted.current = false;
      window.removeEventListener("focus", recover);
      window.clearInterval(timer);
    };
  }, [ownerId, saved]);

  async function attempt(action: () => Promise<void>, consumesCaptcha = true) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (mounted.current) {
        setOtp("");
        setError(guestConversionMessage(failure));
      }
    } finally {
      active.current = false;
      if (mounted.current) {
        setBusy(false);
        if (consumesCaptcha) {
          setCaptchaToken(null);
          setChallenge((v) => v + 1);
        }
      }
    }
  }
  function remember(provider: GuestProvider) {
    saveGuestLinkAttempt(window.localStorage, { ownerId, provider, startedAt: Date.now() });
  }
  async function sendCode() {
    if (resendSecondsRemaining(resendAt) > 0) return;
    await attempt(async () => {
      const normalized = normalizeOtpEmail(email);
      if (!captchaToken) throw new Error("CAPTCHA_REQUIRED");
      remember("email");
      setResendAt(Date.now() + EMAIL_OTP_RESEND_SECONDS * 1000);
      setNow(Date.now());
      const sent = await requestGuestEmail({
        auth: supabase.auth,
        ownerId,
        email: normalized,
        captchaToken,
        send: (data) => sendEmail({ data }),
      });
      if (mounted.current) {
        setEmail(sent);
        setStep("code");
      }
    });
  }
  async function social(provider: "apple" | "google") {
    await attempt(async () => {
      if (!captchaToken) throw new Error("CAPTCHA_REQUIRED");
      remember(provider);
      if (canUseNativeAuth(provider)) {
        await linkGuestNativeIdentity({
          auth: supabase.auth,
          candidate: createGuestCandidateAuth(),
          ownerId,
          provider,
          captchaToken,
          obtainToken: () => nativeIdentityForGuest(provider),
        });
        saved();
      } else {
        const result = await sendOAuth({
          data: { provider, captchaToken },
        });
        if (!result.url) throw new Error("GUEST_LINK_FAILED");
        window.location.assign(result.url);
      }
    });
  }
  return (
    <div className="app-screen keyboard-scroll overflow-y-auto px-4 py-6">
      <Card className="mx-auto w-full max-w-md space-y-5 p-5">
        <h1 className="font-serif text-2xl">
          {step === "saved"
            ? "Your Scenik is saved"
            : step === "code"
              ? "Check your email"
              : "Keep your Scenik"}
        </h1>
        <p className="break-words text-sm text-muted-foreground">
          {step === "saved"
            ? "Your journeys and preferences are now saved to your account."
            : step === "code"
              ? `We sent a code to ${maskedOtpEmail(email)}.`
              : "Keep your journeys and preferences, wherever you go."}
        </p>
        {error && (
          <p id="guest-link-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {step === "choose" && (
          <div className="space-y-3">
            <Button
              className="w-full h-auto min-h-11 whitespace-normal"
              disabled={busy || !captchaToken}
              onClick={() => social("apple")}
            >
              Continue with Apple
            </Button>
            <Button
              variant="outline"
              className="w-full h-auto min-h-11 whitespace-normal"
              disabled={busy || !captchaToken}
              onClick={() => social("google")}
            >
              Continue with Google
            </Button>
            <Button
              variant="outline"
              className="w-full h-auto min-h-11 whitespace-normal"
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep("email");
              }}
            >
              Continue with email
            </Button>
          </div>
        )}
        {(step === "email" || step === "code") && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (step === "email") void sendCode();
              else
                void attempt(async () => {
                  await verifyGuestEmail({
                    auth: supabase.auth,
                    candidate: createGuestCandidateAuth(),
                    ownerId,
                    email,
                    token: otp,
                  });
                  saved();
                }, false);
            }}
          >
            {step === "email" ? (
              <div>
                <Label htmlFor="guest-email">Email address</Label>
                <Input
                  id="guest-email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  maxLength={254}
                  required
                  autoFocus
                  className="h-auto min-h-11"
                  disabled={busy}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby={error ? "guest-link-error" : undefined}
                />
              </div>
            ) : (
              <div>
                <Label htmlFor="guest-code">8-digit code</Label>
                <Input
                  id="guest-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  autoFocus
                  pattern={`[0-9]{${EMAIL_OTP_LENGTH}}`}
                  maxLength={EMAIL_OTP_LENGTH}
                  className="h-auto min-h-11"
                  disabled={busy}
                  value={otp}
                  onChange={(e) =>
                    setOtp(e.target.value.replace(/[^0-9]/g, "").slice(0, EMAIL_OTP_LENGTH))
                  }
                  aria-describedby={error ? "guest-link-error" : undefined}
                />
              </div>
            )}
            <Button
              className="w-full h-auto min-h-11 whitespace-normal"
              disabled={busy || (step === "email" && (!captchaToken || cooldown > 0))}
            >
              {busy
                ? "Just a moment…"
                : step === "code"
                  ? "Verify"
                  : cooldown > 0
                    ? `Send code in ${cooldown}s`
                    : "Send code"}
            </Button>
            {step === "code" && (
              <Button
                type="button"
                variant="outline"
                className="w-full h-auto min-h-11 whitespace-normal"
                disabled={busy || !captchaToken || cooldown > 0}
                onClick={sendCode}
              >
                {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              className="w-full h-auto min-h-11"
              disabled={busy}
              onClick={() => {
                setOtp("");
                setError(null);
                setStep(step === "code" ? "email" : "choose");
              }}
            >
              {step === "code" ? "Change email" : "Choose another method"}
            </Button>
          </form>
        )}
        {step !== "saved" &&
          (captchaConfigured ? (
            <SupabaseCaptcha
              key={challenge}
              provider="turnstile"
              siteKey={siteKey}
              action="guest-conversion"
              onToken={setCaptchaToken}
            />
          ) : (
            <p role="alert">
              Secure account linking is temporarily unavailable. Your guest journeys are safe.
            </p>
          ))}
        {step === "saved" ? (
          <Button className="w-full h-auto min-h-11" onClick={onContinue}>
            Continue to your journeys
          </Button>
        ) : (
          <Link to="/plan" className="block text-center text-sm underline">
            Return to your journeys
          </Link>
        )}
        {error && (
          <p className="text-sm text-muted-foreground">
            To use a different account, keep this guest session until you have saved what you need.
            Signing out of a guest account can make its journeys inaccessible. No accounts are
            merged automatically.
          </p>
        )}
      </Card>
    </div>
  );
}
