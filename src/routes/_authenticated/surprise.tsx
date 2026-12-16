import { createGenerationRetryIdentity } from "@/lib/generation-retry-identity";
import { boundedGeneration, generationErrorMessage } from "@/lib/generation-feedback";
import { toast } from "sonner";
import { prepareIntroductoryDevice } from "@/lib/introductory-journey.functions";
import {
  requestIntroductoryDeviceEvidence,
  INTRODUCTORY_IOS_MESSAGE,
  INTRODUCTORY_VERIFICATION_MESSAGE,
} from "@/lib/devicecheck";
import { useSubscription } from "@/hooks/useSubscription";
import { useQueryClient } from "@tanstack/react-query";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { JourneyPreferenceFields } from "@/components/JourneyPreferenceFields";
import { canonicalPreferenceModel } from "@/lib/journey-preferences";
import { playHaptic } from "@/lib/haptics";
import { SurprisePreferencePicker } from "@/components/SurprisePreferencePicker";
import { Slider } from "@/components/ui/slider";
import { reverseGeocode } from "@/lib/routes.functions";
import { createLocationLabelResolver, originInputPresentation } from "@/lib/planner-location";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { planSurpriseJourney } from "@/lib/surprise.functions";
import { SCENIK_MOODS } from "@/lib/journey-preferences";
import {
  SURPRISE_THEMES,
  surpriseFailure,
  type SurpriseRequest,
  type SurpriseDraft,
} from "@/lib/surprise";
import {
  saveSurpriseContinuation,
  readSurpriseContinuation,
  consumeSurpriseContinuation,
} from "@/lib/planner-continuation";
import { writePlannerSession } from "@/lib/planner-session";
import { canPromoteOriginFix, recordLocationDiagnostic } from "@/lib/location-authority";
import { getFastLocation, getLocationFix } from "@/lib/geolocation";
import { LocationDisclosure } from "@/components/LocationDisclosure";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/surprise")({ component: SurprisePage });
function SurprisePage() {
  const { user } = Route.useRouteContext();
  return <SurpriseForm key={user.id} ownerId={user.id} />;
}
export function SurpriseForm({ ownerId }: { ownerId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const generate = useServerFn(planSurpriseJourney);
  const prepareDeviceFn = useServerFn(prepareIntroductoryDevice);
  const subscription = useSubscription();
  const [introductoryNotice, setIntroductoryNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<SurpriseDraft>(
    () =>
      readSurpriseContinuation(ownerId)?.draft ?? {
        origin: "",
        requested_drive_minutes: 60,
        mood: null,
        theme: null,
        foodSubtype: null,
      },
  );
  const reverseGeocodeFn = useServerFn(reverseGeocode);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);
  const [resolveLocationLabel] = useState(() =>
    createLocationLabelResolver((point) => reverseGeocodeFn({ data: point })),
  );
  const originRevision = useRef(0);
  const [disclosure, setDisclosure] = useState(false);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const generationRetry = useRef(createGenerationRetryIdentity());
  const generationAbort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  async function run(submission: SurpriseRequest) {
    if (active.current) return;
    const { request_id: initialId, ...requestData } = submission;
    const request = {
      ...requestData,
      request_id: generationRetry.current.requestId(
        ownerId,
        JSON.stringify(requestData),
        initialId,
      ),
    };
    active.current = true;
    originRevision.current++;
    setBusy(true);
    setIntroductoryNotice(null);
    setError("");
    try {
      generationAbort.current = new AbortController();
      const controller = generationAbort.current;
      const result = await boundedGeneration(controller, async () => {
        const deviceEvidence =
          subscription.data?.isPremium ||
          (subscription.data?.ownerTesting?.authorized === true &&
            subscription.data.ownerTesting.userId === ownerId)
            ? undefined
            : await requestIntroductoryDeviceEvidence(ownerId, request.request_id, (data) =>
                prepareDeviceFn({ data }),
              );
        controller.signal.throwIfAborted();
        return generate({
          data: { ...request, device_evidence: deviceEvidence },
          signal: controller.signal,
        });
      });
      void queryClient.invalidateQueries({ queryKey: ["introductory-journey"] });
      if (!mounted.current) return;
      writePlannerSession({
        ownerId: ownerId,
        planner: {
          start: result.start.address,
          end: result.end.address,
          stops: [],
          moods: result.mood.split(","),
          themes: result.theme.split(","),
          discover: result.discover,
          foodSubtype: result.foodSubtype,
          requestedExtraMinutes: result.extra_minutes,
        },
        result,
        routeSummary: result.directions,
      });
      await navigate({ to: "/plan" });
      generationRetry.current.delivered(ownerId, request.request_id);
    } catch (e) {
      if (!mounted.current) return;
      const message = generationErrorMessage(e);
      toast.error(
        /INTRODUCTORY_IOS_(REQUIRED|VERIFICATION_REQUIRED)/.test(message)
          ? message.includes("VERIFICATION")
            ? INTRODUCTORY_VERIFICATION_MESSAGE
            : INTRODUCTORY_IOS_MESSAGE
          : "We couldn’t create your journey. Please try again.",
      );
      if (/INTRODUCTORY_IOS_(REQUIRED|VERIFICATION_REQUIRED)/.test(message)) {
        setIntroductoryNotice(
          message.includes("VERIFICATION")
            ? INTRODUCTORY_VERIFICATION_MESSAGE
            : INTRODUCTORY_IOS_MESSAGE,
        );
      } else if (message.includes("SCENIK_SUBSCRIPTION_REQUIRED")) {
        saveSurpriseContinuation(ownerId, request);
        await navigate({ to: "/pricing", search: { from: "surprise" } });
      } else setError(message);
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    const request = consumeSurpriseContinuation(ownerId);
    if (request) void run(request);
    return () => {
      mounted.current = false;
      generationAbort.current?.abort();
    };
    // Consume synchronously once. The server rechecks authority on every generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId]);
  async function locate() {
    if (locating) return;
    const revision = ++originRevision.current;
    setDisclosure(false);
    setLocating(true);
    setError("");
    try {
      const p = await getFastLocation(true);
      if (!mounted.current || revision !== originRevision.current) return;
      setLocationLabel(null);
      setDraft((d) => ({ ...d, origin: `${p.lat},${p.lng}` }));
      recordLocationDiagnostic(p);
      void getLocationFix(true)
        .then((accurate) => {
          if (
            !mounted.current ||
            !canPromoteOriginFix(p, accurate, revision === originRevision.current, active.current)
          )
            return;
          const promotedRevision = ++originRevision.current;
          setLocationLabel(null);
          setDraft((d) => ({ ...d, origin: `${accurate.lat},${accurate.lng}` }));
          recordLocationDiagnostic(accurate);
          void resolveLocationLabel(accurate).then((label) => {
            if (mounted.current && promotedRevision === originRevision.current)
              setLocationLabel(label);
          });
        })
        .catch(() => {});
      const label = await resolveLocationLabel(p);
      if (mounted.current && revision === originRevision.current) setLocationLabel(label);
    } catch {
      if (mounted.current && revision === originRevision.current) setError("LOCATION_UNAVAILABLE");
    } finally {
      if (mounted.current) setLocating(false);
    }
  }
  return (
    <main className="surprise-screen mx-auto w-full min-w-0 max-w-xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="mb-8 max-w-md">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Surprise me</p>
        <h1 className="mt-3 font-serif text-4xl leading-[1.08] tracking-tight text-ink sm:text-5xl">
          Where will the road take you?
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted-foreground">
          Give Scenik a little time and a feeling. We’ll find somewhere worth going.
        </p>
      </header>
      <form
        className="rounded-3xl border border-border bg-card p-5 shadow-paper sm:p-8"
        onSubmit={(e) => {
          e.preventDefault();
          void playHaptic("start");
          void run({ ...draft, request_id: crypto.randomUUID() });
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-8">
          <div>
            <AddressAutocomplete
              id="surprise-origin"
              label="Starting from"
              providerEnabled={
                !!subscription.data?.isPremium ||
                (subscription.data?.ownerTesting?.authorized === true &&
                  subscription.data.ownerTesting.userId === ownerId)
              }
              {...originInputPresentation(draft.origin, locationLabel)}
              onChange={(value) => {
                originRevision.current++;
                setLocationLabel(null);
                setDraft({ ...draft, origin: value });
              }}
              placeholder="Town, address or postcode"
            />
            <button
              type="button"
              className="min-h-11 text-sm text-primary"
              disabled={locating}
              onClick={() => setDisclosure(true)}
            >
              {locating ? "Locating…" : "Use my current location"}
            </button>
          </div>
          <div className="surprise-time rounded-2xl border border-primary/10 bg-background p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label id="surprise-time-label" className="font-serif text-xl text-ink">
                How long have you got?
              </label>
              <output
                className="font-serif text-4xl leading-none tabular-nums text-primary"
                aria-live="off"
              >
                {draft.requested_drive_minutes} <span className="text-base">min</span>
              </output>
            </div>
            <p id="surprise-time-description" className="mt-1 text-xs text-muted-foreground">
              One-way drive · leave time for the way home.
            </p>
            <Slider
              aria-labelledby="surprise-time-label"
              aria-describedby="surprise-time-description"
              aria-valuetext={`${draft.requested_drive_minutes} minutes one way`}
              min={15}
              max={180}
              step={5}
              value={[draft.requested_drive_minutes]}
              onValueChange={([minutes]) =>
                setDraft({ ...draft, requested_drive_minutes: minutes })
              }
              className="my-4 min-h-11"
            />
            <div className="flex justify-between text-xs text-muted-foreground" aria-hidden="true">
              <span>15 min</span>
              <span>180 min</span>
            </div>
            <p className="mt-4 font-serif text-sm italic text-ink">
              A little further. A little more to discover.
            </p>
          </div>
          <JourneyPreferenceFields
            surprise
            value={canonicalPreferenceModel({
              moods: draft.mood?.split(",") ?? [],
              themes: draft.theme?.split(",") ?? [],
              discover: draft.discover,
              foodSubtype: draft.foodSubtype,
            })}
            onChange={(v) =>
              setDraft({
                ...draft,
                mood: v.moods.join(", ") || null,
                theme: v.themes.join(", ") || null,
                discover: v.discover,
                foodSubtype: v.foodSubtype,
              })
            }
          />
          <Button
            type="submit"
            className="min-h-14 w-full rounded-2xl font-serif text-xl shadow-stamp"
            disabled={busy || locating || draft.origin.trim().length < 2}
          >
            {busy ? "Finding your surprise…" : "Surprise me"}
          </Button>
        </fieldset>
      </form>
      {introductoryNotice && (
        <p role="status" className="mt-4 rounded-xl border border-border p-4 text-sm">
          {introductoryNotice}
        </p>
      )}
      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-border p-3 text-sm">
          <p>
            {error === "LOCATION_UNAVAILABLE"
              ? "Location unavailable. Enter a starting point instead."
              : surpriseFailure(error)}
          </p>
          {error.includes("SURPRISE_NO_THEME") && (
            <Button
              variant="outline"
              className="mt-2"
              onClick={() => {
                setDraft({ ...draft, theme: null });
                setError("");
              }}
            >
              Try without this theme
            </Button>
          )}
          {/SURPRISE_NO_RESULT|SURPRISE_BUDGET/.test(error) &&
            draft.requested_drive_minutes < 180 && (
              <Button
                variant="outline"
                className="mt-2"
                onClick={() => {
                  setDraft({
                    ...draft,
                    requested_drive_minutes: Math.min(180, draft.requested_drive_minutes + 30),
                  });
                  setError("");
                }}
              >
                Try a longer drive
              </Button>
            )}
        </div>
      )}
      <LocationDisclosure
        open={disclosure}
        onOpenChange={setDisclosure}
        onAllow={() => void locate()}
      />
    </main>
  );
}
