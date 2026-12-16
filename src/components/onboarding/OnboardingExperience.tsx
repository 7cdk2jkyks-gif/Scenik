import { readReturningOnboarding } from "@/lib/returning-onboarding";
import { OnboardingScreenShell, ContinueButton } from "./OnboardingScreenShell";
import { IntroductoryNotNow } from "@/components/IntroductoryJourney";
import { OnboardingDiscover } from "./OnboardingDiscover";
import { canonicalPreferenceModel } from "@/lib/journey-preferences";
import { OnboardingExitContext } from "./OnboardingExitContext";
import { nextRetakeScreen } from "@/lib/retake-preferences";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Compass, Headphones, LockKeyhole, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { OnboardingEntryPending, OnboardingIntroduction } from "./OnboardingIntroduction";
import {
  navigateToOnboardingAuth,
  type OnboardingAuthMethod,
} from "@/lib/onboarding-auth-navigation";
import { initialOnboardingPresentation } from "@/lib/onboarding-welcome";
import { illustrativeJourney } from "@/lib/illustrative-journey";
import { PersonalizationLoading, ProfileReveal, ScenikValueBenefits } from "./PersonalizedJourney";
import { OnboardingSelectionSummary } from "./OnboardingSelectionSummary";
import { PreferenceSelector } from "@/components/onboarding/PreferenceSelector";
import { AppleSignInButton } from "@/components/AppleSignInButton";
import { Button } from "@/components/ui/button";
import { capture } from "@/lib/analytics/client";
import { AnalyticsEvent } from "@/lib/analytics/events";
import {
  DETOUR_PRIORITY_OPTIONS,
  DRIVING_PRIORITY_OPTIONS,
  EXTRA_TIME_OPTIONS,
  JOURNEY_OCCASION_OPTIONS,
  ONBOARDING_MOOD_OPTIONS,
  ONBOARDING_THEME_OPTIONS,
  ONBOARDING_VERSION,
  TRAVEL_COMPANION_OPTIONS,
  handoffPreAuthOnboardingDraft,
  readPreAuthOnboardingExperienceDraft,
  savePreAuthOnboardingDraft,
  type OnboardingPreferences,
} from "@/lib/onboarding-domain";
import {
  ONBOARDING_SCREENS,
  currentOnboardingScreen,
  nextOnboardingScreen,
  onboardingContinuationState,
  type OnboardingScreen,
} from "@/lib/onboarding-experience";
import { createBrowserSpeechBoundary } from "@/lib/local-speech";
import {
  observeOnboardingNarrationPreview,
  startOnboardingNarrationPreview,
  stopOnboardingNarrationPreview,
} from "@/lib/onboarding-narration";
import { supabase } from "@/integrations/supabase/client";
import { getMyJourneyPreferences, saveMyJourneyPreferences } from "@/lib/onboarding.functions";
import { useServerFn } from "@tanstack/react-start";

const QUESTION_SCREENS: readonly OnboardingScreen[] = [
  "priorities",
  "themes",
  "moods",
  "discover",
  "extra_time",
  "detours",
  "occasions",
  "companions",
];

function initialPreferences(): OnboardingPreferences {
  return {
    onboardingVersion: ONBOARDING_VERSION,
    onboardingCompletedAt: null,
    drivingPriorities: [],
    preferredThemes: [],
    preferredMoods: [],
    preferredExtraTime: 30,
    journeyOccasions: [],
    travelCompanions: [],
    detourPriorities: [],
  };
}

function ScreenShell(props: Omit<Parameters<typeof OnboardingScreenShell>[0], "questionCount">) {
  return <OnboardingScreenShell {...props} questionCount={QUESTION_SCREENS.length} />;
}

export function OnboardingExperience({
  mode,
  firstLaunch = false,
}: {
  mode: "product" | "preview";
  firstLaunch?: boolean;
}) {
  const replay = useLocation().state.onboardingEntry === "replay";
  const [returning, setReturning] = useState<boolean | null>(null);
  const [accountPreferences, setAccountPreferences] = useState<OnboardingPreferences | null>(null);
  const [entryError, setEntryError] = useState(false);
  const readAccount = useServerFn(getMyJourneyPreferences);
  const navigate = useNavigate();
  useEffect(() => {
    if (mode === "preview" || firstLaunch || replay) {
      setReturning(replay);
      return;
    }
    let cancelled = false;
    // Restore the existing local session, without requesting sign-in or access.
    void supabase.auth.getSession().then(
      async ({ data }) => {
        try {
          if (data.session?.user && !data.session.user.is_anonymous) {
            const { preferences, completed } = await readReturningOnboarding(readAccount);
            if (cancelled) return;
            if (completed) {
              await navigate({ to: "/plan", replace: true });
              return;
            }
            setAccountPreferences(preferences);
          }
          if (!cancelled) setReturning(Boolean(data.session?.user));
        } catch {
          if (!cancelled) setEntryError(true);
        }
      },
      () => {
        if (!cancelled) setReturning(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [firstLaunch, mode, replay, readAccount, navigate]);
  if (entryError)
    return (
      <p role="alert" className="p-6">
        Unable to restore your preferences. Please reopen Scenik to try again.
      </p>
    );
  if (returning === null) return <OnboardingEntryPending />;
  return (
    <OnboardingFlow
      key={`${mode}:${replay}`}
      mode={mode}
      returning={returning}
      replay={replay}
      accountPreferences={accountPreferences}
    />
  );
}

export function OnboardingFlow({
  mode,
  returning,
  replay,
  review,
  retake,
  accountPreferences,
}: {
  mode: "product" | "preview";
  returning: boolean;
  replay: boolean;
  accountPreferences?: OnboardingPreferences | null;
  review?: { screen: OnboardingScreen; preferences: OnboardingPreferences };
  retake?: {
    initial: OnboardingPreferences | null;
    save: (preferences: OnboardingPreferences) => Promise<void>;
    done: () => void;
  };
}) {
  const navigate = useNavigate();
  const persistPreferences = useServerFn(saveMyJourneyPreferences);
  const readPreferences = useServerFn(getMyJourneyPreferences);
  const retaking = Boolean(retake);
  const draftStorage = useMemo(
    () =>
      typeof window === "undefined" || retaking
        ? null
        : mode === "product"
          ? window.localStorage
          : window.sessionStorage,
    [mode, retaking],
  );
  const restored = useMemo(
    () =>
      !replay && !accountPreferences && draftStorage
        ? readPreAuthOnboardingExperienceDraft(draftStorage)
        : null,
    [draftStorage, replay, accountPreferences],
  );
  const [screen, setScreen] = useState<OnboardingScreen>(() =>
    currentOnboardingScreen(
      review?.screen ??
        (retake
          ? "idea"
          : initialOnboardingPresentation({
              restoredScreen: restored?.progress?.screen,
              returning,
              replay,
            })),
    ),
  );
  const [furthestScreenIndex, setFurthestScreenIndex] = useState(
    restored?.progress?.furthestScreenIndex ?? 0,
  );
  const [preferences, setPreferences] = useState<OnboardingPreferences>(
    retake?.initial ??
      review?.preferences ??
      accountPreferences ??
      restored?.preferences ??
      initialPreferences(),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const commitPending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [narrationPlaying, setNarrationPlaying] = useState(false);
  const [narrationUnavailable, setNarrationUnavailable] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [authOpening, setAuthOpening] = useState<OnboardingAuthMethod | null>(null);
  const [authNavigationError, setAuthNavigationError] = useState<string | null>(null);
  const authNavigationPending = useRef(false);
  const [extraTimeSelected, setExtraTimeSelected] = useState(
    retake?.initial
      ? true
      : review
        ? review.screen !== "extra_time"
        : (restored?.progress?.extraTimeSelected ??
          Boolean(
            restored?.progress &&
            restored.progress.furthestScreenIndex > ONBOARDING_SCREENS.indexOf("extra_time"),
          )),
  );
  const journey = useMemo(() => illustrativeJourney(preferences), [preferences]);
  const [reducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const handoffComplete = useRef(false);
  const narrationTimer = useRef<number | null>(null);
  const trackedScreens = useRef(new Set<OnboardingScreen>());
  const speech = useMemo(() => createBrowserSpeechBoundary(), []);

  useEffect(() => {
    capture(AnalyticsEvent.OnboardingStarted, { source: "internal_preview" });
  }, []);

  useEffect(() => {
    if (trackedScreens.current.has(screen)) return;
    trackedScreens.current.add(screen);
    if (screen === "welcome") {
      capture(AnalyticsEvent.OnboardingWelcomeViewed);
    } else if (screen === "driving_style") {
      capture(AnalyticsEvent.DrivingProfileCreated, { question_count: 7 });
    } else if (screen === "demo") {
      capture(AnalyticsEvent.DemoStarted);
    } else if (screen === "demo_result") {
      capture(AnalyticsEvent.DemoCompleted, { outcome: "completed" });
    } else if (screen === "account") {
      capture(AnalyticsEvent.SignupStarted, { source: "onboarding" });
    }
  }, [screen]);

  useEffect(() => {
    if (review || handoffComplete.current || !draftStorage) return;
    savePreAuthOnboardingDraft(draftStorage, preferences, Date.now(), {
      screen,
      furthestScreenIndex,
      extraTimeSelected,
    });
  }, [draftStorage, extraTimeSelected, furthestScreenIndex, preferences, review, screen]);

  useEffect(() => {
    if (retake || screen !== "account") return;
    let cancelled = false;
    void supabase.auth.getUser().then(async ({ data }) => {
      if (cancelled || !data.user || !draftStorage) return;
      try {
        const existingPreferences = await readPreferences();
        const result = await handoffPreAuthOnboardingDraft({
          storage: draftStorage,
          authenticatedUserId: data.user.id,
          existing: existingPreferences?.onboardingCompletedAt
            ? {
                ownerId: data.user.id,
                updatedAt: existingPreferences.onboardingCompletedAt ?? new Date(0).toISOString(),
                preferences: existingPreferences,
              }
            : null,
          persist: async (record) => {
            await persistPreferences({
              data: {
                ...record.preferences,
                onboardingCompletedAt: new Date().toISOString(),
              },
            });
          },
        });
        if (cancelled) return;
        const continuation = onboardingContinuationState(result);
        if (continuation !== "ready") {
          if (continuation === "restart") setScreen("welcome");
          return;
        }
        handoffComplete.current = true;
        if (existingPreferences?.onboardingCompletedAt) setPreferences(existingPreferences);
        else {
          setPreferences((current) => ({
            ...current,
            onboardingCompletedAt: new Date().toISOString(),
          }));
        }
        capture(AnalyticsEvent.SignupCompleted, { source: "onboarding" });
        setScreen("unlock_preview");
      } catch {
        // Persistence failure deliberately leaves the validated draft intact.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [draftStorage, persistPreferences, readPreferences, screen, retake]);

  useEffect(
    () => () => {
      stopOnboardingNarrationPreview(window, speech);
      speech?.dispose();
      if (narrationTimer.current !== null) window.clearTimeout(narrationTimer.current);
    },
    [speech],
  );

  useEffect(
    () =>
      observeOnboardingNarrationPreview(window, (state) => {
        setNarrationPlaying(state === "playing");
      }),
    [],
  );

  useEffect(() => {
    if (screen === "unlock_preview") return;
    stopOnboardingNarrationPreview(window, speech);
    if (narrationTimer.current !== null) window.clearTimeout(narrationTimer.current);
    setNarrationPlaying(false);
  }, [screen, speech]);

  const moveTo = useCallback((next: OnboardingScreen) => {
    setScreen(next);
    const index = ONBOARDING_SCREENS.indexOf(next);
    setFurthestScreenIndex((current) => Math.max(current, index));
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const advance = useCallback(() => {
    if (screen === "welcome") capture(AnalyticsEvent.OnboardingWelcomeContinued);
    if (screen === "idea") capture(AnalyticsEvent.OnboardingPersonalizationStarted);
    moveTo((retake ? nextRetakeScreen(screen) : null) ?? nextOnboardingScreen(screen));
  }, [moveTo, screen, retake]);
  const back = useCallback(() => {
    if (retake && screen === "ready") {
      moveTo("companions");
      return;
    }
    if (retake && screen === "priorities") {
      moveTo("idea");
      return;
    }
    if (screen === "account" || screen === "unlock_preview") {
      moveTo("ready");
      return;
    }
    if (screen === "journey_sketch") {
      moveTo("companions");
      return;
    }
    const index = ONBOARDING_SCREENS.indexOf(screen);
    moveTo(ONBOARDING_SCREENS[Math.max(returning || replay ? 2 : 0, index - 1)]);
  }, [moveTo, replay, returning, screen, retake]);

  useEffect(() => {
    if (screen !== "profile_building") return;
    if (review) return;
    const timer = window.setTimeout(() => moveTo("ready"), reducedMotion ? 800 : 2600);
    return () => window.clearTimeout(timer);
  }, [journey.labels.length, moveTo, reducedMotion, review, screen]);

  const questionIndex = QUESTION_SCREENS.indexOf(screen);
  const preferenceSummary = [
    preferences.preferredThemes[0],
    preferences.preferredMoods[0],
    DRIVING_PRIORITY_OPTIONS.find((item) => item.key === preferences.drivingPriorities[0])?.label,
    `+${preferences.preferredExtraTime} min`,
  ].filter(Boolean);

  function completeQuestion() {
    capture(AnalyticsEvent.OnboardingQuestionCompleted, {
      step: questionIndex + 1,
    });
    advance();
  }

  useEffect(() => {
    if (!import.meta.env.DEV || screen !== "account") return;
    const traceTap = (event: PointerEvent) => {
      const hitMethods = [
        ...document.querySelectorAll<HTMLButtonElement>(".onboarding-auth-actions button"),
      ]
        .filter((button) => {
          const rect = button.getBoundingClientRect();
          return (
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom
          );
        })
        .map((button) => ({
          method: button.textContent?.includes("Apple")
            ? "apple"
            : button.textContent?.includes("Google")
              ? "google"
              : "email",
          disabled: button.disabled,
        }));
      console.info("[OnboardingAuthTap]", {
        acceptedTerms,
        hitMethods,
        targetTag: event.target instanceof Element ? event.target.tagName : "unknown",
      });
    };
    document.addEventListener("pointerdown", traceTap, true);
    return () => document.removeEventListener("pointerdown", traceTap, true);
  }, [screen, acceptedTerms]);

  async function openAuth(authMethod: "apple" | "google" | "email") {
    if (import.meta.env.DEV)
      console.info("[OnboardingAuthAction]", {
        authMethod,
        acceptedTerms,
        stage: "handler",
      });
    if (!acceptedTerms || authNavigationPending.current) return;
    authNavigationPending.current = true;
    setAuthOpening(authMethod);
    setAuthNavigationError(null);
    try {
      await navigateToOnboardingAuth({
        method: authMethod,
        acceptedTerms,
        preview: mode === "preview",
        storage: () => window.sessionStorage,
        navigate: (destination) =>
          navigate({
            ...destination,
            search: { ...destination.search, oauthError: undefined },
          }),
        trace: (stage) => {
          if (import.meta.env.DEV) console.info("[OnboardingAuthAction]", { authMethod, stage });
        },
      });
    } catch {
      setAuthNavigationError("We couldn’t open sign-in. Please try again.");
      if (import.meta.env.DEV)
        console.error("[OnboardingAuthAction]", {
          authMethod,
          stage: "navigation_failed",
        });
    } finally {
      authNavigationPending.current = false;
      setAuthOpening(null);
    }
  }

  function playNarration() {
    if (narrationPlaying) {
      stopOnboardingNarrationPreview(window, speech);
      if (narrationTimer.current !== null) window.clearTimeout(narrationTimer.current);
      setNarrationPlaying(false);
      return;
    }
    capture(AnalyticsEvent.NarrationPreviewPlayed, {
      source: "bundled_preview",
    });
    const result = startOnboardingNarrationPreview(window, speech);
    setNarrationUnavailable(result === "unavailable");
    setNarrationPlaying(result !== "unavailable");
    if (result === "unavailable") return;
    narrationTimer.current = window.setTimeout(() => setNarrationPlaying(false), 5_000);
  }

  async function commitRetake() {
    if (!retake || commitPending.current) return;
    commitPending.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await retake.save(preferences);
      if (mounted.current) retake.done();
    } catch {
      if (mounted.current)
        setSaveError("We couldn’t confirm your preferences were saved. Please try again.");
    } finally {
      commitPending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  if (retake && screen === "idea") {
    return (
      <ScreenShell
        title="Make Scenik yours."
        description="Update the kinds of journeys Scenik shapes for you."
      >
        <p>
          Your saved answers are selected where available. Changes are saved only when you choose
          Save preferences at the end.
        </p>
        <ContinueButton onClick={advance}>Retake preferences</ContinueButton>
      </ScreenShell>
    );
  }

  if (screen === "welcome" || screen === "idea") {
    return (
      <OnboardingIntroduction
        step={screen}
        onContinue={advance}
        onBack={screen === "idea" ? back : undefined}
      />
    );
  }

  if (screen === "priorities") {
    return (
      <ScreenShell
        title="What makes a drive worth taking?"
        description="Choose up to two."
        onBack={retake ? back : returning || replay ? undefined : back}
        actions={
          <ContinueButton
            disabled={!preferences.drivingPriorities.length}
            onClick={completeQuestion}
          />
        }
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={DRIVING_PRIORITY_OPTIONS}
          selected={preferences.drivingPriorities}
          max={2}
          onChange={(drivingPriorities) =>
            setPreferences((current) => ({ ...current, drivingPriorities }))
          }
        />
      </ScreenShell>
    );
  }

  if (screen === "themes") {
    return (
      <ScreenShell
        title="Where would you rather be?"
        description="Choose up to two, or leave it open."
        onBack={back}
        actions={<ContinueButton onClick={completeQuestion} />}
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={ONBOARDING_THEME_OPTIONS}
          selected={preferences.preferredThemes}
          max={2}
          onChange={(preferredThemes) =>
            setPreferences((current) => ({ ...current, preferredThemes }))
          }
        />
        {preferences.preferredThemes.length > 0 && (
          <p className="onboarding-micro-reward" aria-live="polite">
            We're getting a picture —{" "}
            {preferences.preferredThemes.slice(0, 2).join(" and ").toLowerCase()}.
          </p>
        )}
      </ScreenShell>
    );
  }

  if (screen === "moods") {
    return (
      <ScreenShell
        title="How should the road make you feel?"
        description="Choose up to two."
        onBack={back}
        actions={<ContinueButton onClick={completeQuestion} />}
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={ONBOARDING_MOOD_OPTIONS}
          selected={preferences.preferredMoods}
          max={2}
          onChange={(preferredMoods) =>
            setPreferences((current) => ({ ...current, preferredMoods }))
          }
        />
      </ScreenShell>
    );
  }

  if (screen === "discover")
    return (
      <ScreenShell
        title="What would make it worthwhile?"
        description="Choose one, or leave it open."
        onBack={back}
        actions={<ContinueButton onClick={completeQuestion} />}
        variant="question"
        progress={questionIndex}
      >
        <OnboardingDiscover
          value={canonicalPreferenceModel({
            moods: preferences.preferredMoods,
            themes: preferences.preferredThemes,
            discover: preferences.preferredDiscover,
            foodSubtype: preferences.foodSubtype,
          })}
          onChange={(v) =>
            setPreferences((p) => ({
              ...p,
              preferredDiscover: v.discover,
              foodSubtype: v.foodSubtype,
            }))
          }
        />
      </ScreenShell>
    );

  if (screen === "extra_time") {
    return (
      <ScreenShell
        title="A little more time?"
        description="How much extra time would you give a journey worth taking?"
        onBack={back}
        actions={<ContinueButton disabled={!extraTimeSelected} onClick={completeQuestion} />}
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={EXTRA_TIME_OPTIONS.map((minutes) => ({
            key: minutes,
            label: `+${minutes} min`,
          }))}
          selected={extraTimeSelected ? [preferences.preferredExtraTime] : []}
          max={1}
          onChange={(values) => {
            setExtraTimeSelected(values.length > 0);
            if (values[0])
              setPreferences((current) => ({
                ...current,
                preferredExtraTime: values[0],
              }));
          }}
        />
      </ScreenShell>
    );
  }

  if (screen === "detours") {
    return (
      <ScreenShell
        title="What would tempt you onto the longer road?"
        description="Choose up to two."
        onBack={back}
        actions={
          <ContinueButton
            disabled={!preferences.detourPriorities.length}
            onClick={completeQuestion}
          />
        }
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={DETOUR_PRIORITY_OPTIONS}
          selected={preferences.detourPriorities}
          max={2}
          onChange={(detourPriorities) =>
            setPreferences((current) => ({ ...current, detourPriorities }))
          }
        />
        {preferences.detourPriorities.length > 0 && (
          <p className="onboarding-micro-reward">Your kind of journey is taking shape.</p>
        )}
      </ScreenShell>
    );
  }

  if (screen === "occasions") {
    return (
      <ScreenShell
        title="When do you see yourself using Scenik?"
        description="Choose all that fit."
        onBack={back}
        actions={
          <ContinueButton
            disabled={!preferences.journeyOccasions.length}
            onClick={completeQuestion}
          />
        }
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={JOURNEY_OCCASION_OPTIONS}
          selected={preferences.journeyOccasions}
          max={5}
          onChange={(journeyOccasions) =>
            setPreferences((current) => ({ ...current, journeyOccasions }))
          }
        />
      </ScreenShell>
    );
  }

  if (screen === "companions") {
    return (
      <ScreenShell
        title="Who's normally along for the ride?"
        description="Optional — choose any that fit."
        onBack={back}
        actions={
          <>
            <button type="button" className="onboarding-text-action" onClick={completeQuestion}>
              Skip
            </button>
            <ContinueButton onClick={completeQuestion} />
          </>
        }
        variant="question"
        progress={questionIndex}
      >
        <PreferenceSelector
          options={TRAVEL_COMPANION_OPTIONS}
          selected={preferences.travelCompanions}
          max={4}
          onChange={(travelCompanions) =>
            setPreferences((current) => ({ ...current, travelCompanions }))
          }
        />
      </ScreenShell>
    );
  }

  if (screen === "profile_building") {
    return (
      <ScreenShell eyebrow="Built around you" title="Shaping your Scenik…" onBack={back}>
        <PersonalizationLoading journey={journey} reducedMotion={reducedMotion} />
      </ScreenShell>
    );
  }

  if (screen === "account") {
    return (
      <ScreenShell
        eyebrow="Save your preferences"
        title="Keep your Scenik."
        description="Create an account to save your driving style and start exploring."
        onBack={back}
      >
        <div className="onboarding-auth-actions">
          <label className="mb-2 flex items-start gap-3 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(event) => setAcceptedTerms(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
            />
            <span>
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
          <AppleSignInButton
            disabled={!acceptedTerms || authOpening !== null}
            onClick={() => openAuth("apple")}
          />
          <Button
            variant="outline"
            size="lg"
            disabled={!acceptedTerms || authOpening !== null}
            onClick={() => openAuth("google")}
          >
            Continue with Google
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={!acceptedTerms || authOpening !== null}
            onClick={() => openAuth("email")}
          >
            Continue with email
          </Button>
        </div>
        {authNavigationError ? (
          <p role="alert" className="text-center text-sm text-destructive">
            {authNavigationError}
          </p>
        ) : authOpening ? (
          <p role="status" className="text-center text-sm text-muted-foreground">
            {authOpening === "email"
              ? "Opening email sign-up…"
              : `Opening ${authOpening === "apple" ? "Apple" : "Google"} sign-in…`}
          </p>
        ) : null}
        <p className="onboarding-privacy-note">
          <LockKeyhole aria-hidden="true" /> Your preferences are held only for this onboarding
          session until an authenticated handoff succeeds.
        </p>
      </ScreenShell>
    );
  }

  if (screen === "ready") {
    return (
      <ScreenShell
        eyebrow="Profile ready"
        title="Your Scenik journey is ready."
        actions={
          <ContinueButton
            onClick={() => {
              moveTo(retake || handoffComplete.current ? "unlock_preview" : "account");
            }}
          >
            Continue
          </ContinueButton>
        }
        variant="reveal"
      >
        <ProfileReveal journey={journey} preferences={preferences} />
      </ScreenShell>
    );
  }

  return (
    <ScreenShell
      eyebrow={retake ? "Your Scenik" : "Your Scenik subscription"}
      title="Drive differently."
      description="Turn the journeys you’re already making into journeys worth taking."
      variant="value"
      onBack={back}
    >
      <ScenikValueBenefits />
      <button
        type="button"
        className="onboarding-text-action"
        onClick={playNarration}
        aria-pressed={narrationPlaying}
      >
        <Headphones aria-hidden="true" />{" "}
        {narrationPlaying ? "Stop audio sample" : "Hear a Scenic Narration sample"}
      </button>
      {narrationUnavailable && <p role="status">Audio sample unavailable on this device.</p>}
      {retake ? (
        <div className="onboarding-action-stack">
          <Button size="lg" disabled={saving} onClick={() => void commitRetake()}>
            {saving ? "Saving preferences…" : "Save preferences"}
          </Button>
          {saveError && <p role="alert">{saveError}</p>}
          <p className="onboarding-privacy-note">
            Your updated preferences will shape your next fresh plan. Your current journey stays as
            you left it.
          </p>
        </div>
      ) : (
        <>
          <div className="onboarding-action-stack">
            <Button size="lg" onClick={() => navigate({ to: "/pricing" })}>
              See subscription options
            </Button>
            <IntroductoryNotNow onLater={() => void navigate({ to: "/" })} />
          </div>
          <p className="onboarding-privacy-note">
            Prices and trial eligibility are verified by the store.
          </p>
        </>
      )}
    </ScreenShell>
  );
}
