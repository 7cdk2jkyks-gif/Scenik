import { completedJourneyMetrics } from "@/lib/completed-journey-metrics";
import { JourneyMemoryCompletionPrompt } from "@/components/JourneyMemoryCompletionPrompt";
import { JourneyMemoriesIntro } from "@/components/JourneyMemoriesIntro";
import { NavigationDiscovery } from "@/components/NavigationDiscovery";
import { positionedDiscoveries } from "@/lib/navigation-discovery";
import {
  activeJourneyMemory,
  bindActiveJourneyOwner,
  clearActiveJourney,
} from "@/lib/active-journey-native";
import {
  checkpointSchema,
  CHECKPOINT_LIFETIME_MS,
  type ActiveJourneyCheckpoint,
  type CheckpointEvent,
} from "@/lib/active-journey-checkpoint";
import { authorizeActiveJourneyRecovery } from "@/lib/active-journey-recovery.functions";
import { withNavigationDeadline } from "@/lib/navigation-deadline";
import { recordNavigationTiming } from "@/lib/navigation-timing";
import { createNavigationCuePlayback } from "@/lib/navigation-cue-playback";
import type { SpeechPlaybackState } from "@/lib/local-speech";
import { createGenerationRetryIdentity } from "@/lib/generation-retry-identity";
import { JourneyMemoryEditor } from "@/components/JourneyMemoryEditor";
import { prepareJourneyImage, type JourneyImageData } from "@/lib/journey-memory-image";
import { FeaturedDiscoveryCard } from "@/components/DiscoveryDetailSheet";
import { boundedGeneration, generationErrorMessage } from "@/lib/generation-feedback";
import { prepareIntroductoryDevice } from "@/lib/introductory-journey.functions";
import {
  requestIntroductoryDeviceEvidence,
  INTRODUCTORY_IOS_MESSAGE,
  INTRODUCTORY_VERIFICATION_MESSAGE,
} from "@/lib/devicecheck";
import { journeyEndpointLabel, resumedJourneyLabel } from "@/lib/journey-presentation";
import { useIntroductoryJourney } from "@/hooks/useIntroductoryJourney";
import { resumeIntroductoryJourney } from "@/lib/introductory-journey.functions";
import { JourneyPreferenceFields } from "@/components/JourneyPreferenceFields";
import { canonicalPreferenceModel } from "@/lib/journey-preferences";
import { PreferenceMenuContent } from "@/components/PreferenceMenuContent";
import { EducationHint } from "@/components/education/EducationHint";
import { createLocationLabelResolver, originInputPresentation } from "@/lib/planner-location";
import {
  readPlannerContinuation,
  savePlannerContinuation,
  consumePlannerContinuation,
} from "@/lib/planner-continuation";
import { recoverNavigationRoute } from "@/lib/navigation-reroute.functions";
import type { ComputedDirections } from "@/lib/google-maps.server";
import { maneuverText, maneuverLabel, navigationCue } from "@/lib/navigation-guidance";
import { ActiveNavigationDialog } from "@/components/ActiveNavigationDialog";
import { createFileRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState, useRef, useEffect, useMemo, useLayoutEffect, useCallback } from "react";
import { ChevronDown } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { authorizeLiveNarration } from "@/lib/narration-access.functions";
import { requestPremiumSpeech } from "@/lib/premium-speech.functions";
import { getMyScenikVoice } from "@/lib/voice-preferences.functions";
import { DEFAULT_SCENIK_VOICE, scenikVoiceQueryKey } from "@/lib/scenik-voice";
import { planScenicRoute, saveRoute, reverseGeocode } from "@/lib/routes.functions";
import { transitionMyJourneyHistory } from "@/lib/journey-history.functions";
import { persistJourneyTransitionWithRetry } from "@/lib/journey-history";
import { SCENIK_MOODS, SCENIK_THEMES } from "@/lib/journey-preferences";
import {
  saveSearch,
  listSavedSearches,
  deleteSavedSearch,
  clearAllSavedSearches,
} from "@/lib/searches.functions";
import { createRoadReport, listRoadReports, deleteRoadReport } from "@/lib/reports.functions";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  ScenicMap,
  type RouteSummary,
  type LocationPermission,
  type RouteProgress,
  type StepProgress,
  type RoadReportMarker,
} from "@/components/ScenicMap";
import { ActiveNavigationMap } from "@/components/ActiveNavigationMap";
import { useTrafficOverlay } from "@/hooks/useTrafficOverlay";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import {
  MapPin,
  Bookmark,
  Loader2,
  Navigation,
  RefreshCw,
  AlertTriangle,
  ThumbsUp,
  ThumbsDown,
  Meh,
  Check,
  LocateFixed,
  LocateOff,
  Volume2,
  VolumeX,
  X,
  History,
  Trash2,
  Camera,
  Construction,
  AlertOctagon,
  AlertCircle,
  TrafficCone,
  Gauge,
  Route as RouteIcon,
  Crosshair,
  Plus,
  Leaf,
  Landmark,
  Heart,
  Sparkles,
  Shuffle,
  Compass,
  MapPinned,
  Star,
  Award,
  Waves,
  Eye,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDistance, formatSpeed, useUnits } from "@/lib/units";
import { capture } from "@/lib/analytics/client";
import { classifyRouteGenerationError } from "@/lib/analytics/error-classifier";
import { AnalyticsEvent } from "@/lib/analytics/events";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { saveLastPlan, loadLastPlan } from "@/lib/offline-cache";
import { LastPlanHydrationGate } from "@/lib/last-plan-hydration";
import { JOURNEY_SKETCH_STAGES, JOURNEY_SKETCH_STAGE_COPY } from "@/lib/journey-sketch";
import {
  cachedPlannerState,
  restoredPlannerState,
  type CachedPlannerState,
} from "@/lib/last-plan-presentation";
import {
  journeyAllowancePresentation,
  journeyCtaLabel,
  journeyGenerationPath,
  journeyMode,
  journeyRequestIdentity,
  JourneyRequestPublicationCoordinator,
  normalizeJourneyPreferences,
  type JourneyRequestToken,
} from "@/lib/journey-mode";
import { OfflineBanner } from "@/components/OfflineBanner";
import { canPromoteOriginFix, recordLocationDiagnostic } from "@/lib/location-authority";
import { getFastLocation, getLocationFix } from "@/lib/geolocation";
import { getPlatform, isNativePlatform } from "@/lib/native";
import { playHaptic } from "@/lib/haptics";
import { OfflineUpgradeBanner } from "@/components/OfflineUpgradeBanner";
import { LocationDisclosure } from "@/components/LocationDisclosure";
import { InternalRouteDiagnostics } from "@/components/InternalRouteDiagnostics";
import { useSubscription } from "@/hooks/useSubscription";
import { normalizeVisibleCategories } from "@/lib/scenic-score";
import { applyRetainedRouteUpgrade } from "@/lib/route-upgrade";
import {
  mapRemainingDurationSeconds,
  selectedRoutePresentation,
  timeBudgetExplanation,
} from "@/lib/route-presentation";
import { journeyEvidenceLine } from "@/lib/journey-naming";
import { JOURNEY_REVEAL_STAGE_COUNT, journeyRevealDelays } from "@/lib/journey-reveal";
import {
  discoveryPresentationState,
  featuredJourneyDiscoveries,
  rankJourneyDiscoveries,
  type JourneyTimelineEvent,
} from "@/lib/journey-timeline";
import { beginArrivalTracking, observeArrival } from "@/lib/journey-completion";
import {
  applyJourneyCompletion,
  loadAchievementProgress,
  saveAchievementProgress,
  type JourneyAchievement,
} from "@/lib/journey-achievements";
import { buildJourneySummary, type JourneySummary } from "@/lib/journey-summary";
import {
  loadNarrationPreferences,
  selectNarrationEvent,
  type NarrationPreferences,
} from "@/lib/scenic-narration";
import {
  activateNavigationLifecycle,
  applyNavigationReplacementTransition,
  applyTerminalNavigationTransition,
  beginNavigationSession,
  createBrowserSpeechBoundary,
  createNavigationAsyncCoordinator,
  createNavigationSessionGuard,
  deactivateNavigationAsyncLifecycle,
  navigationSessionCanSpeak,
  speakDuringActiveNavigation,
  type LocalSpeechBoundary,
  type NavigationSpeechEndReason,
} from "@/lib/local-speech";
import { createPremiumSpeechBoundary, type PremiumSpeechBoundary } from "@/lib/premium-speech";
import {
  plannerSessionRevision,
  readPlannerSession,
  writePlannerSession,
  startNewPlannerDraft,
} from "@/lib/planner-session";
import { prependSavedRoute, savedRoutesQueryKey } from "@/lib/saved-routes-query";

import { getMyPlannerDefaults } from "@/lib/onboarding.functions";
import {
  initialPlannerDefaults,
  loadPlannerDefaults,
  type AccountPlannerDefaults,
} from "@/lib/planner-defaults";

const authenticatedRouteApi = getRouteApi("/_authenticated");

type Rating = "excellent" | "average" | "poor";
const MISSING_OPTIONS = [
  "Better scenery",
  "Less traffic",
  "More landmarks",
  "More viewpoints",
  "Other",
];

const REPORT_KINDS: Array<{
  id: RoadReportMarker["kind"];
  label: string;
  Icon: typeof Camera;
  hint: string;
}> = [
  {
    id: "camera",
    label: "Speed camera",
    Icon: Camera,
    hint: "Fixed or mobile camera",
  },
  {
    id: "closure",
    label: "Road closed",
    Icon: AlertOctagon,
    hint: "Blocked, no through traffic",
  },
  {
    id: "works",
    label: "Road works",
    Icon: Construction,
    hint: "Lane closures, repairs",
  },
  {
    id: "hazard",
    label: "Hazard",
    Icon: AlertCircle,
    hint: "Debris, accident, flooding",
  },
];

function ReportDialog({
  target,
  onCancel,
  onSubmit,
  submitting,
}: {
  target: { lat: number; lng: number } | null;
  onCancel: () => void;
  onSubmit: (kind: RoadReportMarker["kind"], note: string) => void;
  submitting: boolean;
}) {
  const [kind, setKind] = useState<RoadReportMarker["kind"]>("camera");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (target) {
      setKind("camera");
      setNote("");
    }
  }, [target]);
  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => {
        if (!o) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif">Report on the road</DialogTitle>
          <DialogDescription>Help other drivers by flagging what's at this spot.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {REPORT_KINDS.map(({ id, label, Icon, hint }) => {
            const active = kind === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setKind(id)}
                className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-xs transition ${
                  active
                    ? "border-primary bg-primary/5"
                    : "border-border bg-background hover:border-primary/40"
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? "text-primary" : "text-muted-foreground"}`} />
                <span className="font-medium text-ink">{label}</span>
                <span className="text-[10px] text-muted-foreground">{hint}</span>
              </button>
            );
          })}
        </div>
        <Textarea
          placeholder="Add a note (optional, max 280 chars)"
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 280))}
          rows={3}
        />
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={() => onSubmit(kind, note)} disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reporting…
              </>
            ) : (
              "Submit report"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RouteFeedback({ routeKey }: { routeKey: string }) {
  const [rating, setRating] = useState<Rating | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);

  // Reset when a new route is generated
  const lastKey = useRef(routeKey);
  if (lastKey.current !== routeKey) {
    lastKey.current = routeKey;
    if (rating || submitted) {
      setRating(null);
      setMissing([]);
      setSubmitted(false);
    }
  }

  const toggleMissing = (v: string) => {
    setMissing((m) => (m.includes(v) ? m.filter((x) => x !== v) : [...m, v]));
  };

  const submitPoor = () => {
    setSubmitted(true);
    capture(AnalyticsEvent.RouteFeedbackSubmitted, {
      rating: "poor",
      missing_options: missing,
      route_key: routeKey,
    });
    toast.success("Thanks — we'll use this to improve your next route.");
  };

  if (submitted) {
    return (
      <div className="mt-6 flex items-center gap-2 rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">
        <Check className="h-4 w-4 text-primary" /> Thanks for the feedback!
      </div>
    );
  }

  return (
    <div className="mt-6 rounded-xl border border-border bg-background p-4">
      <h3 className="font-serif text-sm font-semibold uppercase tracking-widest text-muted-foreground">
        How was this route?
      </h3>
      <div className="mt-3 flex flex-wrap gap-2">
        {[
          { id: "excellent" as const, label: "Excellent", Icon: ThumbsUp },
          { id: "average" as const, label: "Average", Icon: Meh },
          { id: "poor" as const, label: "Poor", Icon: ThumbsDown },
        ].map(({ id, label, Icon }) => {
          const active = rating === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setRating(id);
                if (id !== "poor") {
                  setSubmitted(true);
                  capture(AnalyticsEvent.RouteFeedbackSubmitted, {
                    rating: id,
                    missing_options: [],
                    route_key: routeKey,
                  });
                  toast.success("Thanks for the feedback!");
                }
              }}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium transition ${
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-ink hover:border-primary/50"
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          );
        })}
      </div>

      {rating === "poor" && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-sm font-medium text-ink">What was missing?</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {MISSING_OPTIONS.map((opt) => {
              const id = `missing-${opt}`;
              return (
                <label
                  key={opt}
                  htmlFor={id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-background p-2.5 text-sm hover:border-primary/50"
                >
                  <Checkbox
                    id={id}
                    checked={missing.includes(opt)}
                    onCheckedChange={() => toggleMissing(opt)}
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
          </div>
          <Button size="sm" className="mt-4" onClick={submitPoor} disabled={missing.length === 0}>
            Submit feedback
          </Button>
        </div>
      )}
    </div>
  );
}

function friendlyError(msg: string): string {
  if (/NO_QUALIFYING_SCENIC_ROUTE/.test(msg))
    return "We couldn’t find a qualifying scenic route within your extra time. No introductory journey has been used.";
  if (/SCENIK_SUBSCRIPTION_REQUIRED/.test(msg))
    return "A Scenik subscription is required to create a new live journey.";
  if (/FREE_LIMIT_REACHED/.test(msg))
    return "We couldn't authorize another live journey right now. Please check your subscription.";
  if (/PREMIUM_REQUIRED:multi_stop/.test(msg))
    return "Multi-stop planning requires a Scenik subscription.";
  if (/ROUTE_GENERATION_METERING_READ_FAILED/.test(msg))
    return "We couldn't verify your route allowance right now. Please try again.";
  if (/ROUTE_GENERATION_METERING_INSERT_FAILED/.test(msg))
    return "We couldn't record this route generation safely. Please try again.";
  if (/MAPS_NOT_CONFIGURED/.test(msg))
    return "Route service configuration error (MAPS_NOT_CONFIGURED). The server Google Maps key is unavailable.";
  if (/GEOCODING_ZERO_RESULTS/.test(msg))
    return "We couldn't find one of those locations. Please check the addresses and try again.";
  if (/GEOCODING_REQUEST_DENIED|GEOCODING_QUOTA_EXCEEDED|GEOCODING_FAILED/.test(msg))
    return "We couldn't look up those locations right now. Please try again.";
  if (/DIRECTIONS_FAILED/.test(msg))
    return "We couldn't calculate directions right now. Please try again.";
  if (/BASELINE_ROUTE_UNAVAILABLE|MALFORMED_ROUTE_DURATION/.test(msg))
    return "We couldn't measure a reliable fastest route right now. Please try again.";
  if (/SCORING_FAILED/.test(msg))
    return "We calculated the route but couldn't compare its scenic score. Please try again.";
  if (/Failed to fetch|NetworkError|network|fetch failed/i.test(msg)) {
    return "Please check your internet connection and try again.";
  }
  if (/NETWORK/.test(msg)) return "Please check your internet connection and try again.";
  if (/AI_INVALID/.test(msg))
    return "We couldn't understand your request. Please provide more detail.";
  if (/AI_RATE_LIMIT/.test(msg))
    return "We're handling lots of trips right now — please try again in a moment.";
  if (/AI_CREDITS/.test(msg))
    return "Route generation is temporarily unavailable. Please try again later.";
  if (/GEOCODE_NOT_FOUND:(.+)/.test(msg)) {
    const m = msg.match(/GEOCODE_NOT_FOUND:(.+)/);
    return `We couldn't find "${m?.[1] ?? "that location"}". Please try a different address.`;
  }
  if (/GEOCODE_FAILED|AI_FAILED/.test(msg)) {
    return "We couldn't generate a route right now. Please try again.";
  }
  return "We couldn't generate a route right now. Please try again.";
}

// Distance formatting now comes from src/lib/units.ts via the useUnits() hook (component-scoped).

function formatEta(seconds: number): string {
  if (!isFinite(seconds) || seconds <= 0) return "—";
  const arrival = new Date(Date.now() + seconds * 1000);
  const hh = arrival.getHours();
  const mm = arrival.getMinutes().toString().padStart(2, "0");
  const hr = Math.floor(seconds / 3600);
  const min = Math.round((seconds % 3600) / 60);
  const dur = hr > 0 ? `${hr} hr ${min} min` : `${min} min`;
  return `${hh}:${mm} · ${dur}`;
}

export const Route = createFileRoute("/_authenticated/plan")({
  validateSearch: (search: Record<string, unknown>): { included?: boolean } =>
    search.included === true || search.included === "true" ? { included: true } : {},
  loader: ({ context, abortController }) =>
    loadPlannerDefaults({
      ownerId: context.user.id,
      hasSession: readPlannerSession(context.user.id) !== null,
      signal: abortController.signal,
      readAccount: () => getMyPlannerDefaults(),
    }),
  staleTime: 0,
  preloadStaleTime: 0,
  component: PlannerEntry,
});

const MOODS = [...SCENIK_MOODS];
const THEMES = [...SCENIK_THEMES];

type PlanResult = Awaited<ReturnType<typeof planScenicRoute>> & {
  plannerState?: CachedPlannerState;
  resumedIntroductory?: { generatedAt: string | null };
  discover?: string | null;
  foodSubtype?: string | null;
  surprise?: {
    destinationName: string;
    destinationPlaceId: string;
    requestedDriveMinutes: number;
    reason: string;
  };
};

const LOADING_STAGES = JOURNEY_SKETCH_STAGES.map((stage) => JOURNEY_SKETCH_STAGE_COPY[stage]);

function revealClass(visible: boolean) {
  return visible
    ? "translate-y-0 scale-100 opacity-100"
    : "pointer-events-none translate-y-2 scale-[0.99] opacity-0";
}

function JourneyLoadingExperience({ stage }: { stage: number }) {
  return (
    <div className="flex h-full min-h-72 flex-col items-center justify-center px-6 text-center">
      <div className="relative flex h-20 w-20 items-center justify-center">
        <div className="absolute inset-0 animate-ping rounded-full bg-primary/10 motion-reduce:animate-none" />
        <div className="absolute inset-2 animate-pulse rounded-full border border-primary/30 bg-background motion-reduce:animate-none" />
        <Compass className="relative h-8 w-8 animate-[spin_8s_linear_infinite] text-primary motion-reduce:animate-none" />
      </div>
      <p className="mt-5 font-serif text-xl font-semibold text-ink" aria-live="polite">
        {LOADING_STAGES[stage]}
      </p>
      <div className="mt-5 flex gap-2" aria-hidden="true">
        {LOADING_STAGES.map((_, index) => (
          <span
            key={index}
            className={`h-1.5 rounded-full transition-all duration-500 ${
              index <= stage ? "w-7 bg-primary" : "w-2 bg-border"
            }`}
          />
        ))}
      </div>
      <p className="mt-4 max-w-sm text-xs leading-relaxed text-muted-foreground">
        Scenik is comparing verified places, route character and your time allowance.
      </p>
    </div>
  );
}

function scoreLabel(score: number) {
  if (score >= 90) return "Exceptional";
  if (score >= 80) return "Outstanding";
  if (score >= 70) return "Excellent";
  if (score >= 60) return "Good";
  if (score >= 40) return "Fair";
  return "Limited";
}

function journeyTimeLabel(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) return `${minutes} min`;
  return remainder === 0 ? `${hours} hr` : `${hours} hr ${remainder} min`;
}

function completedDurationLabel(seconds: number) {
  const minutes = Math.max(0, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) return `${remainder} min`;
  return `${hours} hr ${remainder.toString().padStart(2, "0")} min`;
}

function scoreBarClass(percentage: number) {
  if (percentage >= 90) return "bg-emerald-800";
  if (percentage >= 80) return "bg-emerald-600";
  if (percentage >= 70) return "bg-amber-500";
  if (percentage >= 60) return "bg-orange-500";
  return "bg-red-700";
}

function PlannerEntry() {
  const { user } = authenticatedRouteApi.useRouteContext();
  const accountDefaults = Route.useLoaderData();
  const { included } = Route.useSearch();
  return (
    <PlanPage
      key={`${user.id}:${included ? "included" : "planner"}`}
      accountDefaults={accountDefaults}
      reopenIncluded={included}
    />
  );
}

export function PlanPage({
  accountDefaults,
  reopenIncluded = false,
}: { accountDefaults?: AccountPlannerDefaults | null; reopenIncluded?: boolean } = {}) {
  const { cacheOwnerActivated, user } = authenticatedRouteApi.useRouteContext();
  const authenticatedUserId = user?.id ?? "";
  const sessionSnapshotRef = useRef(
    readPlannerSession<PlanResult>(authenticatedUserId) ??
      (() => {
        const pending = readPlannerContinuation(authenticatedUserId);
        return pending
          ? {
              planner: pending.planner,
              result: null,
              routeSummary: null,
              revision: 0,
            }
          : null;
      })(),
  );
  const initialSessionSnapshot = sessionSnapshotRef.current;
  const initialDefaults = useRef(
    initialPlannerDefaults({
      ownerId: authenticatedUserId,
      session: initialSessionSnapshot?.planner,
      account: accountDefaults,
    }),
  ).current;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const units = useUnits();

  const formatKm = (m: number) => formatDistance(m, units);
  const planFn = useServerFn(planScenicRoute);
  const prepareDeviceFn = useServerFn(prepareIntroductoryDevice);
  const transitionJourneyHistoryFn = useServerFn(transitionMyJourneyHistory);
  const recoverRouteFn = useServerFn(recoverNavigationRoute);

  const saveFn = useServerFn(saveRoute);
  const reverseGeocodeFn = useServerFn(reverseGeocode);
  const saveSearchFn = useServerFn(saveSearch);
  const listSearchesFn = useServerFn(listSavedSearches);
  const deleteSearchFn = useServerFn(deleteSavedSearch);
  const clearAllSearchesFn = useServerFn(clearAllSavedSearches);
  const createReportFn = useServerFn(createRoadReport);
  const listReportsFn = useServerFn(listRoadReports);
  const deleteReportFn = useServerFn(deleteRoadReport);

  const [start, setStartValue] = useState(initialSessionSnapshot?.planner.start ?? "");
  const [startLabel, setStartLabel] = useState<string | null>(
    initialSessionSnapshot?.planner.startLabel ?? null,
  );
  const originRevision = useRef(0);
  const originMounted = useRef(true);
  useEffect(() => {
    originMounted.current = true;
    return () => {
      originMounted.current = false;
    };
  }, []);
  function setStart(value: string | ((previous: string) => string)) {
    originRevision.current++;
    setStartLabel(null);
    setStartValue(value);
  }
  const [resolveLocationLabel] = useState(() =>
    createLocationLabelResolver((point) => reverseGeocodeFn({ data: point })),
  );
  const [end, setEnd] = useState(initialSessionSnapshot?.planner.end ?? "");
  const [stops, setStops] = useState<string[]>(initialSessionSnapshot?.planner.stops ?? []);
  const [locating, setLocating] = useState(false);
  const [startLocationMessage, setStartLocationMessage] = useState<{
    kind: "error" | "warning";
    text: string;
  } | null>(null);
  const [moods, setMoods] = useState<string[]>(initialDefaults.moods);
  const [themes, setThemes] = useState<string[]>(initialDefaults.themes);
  const [discover, setDiscover] = useState<string | null>(initialDefaults.discover ?? null);
  const [foodSubtype, setFoodSubtype] = useState<string | null>(
    initialDefaults.foodSubtype ?? null,
  );
  const [extra, setExtra] = useState(initialDefaults.requestedExtraMinutes);
  const [planPending, setPlanPending] = useState(false);
  const generationBusy = useRef(false);
  const requestCoordinatorRef = useRef<JourneyRequestPublicationCoordinator | null>(null);
  if (!requestCoordinatorRef.current)
    requestCoordinatorRef.current = new JourneyRequestPublicationCoordinator();
  const currentJourneyMode = journeyMode({
    discover,
    mood: moods.join(", "),
    theme: themes.join(", "),
    extraMinutes: extra,
  });
  const [result, setResult] = useState<PlanResult | null>(initialSessionSnapshot?.result ?? null);
  const [navOpen, setNavOpen] = useState(false);
  const [memoriesIntro, setMemoriesIntro] = useState(
    Boolean(initialSessionSnapshot?.result?.surprise),
  );
  const memoriesIntroOffered = useRef(false);
  const navigationStartedAt = useRef<number | null>(null);
  const [memoryNavigationSeconds, setMemoryNavigationSeconds] = useState<number | undefined>();
  const [recoveryOffer, setRecoveryOffer] = useState<ActiveJourneyCheckpoint | null>(null);
  const [resumePending, setResumePending] = useState(false);
  const resumeBusy = useRef(false);
  const checkpointIntent = useRef(0);
  const checkpointRef = useRef<ActiveJourneyCheckpoint | null>(null);
  const restoringResultRef = useRef<PlanResult | null>(null);
  const [minimumFixTimestamp, setMinimumFixTimestamp] = useState(0);
  const authorizeRecoveryFn = useServerFn(authorizeActiveJourneyRecovery);
  const activeProgressOwner = useRef(false);
  activeProgressOwner.current = navOpen;
  const [recoveryDirections, setRecoveryDirections] = useState<ComputedDirections | null>(null);
  useEffect(() => {
    if (result !== restoringResultRef.current) setRecoveryDirections(null);
  }, [result]);
  const [rerouteStatus, setRerouteStatus] = useState<string | null>(null);
  const rerouteBusyRef = useRef(false);
  const rerouteAttemptRef = useRef<object | null>(null);
  const rerouteLastRef = useRef(-Infinity);
  const [resultGenerationPath, setResultGenerationPath] = useState<
    ReturnType<typeof journeyGenerationPath> | undefined
  >(() =>
    initialSessionSnapshot?.result
      ? journeyGenerationPath({
          mood: initialSessionSnapshot.planner.moods.join(", "),
          theme: initialSessionSnapshot.planner.themes.join(", "),
          extraMinutes: initialSessionSnapshot.planner.requestedExtraMinutes,
        })
      : undefined,
  );
  const [journeyIntroOpen, setJourneyIntroOpen] = useState(false);
  const [revealStage, setRevealStage] = useState(JOURNEY_REVEAL_STAGE_COUNT - 1);
  const selectedRoute = useMemo(
    () =>
      selectedRoutePresentation(
        navOpen && recoveryDirections ? { directions: recoveryDirections } : result,
      ),
    [result, recoveryDirections, navOpen],
  );
  const selectedRouteIdentity = selectedRoute?.identityFingerprint;
  const budgetExplanation = useMemo(
    () =>
      result
        ? timeBudgetExplanation(
            result.measuredExtraTimeSeconds,
            result.extra_minutes,
            result.fullAllowanceSearchCompleted ?? false,
            result.timeTargetOutcome,
          )
        : null,
    [result],
  );
  const evidenceLine = useMemo(
    () =>
      result
        ? journeyEvidenceLine({
            evidence: result.evidenceSummary?.counts,
            themes: result.theme,
            discoveries: result.journeyTimeline,
          })
        : "",
    [result],
  );
  const topDiscoveries = useMemo(
    () =>
      rankJourneyDiscoveries(
        result?.journeyTimeline,
        {
          moods: result?.mood,
          themes: result?.theme,
          discover: result?.plannerState?.discover ?? result?.discover,
          foodSubtype: result?.plannerState?.foodSubtype ?? result?.foodSubtype,
        },
        4,
      ),
    [result],
  );
  const featuredDiscoveries = useMemo(
    () =>
      featuredJourneyDiscoveries(
        result?.journeyTimeline,
        {
          moods: result?.mood,
          themes: result?.theme,
          discover: result?.plannerState?.discover ?? result?.discover,
          foodSubtype: result?.plannerState?.foodSubtype ?? result?.foodSubtype,
        },
        4,
      ),
    [result],
  );
  const discoveryPresentation = useMemo(
    () => discoveryPresentationState(result?.journeyTimeline, result?.highlights),
    [result],
  );
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(() =>
    initialSessionSnapshot?.routeSummary
      ? (initialSessionSnapshot.routeSummary as RouteSummary)
      : null,
  );
  const [mapError, setMapError] = useState<string | null>(null);
  const [introductoryNotice, setIntroductoryNotice] = useState<string | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [navError, setNavError] = useState<string | null>(null);
  const [locStatus, setLocStatus] = useState<LocationPermission>("prompt");
  const [locMessage, setLocMessage] = useState<string | null>(null);
  const [currentUserLocation, setCurrentUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [locEnabled, setLocEnabled] = useState(false);
  const [progress, setProgress] = useState<RouteProgress | null>(null);
  const [stepProgress, setStepProgress] = useState<StepProgress | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [narrationPreferences, setNarrationPreferences] = useState<NarrationPreferences>(() =>
    loadNarrationPreferences(typeof window === "undefined" ? null : window.localStorage),
  );
  const { showTraffic, toggleTraffic } = useTrafficOverlay();
  const [reportTarget, setReportTarget] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [speedKmh, setSpeedKmh] = useState<number | null>(null);
  const [clearSearchesOpen, setClearSearchesOpen] = useState(false);
  const [navLocGateDismissed, setNavLocGateDismissed] = useState(false);
  const [locRetryKey, setLocRetryKey] = useState(0);
  const [locationDisclosureOpen, setLocationDisclosureOpen] = useState(false);
  const pendingLocationActionRef = useRef<"start" | "nav" | null>(null);
  const startLocationActiveRef = useRef(false);

  const retryLocation = () => {
    setLocMessage(null);
    setLocStatus("prompt");
    setLocEnabled(true);
    setLocRetryKey((k) => k + 1);
    // Kick the OS prompt from this user gesture — some browsers/WebViews won't
    // re-prompt via watchPosition alone after a prior denial.
    getFastLocation(true)
      .then((c) => {
        setCurrentUserLocation(c);
        setLocStatus("granted");
        setLocMessage(null);
      })
      .catch(() => {
        /* ScenicMap's watch will report the accurate status/message. */
      });
  };

  function allowLocation() {
    setLocationDisclosureOpen(false);
    setLocEnabled(true);
    try {
      localStorage.setItem("scenik.locationDisclosed", "1");
    } catch {
      /* ignore */
    }
    const action = pendingLocationActionRef.current;
    pendingLocationActionRef.current = null;
    if (action === "start") {
      actuallyUseCurrentLocationForStart();
    } else if (action === "nav") {
      actuallyOpenNav();
    }
  }

  async function promptLocation(action: "start" | "nav" | null) {
    pendingLocationActionRef.current = action;
    // Skip disclosure if the user has already been shown it, or the browser
    // has already granted the geolocation permission for this origin.
    let alreadyDisclosed = false;
    try {
      alreadyDisclosed = localStorage.getItem("scenik.locationDisclosed") === "1";
    } catch {
      /* ignore */
    }
    let permissionGranted = false;
    try {
      if (
        getPlatform() === "web" &&
        typeof navigator !== "undefined" &&
        (navigator as Navigator).permissions
      ) {
        const status = await (navigator as Navigator).permissions.query({
          name: "geolocation" as PermissionName,
        });
        permissionGranted = status.state === "granted";
      }
    } catch {
      /* ignore */
    }
    if (alreadyDisclosed || permissionGranted) {
      allowLocation();
    } else {
      setLocationDisclosureOpen(true);
    }
  }

  const [, setWaypointFact] = useState<{
    name: string;
    text: string;
  } | null>(null);
  const cuePlayback = useRef(createNavigationCuePlayback());
  const narrationSpokenRef = useRef<Set<string>>(new Set());
  const lastNarrationAtRef = useRef<number | null>(null);
  const lastStepIdxRef = useRef<number>(-1);
  const speechBoundaryRef = useRef<(LocalSpeechBoundary & Partial<PremiumSpeechBoundary>) | null>(
    null,
  );
  const navigationSessionRef = useRef(createNavigationSessionGuard());
  const navigationAsyncRef = useRef(createNavigationAsyncCoordinator(navigationSessionRef.current));
  const resultRef = useRef<HTMLDivElement | null>(null);
  const discoveryMapRef = useRef<HTMLDivElement | null>(null);
  const [highlightedDiscovery, setHighlightedDiscovery] = useState<{
    lat: number;
    lng: number;
    name: string;
    routeIdentity: string;
  } | null>(null);

  const [journeyImage, setJourneyImage] = useState<{
    ownerId: string;
    data: JourneyImageData;
  } | null>(null);
  const [routeCompleted, setRouteCompleted] = useState(false);
  const [completionSummary, setCompletionSummary] = useState<JourneySummary | null>(null);
  const [unlockedAchievements, setUnlockedAchievements] = useState<JourneyAchievement[]>([]);
  const arrivalRef = useRef(beginArrivalTracking(""));
  const [loadingStage, setLoadingStage] = useState(0);

  useEffect(() => {
    setProgress(null);
    setStepProgress(null);
    setRouteCompleted(false);
    setCompletionSummary(null);
    setUnlockedAchievements([]);
    setJourneyImage(null);
    arrivalRef.current = beginArrivalTracking(selectedRoute?.identityFingerprint ?? "");
    cuePlayback.current.reset();
    narrationSpokenRef.current = new Set();
    lastNarrationAtRef.current = null;
    lastStepIdxRef.current = -1;
  }, [selectedRoute?.identityFingerprint]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);

  const online = useOnlineStatus();
  const subscription = useSubscription();
  const authorizeNarrationFn = useServerFn(authorizeLiveNarration);
  const requestPremiumSpeechFn = useServerFn(requestPremiumSpeech);
  const getMyScenikVoiceFn = useServerFn(getMyScenikVoice);
  const [liveNarrationAuthorized, setLiveNarrationAuthorized] = useState(false);
  const subData = subscription.data;
  const isPremium = !!subData?.isPremium;
  const introductory = useIntroductoryJourney(userId ?? undefined);
  const includedJourney =
    !!result?.journey_history_id && introductory.data?.journeyId === result.journey_history_id;
  const ownerTesting =
    subData?.ownerTesting?.authorized === true &&
    subData.ownerTesting.userId === authenticatedUserId;
  const journeyAccessible = isPremium || ownerTesting || includedJourney;

  useEffect(() => {
    const memory = activeJourneyMemory();
    if (!memory || !online) {
      setRecoveryOffer(null);
      return;
    }
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      await bindActiveJourneyOwner(authenticatedUserId);
      const token = memory.token();
      const checkpoint = await memory.read(authenticatedUserId);
      if (!checkpoint || cancelled || activeProgressOwner.current) return;
      const decision = await authorizeRecoveryFn({
        data: {
          owner: authenticatedUserId,
          journeyId: checkpoint.result.journey_history_id,
          destination: { lat: checkpoint.result.end.lat, lng: checkpoint.result.end.lng },
        },
      });
      if (cancelled || !memory.current(token, authenticatedUserId) || activeProgressOwner.current)
        return;
      if (!decision.authorized || checkpoint.expiresAt <= Date.now()) {
        await clearActiveJourney();
        return;
      }
      setRecoveryOffer(checkpoint);
      expiryTimer = setTimeout(() => {
        if (!memory.current(token, authenticatedUserId)) return;
        setRecoveryOffer(null);
        void clearActiveJourney();
      }, checkpoint.expiresAt - Date.now());
    })().catch(() => {
      /* Offline, old wrappers and failed authorization offer no recovery. */
    });
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
    };
  }, [authenticatedUserId, authorizeRecoveryFn, online]);

  function discardActiveCheckpoint() {
    checkpointIntent.current++;
    checkpointRef.current = null;
    setRecoveryOffer(null);
    void clearActiveJourney();
  }

  async function checkpointNavigation(
    event: CheckpointEvent,
    directions = recoveryDirections,
    routeResult = result,
  ) {
    const memory = activeJourneyMemory();
    if (!memory || !routeResult) return;
    const token = memory.token();
    try {
      const checkpoint = checkpointSchema.parse({
        version: 1,
        owner: authenticatedUserId,
        expiresAt: checkpointRef.current?.expiresAt ?? Date.now() + CHECKPOINT_LIFETIME_MS,
        result: routeResult,
        recoveryDirections: directions,
        rerouteLastAt: Number.isFinite(rerouteLastRef.current) ? rerouteLastRef.current : null,
      });
      await memory.write(checkpoint, event);
      if (memory.current(token, authenticatedUserId)) checkpointRef.current = checkpoint;
    } catch {
      if (memory.token() !== token || !memory.ownedBy(authenticatedUserId)) return;
      // Never leave an older route recoverable after a failed replacement write.
      checkpointRef.current = null;
      await clearActiveJourney();
      if (event === "start" || event === "replacement")
        toast.message("Journey reload recovery is unavailable in this app session.");
    }
  }

  async function resumeActiveJourney() {
    const checkpoint = recoveryOffer;
    const memory = activeJourneyMemory();
    if (!checkpoint || !memory || resumeBusy.current || !navigator.onLine) return;
    resumeBusy.current = true;
    setResumePending(true);
    const token = memory.token();
    try {
      const decision = await authorizeRecoveryFn({
        data: {
          owner: authenticatedUserId,
          journeyId: checkpoint.result.journey_history_id,
          destination: { lat: checkpoint.result.end.lat, lng: checkpoint.result.end.lng },
        },
      });
      if (!originMounted.current || !memory.current(token, authenticatedUserId)) return;
      if (!decision.authorized || checkpoint.expiresAt <= Date.now()) {
        discardActiveCheckpoint();
        return;
      }
      // Read again so expiry/clear in native memory wins over an old offer.
      const current = await memory.read(authenticatedUserId);
      if (
        !current ||
        !memory.current(token, authenticatedUserId) ||
        JSON.stringify(current) !== JSON.stringify(checkpoint)
      )
        return;
      await memory.write(current, "resume");
      if (!originMounted.current || !memory.current(token, authenticatedUserId)) return;
      const restored = current.result as unknown as PlanResult;
      // One React commit; no awaited work between route and navigation state.
      restoringResultRef.current = restored;
      checkpointRef.current = current;
      setResult(restored);
      setRecoveryDirections(current.recoveryDirections);
      setStart(restored.start.address);
      setEnd(restored.end.address);
      setRouteSummary(null);
      rerouteLastRef.current = current.rerouteLastAt ?? -Infinity;
      rerouteBusyRef.current = false;
      rerouteAttemptRef.current = null;
      setRerouteStatus(null);
      setCurrentUserLocation(null);
      setMinimumFixTimestamp(Date.now());
      setProgress(null);
      setStepProgress(null);
      setRouteCompleted(false);
      setWaypointFact(null);
      setNavError(null);
      setNavLocGateDismissed(false);
      setLiveNarrationAuthorized(!current.recoveryDirections);
      cuePlayback.current.reset();
      narrationSpokenRef.current = new Set();
      lastNarrationAtRef.current = null;
      lastStepIdxRef.current = -1;
      arrivalRef.current = beginArrivalTracking("");
      beginNavigationSession(navigationSessionRef.current);
      activeProgressOwner.current = true;
      setRecoveryOffer(null);
      setNavOpen(true);
    } catch {
      toast.message("Connect and verify journey access before resuming.");
    } finally {
      resumeBusy.current = false;
      if (originMounted.current) setResumePending(false);
    }
  }

  const resumeIncluded = useServerFn(resumeIntroductoryJourney);
  const introductoryResumeAttempted = useRef(false);
  useEffect(() => {
    if (!reopenIncluded) {
      introductoryResumeAttempted.current = true;
      return;
    }
    if (introductoryResumeAttempted.current || !introductory.data?.journeyId) return;
    introductoryResumeAttempted.current = true;
    let active = true;
    void resumeIncluded({ data: { journeyId: introductory.data.journeyId } })
      .then((journey) => {
        if (active && !activeProgressOwner.current) setResult(journey);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [introductory.data?.journeyId, result, resumeIncluded, reopenIncluded]);
  const voicePreferenceQuery = useQuery({
    queryKey: scenikVoiceQueryKey(userId),
    queryFn: () => getMyScenikVoiceFn(),
    enabled: !!userId && isPremium,
    staleTime: 5 * 60_000,
  });
  const scenikVoiceKey = voicePreferenceQuery.data?.voiceKey ?? DEFAULT_SCENIK_VOICE;
  const localVoiceProfile = scenikVoiceKey === "voice_1" ? "calm" : "warm";

  const effectiveNarrationMode =
    journeyAccessible && liveNarrationAuthorized ? narrationPreferences.mode : "off";
  const elapsedNavigationSeconds =
    progress && selectedRoute
      ? Math.max(0, selectedRoute.durationSeconds - progress.remainingSeconds)
      : 0;
  const navigationDiscoveries = useMemo(
    () =>
      recoveryDirections || !selectedRoute?.encodedPolyline
        ? []
        : positionedDiscoveries(result?.journeyTimeline ?? [], selectedRoute.encodedPolyline),
    [recoveryDirections, result?.journeyTimeline, selectedRoute?.encodedPolyline],
  );
  const offlineActive = !online && isPremium;

  // Keep validated planner presentation in memory for this authenticated app
  // session. This survives route unmounts without creating durable plaintext
  // storage or weakening the protected native cache.
  useLayoutEffect(() => {
    writePlannerSession({
      ownerId: authenticatedUserId,
      planner: cachedPlannerState({
        start,
        startLabel,
        end,
        stops,
        moods,
        themes,
        discover,
        foodSubtype,
        requestedExtraMinutes: extra,
      }),
      result,
      routeSummary,
    });
  }, [
    authenticatedUserId,
    discover,
    foodSubtype,
    end,
    extra,
    moods,
    result,
    routeSummary,
    start,
    startLabel,
    stops,
    themes,
  ]);

  // Hydrate from offline cache on first mount so navigation keeps working
  // after a reload with no connection. Premium-only.
  const hydrationGateRef = useRef<LastPlanHydrationGate | null>(null);
  if (!hydrationGateRef.current) hydrationGateRef.current = new LastPlanHydrationGate();
  const cacheOwnerId = userId;
  useEffect(() => {
    // A valid active-session snapshot is newer than durable relaunch state.
    if (initialSessionSnapshot) return;
    const decision = hydrationGateRef.current!.decide({
      ownerId: cacheOwnerId,
      ownerActivated: Boolean(cacheOwnerId) && cacheOwnerActivated,
      entitlement: !subscription.isEntitlementResolved
        ? "unresolved"
        : isPremium
          ? "premium"
          : "free",
    });
    if (decision !== "hydrate") return;
    if (result) return;
    const hydrationRevision = plannerSessionRevision(authenticatedUserId);
    let cancelled = false;
    void loadLastPlan<PlanResult>().then((cached) => {
      if (
        cancelled ||
        !cached?.result ||
        plannerSessionRevision(authenticatedUserId) !== hydrationRevision ||
        activeProgressOwner.current
      )
        return;
      const restored = restoredPlannerState(cached.result);
      const cachedRoute = selectedRoutePresentation(cached.result);
      // React batches this publication so route and planner controls become
      // visible as one restored presentation state.
      setStart(restored.start);
      setEnd(restored.end);
      setStops(restored.stops);
      setMoods(restored.moods);
      setThemes(restored.themes);
      setDiscover(restored.discover ?? null);
      setFoodSubtype(restored.foodSubtype ?? null);
      setExtra(restored.requestedExtraMinutes);
      setResult(cached.result);
      setResultGenerationPath(
        journeyGenerationPath({
          mood: restored.moods.join(", "),
          theme: restored.themes.join(", "),
          extraMinutes: restored.requestedExtraMinutes,
        }),
      );
      if (cachedRoute && cached.result.directions) {
        setRouteSummary({
          distance: cachedRoute.distance,
          duration: cachedRoute.duration,
          steps: cached.result.directions.steps,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    authenticatedUserId,
    cacheOwnerActivated,
    cacheOwnerId,
    initialSessionSnapshot,
    isPremium,
    result,
    subscription.isEntitlementResolved,
  ]);

  // Persist route data (metadata, polyline, turn-by-turn steps, explanation)
  // whenever it changes. Premium-only. We never cache Google Maps tiles or imagery.
  useEffect(() => {
    if (isPremium && result) void saveLastPlan(result);
  }, [result, isPremium]);

  // Auto-prefill "Starting from" only when location permission was already granted.
  // New or prompt users see the disclosure first via "Use my current location".
  const startAutoFilledRef = useRef(false);
  useEffect(() => {
    if (startAutoFilledRef.current) return;
    if (start.trim()) {
      startAutoFilledRef.current = true;
      return;
    }
    startAutoFilledRef.current = true;

    const prefill = async () => {
      // Only prefill when location has already been granted, so we don't
      // silently trigger the OS permission prompt on first visit.
      let granted = false;
      try {
        if (isNativePlatform()) {
          const { Geolocation } = await import("@capacitor/geolocation");
          const s = await Geolocation.checkPermissions();
          granted = s.location === "granted";
        } else if (typeof navigator !== "undefined" && (navigator as Navigator).permissions) {
          const status = await (navigator as Navigator).permissions.query({
            name: "geolocation" as PermissionName,
          });
          granted = status.state === "granted";
        }
      } catch {
        /* Permissions API may be unavailable — fall through */
      }
      if (!granted) return;
      try {
        const c = await getFastLocation();
        setCurrentUserLocation(c);
        // Automatic prefill is local only; naming lookup requires an explicit tap.
        if (originRevision.current === 0 && originMounted.current) setStart(`${c.lat},${c.lng}`);
      } catch {
        /* permission denied or unavailable — leave field empty */
      }
    };
    prefill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function requestLocationForStart() {
    if (startLocationActiveRef.current) return;
    console.info("[Location] button tapped");
    console.info(`[Location] platform: ${getPlatform() === "ios" ? "ios" : "web"}`);
    startLocationActiveRef.current = true;
    setLocating(true);
    setStartLocationMessage(null);
    try {
      await promptLocation("start");
    } catch {
      console.warn("[Location] location prompt failed");
      setStartLocationMessage({
        kind: "error",
        text: "Couldn't request your location. Please try again.",
      });
      startLocationActiveRef.current = false;
      setLocating(false);
      console.info("[Location] loading cleared");
    }
  }

  async function actuallyUseCurrentLocationForStart() {
    const isNativeIOS = getPlatform() === "ios";
    const requestedRevision = originRevision.current;
    try {
      const fix = await getFastLocation(true);
      if (
        !originMounted.current ||
        originRevision.current !== requestedRevision ||
        generationBusy.current
      )
        return;
      setCurrentUserLocation(fix);
      setStart(`${fix.lat},${fix.lng}`);
      const revision = originRevision.current;
      recordLocationDiagnostic(fix);
      let promoted = false;
      void getLocationFix(true)
        .then((accurate) => {
          if (
            !originMounted.current ||
            !canPromoteOriginFix(
              fix,
              accurate,
              originRevision.current === revision,
              generationBusy.current,
            )
          )
            return;
          promoted = true;
          setCurrentUserLocation(accurate);
          setStart(`${accurate.lat},${accurate.lng}`);
          recordLocationDiagnostic(accurate);
          const promotedRevision = originRevision.current;
          void resolveLocationLabel(accurate).then((label) => {
            if (originMounted.current && originRevision.current === promotedRevision)
              setStartLabel(label);
          });
        })
        .catch(() => {
          /* Keep the accepted fix; never log raw provider errors. */
        });
      const label = await resolveLocationLabel(fix);
      if (!promoted && originMounted.current && originRevision.current === revision)
        setStartLabel(label);
      setStartLocationMessage(null);
      toast.success("Using your current location");
    } catch (error) {
      const denied =
        error instanceof Error &&
        (error.message === "LOCATION_PERMISSION_DENIED" ||
          /permission|denied/i.test(error.message));
      const message = denied
        ? isNativeIOS
          ? "Location access is off. Enable Location for Scenik in iPhone Settings, then try again."
          : "Location permission is blocked. Enable it in your browser settings, then try again."
        : "Couldn't get your location. Please try again.";
      capture(AnalyticsEvent.LocationError, {
        reason: denied ? "permission_denied" : "unavailable",
        source: "start_address_picker",
      });
      setStartLocationMessage({ kind: "error", text: message });
      toast.error(message);
    } finally {
      startLocationActiveRef.current = false;
      setLocating(false);
      console.info("[Location] loading cleared");
    }
  }

  useEffect(() => {
    const syncPreferences = () => setNarrationPreferences(loadNarrationPreferences(localStorage));
    window.addEventListener("storage", syncPreferences);
    return () => window.removeEventListener("storage", syncPreferences);
  }, []);

  useEffect(() => {
    const lifecycle = activateNavigationLifecycle(navigationSessionRef.current);
    const navigationAsync = navigationAsyncRef.current;
    return () => {
      deactivateNavigationAsyncLifecycle(navigationAsync, lifecycle);
    };
  }, []);
  const premiumSpeechRequestRef = useRef(requestPremiumSpeechFn);
  premiumSpeechRequestRef.current = requestPremiumSpeechFn;
  useEffect(() => {
    const local = createBrowserSpeechBoundary();
    const boundary = isPremium
      ? createPremiumSpeechBoundary({
          local,
          requestAudio: (data) => premiumSpeechRequestRef.current({ data }),
          getVoiceKey: () => scenikVoiceKey,
        })
      : local;
    speechBoundaryRef.current = boundary;
    return () => {
      boundary?.dispose();
      if (speechBoundaryRef.current === boundary) speechBoundaryRef.current = null;
    };
  }, [isPremium, scenikVoiceKey]);

  useEffect(() => {
    speechBoundaryRef.current?.cancel();
  }, [localVoiceProfile]);

  const searchesQuery = useQuery({
    queryKey: ["saved-searches"],
    queryFn: () => listSearchesFn(),
  });

  const reportsQuery = useQuery({
    queryKey: ["road-reports"],
    queryFn: () => listReportsFn({ data: {} }),
    refetchInterval: 60_000,
  });

  // Debounced trigger for theme recommendations so we don't fire on every keystroke
  const reports: RoadReportMarker[] = useMemo(() => {
    const rows = reportsQuery.data ?? [];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      lat: r.lat,
      lng: r.lng,
      note: r.note,
      mine: !!userId && r.user_id === userId,
    }));
  }, [reportsQuery.data, userId]);

  const saveSearchMut = useMutation({
    mutationFn: () =>
      saveSearchFn({
        data: {
          start_address: start,
          end_address: end,
          mood: moods.join(", "),
          theme: themes.join(", "),
          discover: canonicalPreferenceModel({ discover }).discover,
          food_subtype: canonicalPreferenceModel({ discover, foodSubtype }).foodSubtype,
          extra_minutes: extra,
        },
      }),
    onSuccess: () => {
      toast.success("Search saved");
      qc.invalidateQueries({ queryKey: ["saved-searches"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteSearchMut = useMutation({
    mutationFn: (id: string) => deleteSearchFn({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-searches"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const clearAllSearchesMut = useMutation({
    mutationFn: () => clearAllSearchesFn(),
    onSuccess: () => {
      toast.success("All recent searches cleared");
      setClearSearchesOpen(false);
      qc.invalidateQueries({ queryKey: ["saved-searches"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createReportMut = useMutation({
    mutationFn: (vars: {
      kind: RoadReportMarker["kind"];
      note: string;
      lat: number;
      lng: number;
    }) => createReportFn({ data: vars }),
    onSuccess: () => {
      toast.success("Reported. Thanks!");
      setReportTarget(null);
      qc.invalidateQueries({ queryKey: ["road-reports"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteReportMut = useMutation({
    mutationFn: (id: string) => deleteReportFn({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["road-reports"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  function applySavedSearch(s: {
    start_address: string;
    end_address: string;
    mood: string;
    theme: string;
    extra_minutes: number;
    discover?: string | null;
    food_subtype?: string | null;
  }) {
    setStart(s.start_address);
    setEnd(s.end_address);
    const selected = canonicalPreferenceModel({
      moods: s.mood?.split(",") ?? [],
      themes: s.theme?.split(",") ?? [],
      discover: s.discover,
      foodSubtype: s.food_subtype,
    });
    setMoods(selected.moods);
    setThemes(selected.themes);
    setDiscover(selected.discover);
    setFoodSubtype(selected.foodSubtype);
    setExtra(s.extra_minutes);
    toast("Search loaded");
  }

  const toggle = (list: string[], setList: (v: string[]) => void, value: string) => {
    if (list.includes(value)) setList(list.filter((x) => x !== value));
    else setList([...list, value]);
  };

  const generationRetry = useRef(createGenerationRetryIdentity());
  const generationAbort = useRef<AbortController | null>(null);
  useEffect(() => () => generationAbort.current?.abort(), []);
  const plan = useMutation({
    mutationFn: async (submission: {
      journeyId: string;
      token: JourneyRequestToken;
      fingerprint: string;
      start: string;
      startLabel?: string | null;
      end: string;
      stops: string[];
      mood: string;
      theme: string;
      extraMinutes: number;
      discover?: string | null;
      foodSubtype?: string | null;
    }) => {
      generationAbort.current?.abort();
      const controller = new AbortController();
      generationAbort.current = controller;
      setIntroductoryNotice(null);
      return boundedGeneration(controller, async () => {
        const deviceEvidence =
          isPremium || ownerTesting
            ? undefined
            : await requestIntroductoryDeviceEvidence(
                authenticatedUserId,
                submission.journeyId,
                (data) => prepareDeviceFn({ data }),
              );
        controller.signal.throwIfAborted();
        return planFn({
          signal: controller.signal,
          data: {
            journey_id: submission.journeyId,
            device_evidence: deviceEvidence,
            start_address: submission.start,
            end_address: submission.end,
            mood: submission.mood,
            theme: submission.theme,
            discover: canonicalPreferenceModel({ discover: submission.discover }).discover,
            foodSubtype: canonicalPreferenceModel({
              discover: submission.discover,
              foodSubtype: submission.foodSubtype,
            }).foodSubtype,
            extra_minutes: submission.extraMinutes,
            stops: submission.stops,
          },
        });
      });
    },
    onSuccess: (r, submission) => {
      void qc.invalidateQueries({ queryKey: ["introductory-journey"] });
      requestCoordinatorRef.current?.publishSuccess({
        token: submission.token,
        fingerprint: submission.fingerprint,
        publications: {
          publishSuccessState: () => {
            generationRetry.current.delivered(authenticatedUserId, submission.journeyId);
            void playHaptic("success");
            console.log("[Route] API response status: ok");
            setPlanError(null);
            setProgress(null);
            setRouteCompleted(false);
            cuePlayback.current.reset();
            setWaypointFact(null);
          },
          publishPresentation: () => {
            setRouteSummary(
              r.directions
                ? {
                    distance: r.directions.distance,
                    duration: r.directions.duration,
                    steps: r.directions.steps,
                  }
                : null,
            );
            setResultGenerationPath(
              journeyGenerationPath({
                mood: submission.mood,
                theme: submission.theme,
                extraMinutes: submission.extraMinutes,
              }),
            );
          },
          publishDiagnostics: () =>
            setResult({
              ...r,
              plannerState: cachedPlannerState({
                start: submission.start,
                startLabel: submission.startLabel,
                end: submission.end,
                stops: submission.stops,
                moods: submission.mood,
                themes: submission.theme,
                discover: submission.discover,
                foodSubtype: submission.foodSubtype,
                requestedExtraMinutes: submission.extraMinutes,
              }),
            }),
          openIntroduction: () => {
            if (!memoriesIntroOffered.current) {
              memoriesIntroOffered.current = true;
              setMemoriesIntro(true);
            } else setJourneyIntroductionOpen(true);
          },
          publishAnalytics: () =>
            capture(AnalyticsEvent.RouteGenerated, {
              title: r.title,
              scenic_score: r.scenic_score,
              mood: r.mood,
              theme: r.theme,
              moods_selected: submission.mood
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              themes_selected: submission.theme
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              extra_minutes: r.extra_minutes,
              waypoint_count: r.waypoints.length,
              stops_count: submission.stops.length,
              distance_meters: r.directions?.distanceMeters ?? null,
              duration_seconds: r.directions?.durationSeconds ?? null,
              distance_label: r.directions?.distance ?? null,
              duration_label: r.directions?.duration ?? null,
              route_type: journeyMode({
                mood: submission.mood,
                theme: submission.theme,
                extraMinutes: submission.extraMinutes,
              }),
            }),
          scroll: () =>
            resultRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            }),
        },
        requestFrame:
          typeof window.requestAnimationFrame === "function"
            ? window.requestAnimationFrame.bind(window)
            : undefined,
        cancelFrame:
          typeof window.cancelAnimationFrame === "function"
            ? window.cancelAnimationFrame.bind(window)
            : undefined,
      });
    },

    onError: async (failure: unknown, submission) => {
      const e = new Error(generationErrorMessage(failure));
      const ownsRequest = () =>
        requestCoordinatorRef.current?.isCurrent(submission.token, submission.fingerprint) ?? false;
      if (!ownsRequest()) return;
      console.log("[Route] API response status: error");
      console.log("[Route] exact safe error:", e.message);
      const publishFailure = (publications: {
        publishError: () => void;
        publishToast: () => void;
        publishAnalytics?: () => void;
      }) =>
        requestCoordinatorRef.current?.publishFailure({
          token: submission.token,
          fingerprint: submission.fingerprint,
          publications,
        });
      if (/INTRODUCTORY_IOS_(REQUIRED|VERIFICATION_REQUIRED)/.test(e.message)) {
        publishFailure({
          publishError: () => {
            setPlanError(null);
            setProgress(null);
            setIntroductoryNotice(
              e.message.includes("VERIFICATION")
                ? INTRODUCTORY_VERIFICATION_MESSAGE
                : INTRODUCTORY_IOS_MESSAGE,
            );
          },
          publishToast: () =>
            toast.error(
              e.message.includes("VERIFICATION")
                ? INTRODUCTORY_VERIFICATION_MESSAGE
                : INTRODUCTORY_IOS_MESSAGE,
            ),
        });
        return;
      }
      if (/SCENIK_SUBSCRIPTION_REQUIRED/.test(e.message)) {
        publishFailure({
          publishAnalytics: () =>
            capture(AnalyticsEvent.PremiumGateHit, {
              feature: "route_generation",
            }),
          publishError: () =>
            setPlanError("A Scenik subscription is required to create a new live journey."),
          publishToast: () => {
            savePlannerContinuation(
              authenticatedUserId,
              cachedPlannerState({
                start: submission.start,
                startLabel: submission.startLabel,
                end: submission.end,
                stops: submission.stops,
                moods: submission.mood.split(","),
                themes: submission.theme.split(","),
                discover: submission.discover,
                foodSubtype: submission.foodSubtype,
                requestedExtraMinutes: submission.extraMinutes,
              }),
            );
            toast.message("Your journey is ready to create.");
            void navigate({ to: "/pricing", search: { from: "planner" } });
          },
        });
        return;
      }
      if (/FREE_LIMIT_REACHED/.test(e.message)) {
        publishFailure({
          publishAnalytics: () => capture(AnalyticsEvent.FreeLimitReached, { source: "plan" }),
          publishError: () =>
            setPlanError(
              "We couldn't authorize another live journey right now. Please check your subscription.",
            ),
          publishToast: () =>
            toast.error("Journey access unavailable.", {
              action: {
                label: "Subscription",
                onClick: () => navigate({ to: "/pricing" }),
              },
            }),
        });
        return;
      }
      if (/PREMIUM_REQUIRED:multi_stop/.test(e.message)) {
        publishFailure({
          publishAnalytics: () => capture(AnalyticsEvent.PremiumGateHit, { feature: "multi_stop" }),
          publishError: () => setPlanError("Multi-stop planning requires a Scenik subscription."),
          publishToast: () =>
            toast.error("Multi-stop requires a Scenik subscription.", {
              action: {
                label: "Subscription",
                onClick: () => navigate({ to: "/pricing" }),
              },
            }),
        });
        return;
      }
      if (/Unauthorized|No authorization/i.test(e.message)) {
        const refreshed = await boundedGeneration(
          new AbortController(),
          () => supabase.auth.refreshSession(),
          10_000,
        )
          .then(({ data }) => data)
          .catch(() => null);
        if (!ownsRequest()) return;
        if (refreshed?.session) {
          publishFailure({
            publishError: () => setPlanError("Connection hiccup — please tap the button again."),
            publishToast: () => toast.error("Connection hiccup — please try again."),
          });
          return;
        }
        publishFailure({
          publishError: () => setPlanError("Your session expired. Please sign in again."),
          publishToast: () => {
            toast.error("Your session expired. Please sign in again.");
            navigate({ to: "/auth", replace: true });
          },
        });
        return;
      }
      publishFailure({
        publishAnalytics: () =>
          capture(AnalyticsEvent.RouteGenerationFailed, {
            error_code: classifyRouteGenerationError(e),
          }),
        publishError: () => setPlanError(friendlyError(e.message)),
        publishToast: () => toast.error("Route request failed."),
      });
    },
    onSettled: (_result, _error, submission) => {
      requestCoordinatorRef.current?.publishSettled(
        submission.token,
        () => {
          setPlanPending(false);
          generationBusy.current = false;
        },
        submission.fingerprint,
      );
    },
  });

  useEffect(() => {
    const coordinator = requestCoordinatorRef.current!;
    coordinator.activate();
    return () => {
      coordinator.dispose();
    };
  }, []);

  useEffect(() => {
    if (!planPending) {
      setLoadingStage(0);
      return;
    }
    setLoadingStage(0);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) return;
    const timer = window.setInterval(
      () => setLoadingStage((stage) => Math.min(stage + 1, LOADING_STAGES.length - 1)),
      1_400,
    );
    return () => window.clearInterval(timer);
  }, [planPending]);

  useEffect(() => {
    if (!selectedRouteIdentity) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const delays = journeyRevealDelays(reducedMotion);
    if (delays.length === 0) {
      setRevealStage(JOURNEY_REVEAL_STAGE_COUNT - 1);
      return;
    }

    setRevealStage(0);
    const timers = delays.map((delay, index) =>
      window.setTimeout(() => {
        const nextStage = index + 1;
        setRevealStage(nextStage);
      }, delay),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [selectedRouteIdentity]);

  const save = useMutation({
    mutationFn: async () => {
      if (!result) throw new Error("Nothing to save");
      return saveFn({
        data: {
          journey_history_id: result.journey_history_id,
          title: result.title,
          mood: result.mood,
          theme: result.theme,
          extra_minutes: result.extra_minutes,
          start_address: result.start.address,
          end_address: result.end.address,
          start_lat: result.start.lat,
          start_lng: result.start.lng,
          end_lat: result.end.lat,
          end_lng: result.end.lng,
          waypoints: result.waypoints,
          scenic_score: result.scenic_score,
          narrative: result.narrative,
          highlights: result.highlights,
        },
      });
    },
    onSuccess: (saved) => {
      const queryKey = savedRoutesQueryKey(authenticatedUserId);
      qc.setQueryData(queryKey, (current: Array<typeof saved> | undefined) =>
        prependSavedRoute(current, saved),
      );
      void qc.invalidateQueries({ queryKey });
      void playHaptic("save");
      capture(AnalyticsEvent.RouteSaved, {
        route_id: (saved as { id?: string })?.id,
        title: result?.title,
        scenic_score: result?.scenic_score,
        waypoint_count: result?.waypoints.length ?? 0,
        mood: result?.mood,
        theme: result?.theme,
      });
      toast.success("Route saved");
      navigate({ to: "/routes" });
    },
    onError: (e: Error) => toast.error(friendlyError(e.message)),
  });

  async function acceptRouteUpgrade() {
    if (!result?.routeUpgradeCandidate) return;
    const payload = result.routeUpgradeCandidate.payload;
    const upgraded = applyRetainedRouteUpgrade(result, payload);
    const upgradedRoute = selectedRoutePresentation(upgraded);
    if (navOpen) {
      const session = navigationSessionRef.current.current;
      await checkpointNavigation("replacement", null, upgraded);
      if (
        !originMounted.current ||
        navigationSessionRef.current.current !== session ||
        !navigationSessionCanSpeak(navigationSessionRef.current)
      )
        return;
    }
    applyNavigationTransition(navOpen ? "replaced" : "continue", () => {
      setRecoveryDirections(null);
      setResult({
        ...upgraded,
        scoringDiagnostics:
          upgraded.scoringDiagnostics && upgradedRoute
            ? {
                ...upgraded.scoringDiagnostics,
                selectedDurationMinutes: Math.round(upgradedRoute.durationSeconds / 60),
                mapDisplayedDurationMinutes: Math.round(upgradedRoute.durationSeconds / 60),
                selectedMeasuredExtraMinutes: Math.round(payload.measuredExtraTimeSeconds / 60),
                routeIdentityFingerprint: upgradedRoute.identityFingerprint,
              }
            : upgraded.scoringDiagnostics,
      });
    });
    setRouteSummary({
      distance: payload.directions.distance,
      duration: payload.directions.duration,
      steps: payload.directions.steps,
    });
    setProgress(null);
    setRouteCompleted(false);
    void playHaptic("selection");
    toast.success("Better route selected");
  }

  function dismissRouteUpgrade() {
    if (!result) return;
    setResult({ ...result, routeUpgradeCandidate: undefined });
  }

  async function openNav() {
    // Test access is rechecked against server state at navigation start. It never
    // changes paid Premium or authorizes providers from a cached client flag.
    if (ownerTesting && !isPremium && !includedJourney) {
      const refreshed = await subscription.refetch();
      if (
        refreshed.isError ||
        refreshed.data?.ownerTesting?.authorized !== true ||
        refreshed.data.ownerTesting.userId !== authenticatedUserId
      ) {
        void navigate({ to: "/pricing" });
        return;
      }
    }
    if (!journeyAccessible) {
      void navigate({ to: "/pricing" });
      return;
    }
    setNavError(null);
    setRecoveryDirections(null);
    setRerouteStatus(null);
    promptLocation("nav");
  }

  function shareJourney() {
    if (!result || !selectedRoute || !routeCompleted || recoveryDirections) return;
    setActiveNavigationOpen(false);
    setJourneyImage({
      ownerId: authenticatedUserId,
      data: prepareJourneyImage({
        source: "completed",
        scenicScore: result.scenic_score,
        mood: result.mood,
        theme: result.theme,
        navigationSeconds: memoryNavigationSeconds,
      }),
    });
  }

  async function actuallyOpenNav() {
    const intent = ++checkpointIntent.current;
    const memory = activeJourneyMemory();
    const token = memory?.token();
    const stillCurrent = () =>
      originMounted.current &&
      checkpointIntent.current === intent &&
      (!memory || memory.token() === token);
    // Turn guidance remains available, but discovery narration is fail-closed
    // until this active authenticated session is authorized by the server.
    setLiveNarrationAuthorized(false);
    let narrationAuthorized = false;
    try {
      narrationAuthorized = (
        await authorizeNarrationFn({ data: { journeyId: result?.journey_history_id ?? undefined } })
      ).authorized;
    } catch {
      narrationAuthorized = false;
    }
    if (!narrationAuthorized) {
      toast.message("An active Scenik subscription is required to start navigation.");
      void navigate({ to: "/pricing" });
      return;
    }
    if (!stillCurrent()) return;
    if (result?.journey_history_id) {
      try {
        await persistJourneyTransitionWithRetry({
          id: result.journey_history_id,
          transition: "started",
          plannedDistanceM: selectedRoute?.distanceMeters ?? null,
          plannedDurationS: selectedRoute?.durationSeconds ?? null,
          measuredExtraSeconds: result.measuredExtraTimeSeconds,
          discoveryCountPresented: result.journeyTimeline.length,
          persist: (transition) => transitionJourneyHistoryFn({ data: transition }),
        });
      } catch {
        toast.error("We couldn’t start this journey. Please try again.");
        return;
      }
    }
    if (!stillCurrent()) return;
    await clearActiveJourney();
    if (!originMounted.current || checkpointIntent.current !== intent) return;
    checkpointRef.current = null;
    rerouteLastRef.current = -Infinity;
    await checkpointNavigation("start", null);
    if (
      !originMounted.current ||
      checkpointIntent.current !== intent ||
      (memory && !memory.ownedBy(authenticatedUserId))
    )
      return;
    setRecoveryOffer(null);
    setMinimumFixTimestamp(Date.now());
    setLiveNarrationAuthorized(narrationAuthorized);
    beginNavigationSession(navigationSessionRef.current);
    cuePlayback.current.reset();
    narrationSpokenRef.current = new Set();
    lastNarrationAtRef.current = null;
    setWaypointFact(null);
    setNavLocGateDismissed(false);
    lastStepIdxRef.current = -1;
    arrivalRef.current = beginArrivalTracking(selectedRoute?.identityFingerprint ?? "");
    // Guidance begins only after an accepted fix verifies a manoeuvre position.
    setStepProgress(null);
    // Prime speech synthesis inside the user gesture. iOS Safari and some
    // desktop browsers (incl. custom-domain contexts) require an in-gesture
    // speak() call before any later programmatic speak() will actually play.
    speechBoundaryRef.current?.prime(localVoiceProfile);
    activeProgressOwner.current = true;
    setProgress(null);
    setNavOpen(true);
    void playHaptic("start");
    capture(AnalyticsEvent.NavigationStarted, {
      title: result?.title,
      scenic_score: result?.scenic_score,
      distance_meters: selectedRoute?.distanceMeters ?? null,
      duration_seconds: selectedRoute?.durationSeconds ?? null,
      waypoint_count: result?.waypoints.length ?? 0,
      mood: result?.mood,
      theme: result?.theme,
    });
    getFastLocation()
      .then((c) => setCurrentUserLocation(c))
      .catch(() => {
        /* ignore — the nav map will keep watching */
      });
  }

  function speak(
    text: string,
    kind: "navigation" | "narration" = "navigation",
    playback?: { onPlayback: (state: SpeechPlaybackState) => void; isCurrent: () => boolean },
  ) {
    if (!voiceOn) return false;
    return speakDuringActiveNavigation(
      speechBoundaryRef.current,
      routeCompleted || !navigationSessionCanSpeak(navigationSessionRef.current),
      {
        text,
        kind,
        ...playback,
        profile: localVoiceProfile,
        volume: kind === "narration" ? narrationPreferences.volume : 1,
      },
    );
  }

  function applyNavigationTransition(
    transition: NavigationSpeechEndReason | "continue",
    commit: () => void,
  ) {
    if (transition === "replaced") {
      applyNavigationReplacementTransition(
        speechBoundaryRef.current,
        navigationAsyncRef.current,
        () => {},
        commit,
      );
      return;
    }
    if (transition === "continue") {
      commit();
      return;
    }
    discardActiveCheckpoint();
    applyTerminalNavigationTransition(
      speechBoundaryRef.current,
      navigationAsyncRef.current,
      transition,
      () => {},
      commit,
    );
  }

  function setActiveNavigationOpen(open: boolean) {
    if (open) activeProgressOwner.current = true;
    applyNavigationTransition(open ? "continue" : "closed", () => setNavOpen(open));
  }

  const finishMemoriesIntro = useCallback(() => {
    setMemoriesIntro(false);
    setJourneyIntroOpen(true);
  }, []);

  useEffect(() => {
    if (navOpen && !routeCompleted && navigationStartedAt.current === null) {
      navigationStartedAt.current = Date.now();
      setMemoryNavigationSeconds(undefined);
    }
    if (routeCompleted && navigationStartedAt.current !== null) {
      setMemoryNavigationSeconds(Math.max(0, (Date.now() - navigationStartedAt.current) / 1000));
      navigationStartedAt.current = null;
    }
    if (!navOpen && !routeCompleted) navigationStartedAt.current = null;
  }, [navOpen, routeCompleted]);

  function setJourneyIntroductionOpen(open: boolean) {
    applyNavigationTransition("continue", () => setJourneyIntroOpen(open));
  }

  function toggleNavigationVoice() {
    setVoiceOn((enabled) => {
      if (enabled) speechBoundaryRef.current?.cancel();
      return !enabled;
    });
  }

  async function onOffRoute(origin: { lat: number; lng: number }) {
    if (
      !navOpen ||
      !result ||
      offlineActive ||
      rerouteBusyRef.current ||
      Date.now() - rerouteLastRef.current < 60000
    )
      return;
    const session = navigationSessionRef.current.current;
    const attempt = {};
    rerouteAttemptRef.current = attempt;
    rerouteBusyRef.current = true;
    rerouteLastRef.current = Date.now();
    speechBoundaryRef.current?.cancel();
    setStepProgress(null);
    setRerouteStatus("Rerouting…");
    try {
      await checkpointNavigation("reroute_attempt");
      if (
        navigationSessionRef.current.current !== session ||
        !navigationSessionCanSpeak(navigationSessionRef.current)
      )
        return;
      const directions = await withNavigationDeadline(
        (signal) =>
          recoverRouteFn({
            signal,
            data: {
              origin,
              destination: { lat: result.end.lat, lng: result.end.lng },
              journeyId: result.journey_history_id ?? undefined,
            },
          }),
        30000,
      );
      if (
        navigationSessionRef.current.current !== session ||
        !navigationSessionCanSpeak(navigationSessionRef.current)
      )
        return;
      await checkpointNavigation("replacement", directions);
      if (
        navigationSessionRef.current.current !== session ||
        !navigationSessionCanSpeak(navigationSessionRef.current)
      )
        return;
      applyNavigationTransition("replaced", () => {
        setRecoveryDirections(directions);
        setStepProgress(null);
        setProgress(null);
        setWaypointFact(null);
        setLiveNarrationAuthorized(false);
        setRerouteStatus("Route updated to your destination");
      });
    } catch {
      if (
        navigationSessionRef.current.current === session &&
        navigationSessionCanSpeak(navigationSessionRef.current)
      )
        setRerouteStatus("Route recovery unavailable. Stop safely before checking your route.");
    } finally {
      if (rerouteAttemptRef.current === attempt) {
        rerouteAttemptRef.current = null;
        rerouteBusyRef.current = false;
      }
    }
  }

  function onLocationTick() {
    // No verified road-bound source: nearby OSM tags do not establish the active road speed limit.
    setSpeedKmh(null);
  }

  useEffect(() => {
    if (navOpen && !stepProgress) speechBoundaryRef.current?.cancel();
  }, [navOpen, stepProgress]);

  // Turn-by-turn voice cues
  useEffect(() => {
    if (!navOpen || !stepProgress || rerouteBusyRef.current) return;
    const instruction = maneuverText(stepProgress.step);
    const unitsCopy = units === "mi";
    const requests = [
      instruction,
      `${unitsCopy ? "In 200 yards" : "In 200 metres"}, ${instruction}`,
      `${unitsCopy ? "In about a third of a mile" : "In about 500 metres"}, ${instruction}`,
    ];
    for (const text of requests) {
      speechBoundaryRef.current?.prepare?.({
        text,
        kind: "navigation",
        profile: localVoiceProfile,
        volume: 1,
      });
    }
  }, [localVoiceProfile, navOpen, stepProgress, units]);

  useEffect(() => {
    if (!navOpen || !stepProgress || rerouteBusyRef.current) return;
    const { stepIndex, distanceToManeuverMeters: dist, step } = stepProgress;
    const instr = maneuverText(step);
    if (stepIndex !== lastStepIdxRef.current) {
      speechBoundaryRef.current?.cancel();
      lastStepIdxRef.current = stepIndex;
    }
    const cue = navigationCue(dist, units);
    if (!voiceOn || routeCompleted || !navigationSessionCanSpeak(navigationSessionRef.current)) {
      recordNavigationTiming({
        event: "speech",
        state: "suppressed",
        reason: !voiceOn ? "muted" : "inactive",
        step: stepIndex,
        fixAt: stepProgress.fixTimestamp,
      });
      return;
    }
    if (cue && stepProgress.fixTimestamp !== undefined) {
      const attempt = cuePlayback.current.request({
        step: stepIndex,
        threshold: cue.threshold,
        fixAt: stepProgress.fixTimestamp,
      });
      if (attempt && !speak(`${cue.prefix}${instr}`, "navigation", attempt))
        attempt.onPlayback("failed");
    } else cuePlayback.current.observe(null);

    // `speak` reads the latest voice preferences; cue scheduling is driven only by route progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepProgress, navOpen, units]);

  // Discovery cues yield to manoeuvres and navigation speech. Stale events are
  // discarded so a blocked cue never turns into a backlog later in the drive.
  useEffect(() => {
    if (
      !navOpen ||
      !progress ||
      !liveNarrationAuthorized ||
      effectiveNarrationMode === "off" ||
      recoveryDirections ||
      !result?.narrationEvents?.length
    )
      return;
    const elapsedSeconds = Math.max(
      0,
      (selectedRoute?.durationSeconds ?? 0) - progress.remainingSeconds,
    );
    const upcoming = result.narrationEvents.find((event, index) => {
      const id = event.identity || `event-${index}`;
      const triggerAt = event.triggerAtSeconds ?? Math.max(0, event.atSeconds - 60);
      return (
        !event.hasBeenSpoken &&
        !narrationSpokenRef.current.has(id) &&
        triggerAt >= elapsedSeconds &&
        triggerAt - elapsedSeconds <= 120
      );
    });
    if (!upcoming) return;
    speechBoundaryRef.current?.prepare?.({
      text: upcoming.text,
      kind: "narration",
      profile: localVoiceProfile,
      volume: narrationPreferences.volume,
    });
  }, [
    recoveryDirections,
    effectiveNarrationMode,
    liveNarrationAuthorized,
    localVoiceProfile,
    narrationPreferences.volume,
    navOpen,
    progress,
    result,
    selectedRoute?.durationSeconds,
  ]);

  useEffect(() => {
    if (recoveryDirections || !navOpen || !progress || !result?.narrationEvents?.length) return;
    const elapsedSeconds = Math.max(
      0,
      (selectedRoute?.durationSeconds ?? 0) - progress.remainingSeconds,
    );
    const decision = selectNarrationEvent({
      events: result.narrationEvents,
      elapsedSeconds,
      mode: effectiveNarrationMode,
      spokenEventIds: narrationSpokenRef.current,
      lastNarrationAtSeconds: lastNarrationAtRef.current,
      manoeuvreImminent: !!stepProgress && stepProgress.distanceToManeuverMeters <= 700,
      navigationSpeaking: speechBoundaryRef.current?.isSpeaking() ?? false,
      navigationCertain: progress.onRoute,
    });
    decision.skippedEventIds.forEach((id) => narrationSpokenRef.current.add(id));
    if (!decision.event || !decision.eventId) return;
    if (speak(decision.event.text, "narration")) {
      narrationSpokenRef.current.add(decision.eventId);
      lastNarrationAtRef.current = elapsedSeconds;
      setWaypointFact({
        name: decision.event.name ?? "Featured discovery",
        text: decision.event.text,
      });
    }
    // `speak` reads the current local voice and volume settings without rescheduling old events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    recoveryDirections,
    effectiveNarrationMode,
    navOpen,
    progress,
    result,
    selectedRoute?.durationSeconds,
    stepProgress,
  ]);

  // Mark complete only after this navigation session observes genuine progress and
  // two consecutive on-route arrival fixes for the currently selected route.
  useEffect(() => {
    if (!navOpen || !result || !selectedRouteIdentity || routeCompleted) return;
    const next = observeArrival(arrivalRef.current, selectedRouteIdentity, progress);
    arrivalRef.current = next;
    if (!next.completed) return;
    discardActiveCheckpoint();

    // Recovery has a new path without verified discovery/scoring associations.
    // Complete navigation, but never award the original route's discoveries.
    if (recoveryDirections) {
      applyTerminalNavigationTransition(
        speechBoundaryRef.current,
        navigationAsyncRef.current,
        "completed",
        () => {},
        () => setRouteCompleted(true),
      );
      return;
    }
    const summary = buildJourneySummary(result);
    if (!summary) return;
    const achievementResult = applyJourneyCompletion(loadAchievementProgress(userId), {
      distanceMiles: summary.distanceMeters / 1609.344,
      discoveries: summary.discoveries,
    });
    const completed = applyTerminalNavigationTransition(
      speechBoundaryRef.current,
      navigationAsyncRef.current,
      "completed",
      () => {},
      () => {
        saveAchievementProgress(userId, achievementResult.progress);
        setCompletionSummary(summary);
        setUnlockedAchievements(achievementResult.unlocked);
        setRouteCompleted(true);
      },
    );
    if (!completed) return;
    if (result.journey_history_id) {
      void persistJourneyTransitionWithRetry({
        id: result.journey_history_id,
        transition: "completed",
        ...completedJourneyMetrics(result.scenic_score, navigationStartedAt.current),
        // Planned discovery times do not prove a place was encountered.
        discoveryCountEncountered: null,
        persist: (transition) => transitionJourneyHistoryFn({ data: transition }),
      }).catch(() => toast.error("Journey history will retry when you complete another action."));
    }
    capture(AnalyticsEvent.RouteCompleted, {
      title: summary.title,
      scenic_score: summary.scenicScore,
      completion_percent: 100,
      distance_meters: summary.distanceMeters,
      duration_seconds: summary.durationSeconds,
      waypoint_count: result.waypoints.length,
    });
    void playHaptic("completion");
  }, [
    navOpen,
    progress,
    result,
    recoveryDirections,
    routeCompleted,
    selectedRouteIdentity,
    transitionJourneyHistoryFn,
    userId,
  ]);

  // Route Abandoned: navigation closed before completion.
  const abandonRef = useRef<{ armed: boolean; lastPercent: number }>({
    armed: false,
    lastPercent: 0,
  });
  useEffect(() => {
    if (navOpen) {
      abandonRef.current.armed = true;
      abandonRef.current.lastPercent = progress?.percent ?? 0;
    } else if (abandonRef.current.armed) {
      abandonRef.current.armed = false;
      if (!routeCompleted && abandonRef.current.lastPercent > 0) {
        capture(AnalyticsEvent.RouteAbandoned, {
          title: result?.title,
          scenic_score: result?.scenic_score,
          completion_percent: Math.round(abandonRef.current.lastPercent),
          distance_meters: result?.directions?.distanceMeters ?? null,
        });
      }
    }
  }, [navOpen, progress, result, routeCompleted]);

  // Reset the live speed display when navigation closes.
  useEffect(() => {
    if (!navOpen) {
      setSpeedKmh(null);
    }
  }, [navOpen]);

  async function runPlan(overrides?: {
    moods?: string[];
    themes?: string[];
    extra?: number;
    draft?: CachedPlannerState;
  }) {
    if (generationBusy.current) return;
    const origin = overrides?.draft?.start ?? start;
    const destination = overrides?.draft?.end ?? end;
    console.log("[Route] request started");
    console.log(
      "[Route] location present:",
      Boolean(start.trim()),
      "destination present:",
      Boolean(end.trim()),
    );
    if (!origin.trim() || !destination.trim()) {
      setPlanError("Enter a starting point and a destination first.");
      toast.error("Enter a start and end");
      return;
    }
    // Don't pre-check the session here: getSession() can briefly return null
    // during a token refresh and would wrongly kick the user out. The server
    // function middleware will surface a real 401 via the mutation's onError.

    discardActiveCheckpoint();
    setMapError(null);
    setPlanError(null);
    applyNavigationTransition(navOpen ? "cleared" : "continue", () => {
      setNavOpen(false);
      setResult(null);
      setResultGenerationPath(undefined);
      setRouteSummary(null);
      setProgress(null);
    });
    const m = overrides?.draft?.moods ?? overrides?.moods ?? moods;
    const t = overrides?.draft?.themes ?? overrides?.themes ?? themes;
    const submittedPreferences = normalizeJourneyPreferences({
      mood: m.join(", "),
      theme: t.join(", "),
      extraMinutes: overrides?.draft?.requestedExtraMinutes ?? overrides?.extra ?? extra,
    });
    const submittedStops = (overrides?.draft?.stops ?? stops)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const fingerprint = journeyRequestIdentity({
      origin,
      destination,
      stops: submittedStops,
      ...submittedPreferences,
      discover: overrides?.draft?.discover ?? discover,
      foodSubtype: overrides?.draft?.foodSubtype ?? foodSubtype,
    });
    const token = requestCoordinatorRef.current!.begin(fingerprint);
    generationBusy.current = true;
    originRevision.current++;
    setPlanPending(true);
    const request = {
      start: origin.trim(),
      end: destination.trim(),
      stops: submittedStops,
      mood: submittedPreferences.mood,
      theme: submittedPreferences.theme,
      discover: overrides?.draft?.discover ?? discover,
      foodSubtype: overrides?.draft?.foodSubtype ?? foodSubtype,
      extraMinutes: submittedPreferences.extraMinutes,
    };
    plan.mutate({
      ...request,
      journeyId: generationRetry.current.requestId(authenticatedUserId, JSON.stringify(request)),
      token,
      fingerprint,
      startLabel: overrides?.draft?.startLabel ?? (origin === start ? startLabel : null),
    });
  }

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const draft = consumePlannerContinuation(authenticatedUserId);
      if (draft) void runPlan({ draft });
    });
    return () => {
      cancelled = true;
    };
    // Intent is consumed synchronously; the server rechecks access on every request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedUserId]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void playHaptic("start");
    await runPlan();
  }

  const points = result
    ? [
        {
          lat: result.start.lat,
          lng: result.start.lng,
          label: journeyEndpointLabel(
            result.start.address,
            "Starting point",
            result.plannerState?.startLabel,
          ),
          kind: "start" as const,
        },
        ...result.waypoints.map((w) => ({
          lat: w.lat,
          lng: w.lng,
          label: w.name,
          kind: "waypoint" as const,
        })),
        {
          lat: result.end.lat,
          lng: result.end.lng,
          label: journeyEndpointLabel(result.end.address, "Destination"),
          kind: "end" as const,
        },
      ]
    : [];

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      {recoveryOffer && !navOpen && (
        <section
          aria-label="Journey recovery"
          className="mb-4 rounded-xl border border-border bg-card p-4"
        >
          <p className="mb-3 text-sm">
            Your active journey can be resumed. Stop safely before continuing.
          </p>
          <Button disabled={resumePending || !online} onClick={() => void resumeActiveJourney()}>
            Resume journey
          </Button>
          <Button variant="outline" className="ml-2" onClick={discardActiveCheckpoint}>
            Start over
          </Button>
        </section>
      )}
      {introductoryNotice && (
        <p
          role="status"
          className="mb-4 rounded-xl border border-border bg-card p-4 text-sm text-ink"
        >
          {introductoryNotice}
        </p>
      )}
      {result?.resumedIntroductory && (
        <p
          className="mb-4 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
          role="status"
        >
          {resumedJourneyLabel(result.resumedIntroductory.generatedAt)}
        </p>
      )}
      {!online &&
        (isPremium ? (
          <OfflineBanner className="mb-4" />
        ) : (
          <OfflineUpgradeBanner className="mb-4" />
        ))}
      {result?.surprise && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              discardActiveCheckpoint();
              setResult(null);
              setEnd("");
            }}
          >
            Plan my drive
          </Button>
          <Button variant="outline" onClick={() => void navigate({ to: "/surprise" })}>
            Another surprise
          </Button>
        </div>
      )}
      {!result?.surprise && (
        <header className="mb-8 max-w-md">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Plan my drive
          </p>
          <h1 className="mt-3 font-serif text-4xl leading-[1.08] tracking-tight text-ink sm:text-5xl">
            Make the journey yours.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Choose where you’re going and how you’d like to get there.
          </p>
        </header>
      )}
      <div
        className={
          result?.surprise
            ? "grid gap-6"
            : "grid gap-6 lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]"
        }
      >
        {/* Form */}
        {!result?.surprise && (
          <Card className="min-w-0 rounded-3xl border-border bg-card p-5 shadow-paper sm:p-8">
            <form onSubmit={onSubmit} className="plan-route-fields space-y-8">
              <div>
                <AddressAutocomplete
                  providerEnabled={isPremium || ownerTesting}
                  id="start"
                  label="Starting from"
                  placeholder="e.g. San Francisco, CA"
                  {...originInputPresentation(start, startLabel)}
                  onChange={setStart}
                />
                <button
                  type="button"
                  onClick={requestLocationForStart}
                  disabled={locating}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline disabled:opacity-60"
                >
                  {locating ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Crosshair className="h-3 w-3" />
                  )}
                  {locating ? "Locating…" : "Use my current location"}
                </button>
                {startLocationMessage && (
                  <p
                    role={startLocationMessage.kind === "error" ? "alert" : "status"}
                    className={`mt-1.5 text-xs ${
                      startLocationMessage.kind === "error" ? "text-destructive" : "text-amber-700"
                    }`}
                  >
                    {startLocationMessage.text}
                  </p>
                )}
              </div>

              {/* Stops between start and end */}
              {stops.length > 0 && (
                <div className="space-y-3">
                  {stops.map((value, i) => (
                    <div key={i} className="flex items-end gap-2">
                      <div className="min-w-0 flex-1">
                        <AddressAutocomplete
                          providerEnabled={isPremium || ownerTesting}
                          id={`stop-${i}`}
                          label={`Stop ${i + 1}`}
                          placeholder="Add a place to visit"
                          value={value}
                          onChange={(v) =>
                            setStops((arr) => arr.map((x, idx) => (idx === i ? v : x)))
                          }
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setStops((arr) => arr.filter((_, idx) => idx !== i))}
                        className="flex h-13 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                        title="Remove stop"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {stops.length < 8 && (
                <button
                  type="button"
                  onClick={() => setStops((arr) => [...arr, ""])}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" /> Add a stop
                </button>
              )}

              <AddressAutocomplete
                providerEnabled={isPremium || ownerTesting}
                id="end"
                label="Heading to"
                placeholder="e.g. Monterey, CA"
                value={end}
                onChange={setEnd}
              />

              <JourneyPreferenceFields
                value={canonicalPreferenceModel({ moods, themes, discover, foodSubtype })}
                onChange={(v) => {
                  setMoods(v.moods);
                  setThemes(v.themes);
                  setDiscover(v.discover);
                  setFoodSubtype(v.foodSubtype);
                }}
              />
              <div>
                <EducationHint hint="extra-time-v1" />
                <div className="flex items-baseline justify-between">
                  <Label>Extra time you'll spare</Label>
                  <span className="font-serif text-lg font-semibold text-primary">{extra} min</span>
                </div>
                <Slider
                  value={[extra]}
                  min={0}
                  max={180}
                  step={5}
                  onValueChange={(v) => setExtra(v[0])}
                  className="mt-3"
                />
              </div>

              <Button
                type="submit"
                className="min-h-14 w-full rounded-2xl font-serif text-xl shadow-stamp"
                disabled={planPending}
              >
                {planPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />
                    {LOADING_STAGES[loadingStage]}
                  </>
                ) : currentJourneyMode === "fastest" ? (
                  <>
                    <Navigation className="mr-2 h-4 w-4" />
                    {journeyCtaLabel({ mood: "", theme: "", extraMinutes: 0 })}
                  </>
                ) : (
                  <>
                    {journeyCtaLabel({
                      mood: moods.join(", "),
                      theme: themes.join(", "),
                      extraMinutes: extra,
                    })}
                  </>
                )}
              </Button>

              {planError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm leading-snug text-destructive"
                >
                  {planError}
                </p>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full text-xs"
                disabled={!start.trim() || !end.trim() || saveSearchMut.isPending}
                onClick={() => saveSearchMut.mutate()}
              >
                <Bookmark className="mr-2 h-3.5 w-3.5" />{" "}
                {saveSearchMut.isPending ? "Saving search…" : "Save this search"}
              </Button>
              <p className="text-center text-[11px] text-muted-foreground">
                Mood, theme and extra time are optional — leave all three neutral for the fastest
                route.
              </p>
            </form>

            {/* Saved searches */}
            <div className="mt-6 border-t border-border pt-5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-serif text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  <History className="h-3.5 w-3.5" /> Recent searches
                </h2>
                {(searchesQuery.data?.length ?? 0) > 0 && (
                  <AlertDialog open={clearSearchesOpen} onOpenChange={setClearSearchesOpen}>
                    <AlertDialogTrigger asChild>
                      <button
                        type="button"
                        disabled={clearAllSearchesMut.isPending}
                        className="text-[11px] text-muted-foreground underline-offset-2 hover:text-destructive hover:underline disabled:opacity-50"
                      >
                        Clear all
                      </button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Clear all recent searches?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This will permanently remove all {searchesQuery.data?.length} saved
                          searches. This cannot be undone.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={clearAllSearchesMut.isPending}>
                          Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={(e) => {
                            e.preventDefault();
                            clearAllSearchesMut.mutate();
                          }}
                          disabled={clearAllSearchesMut.isPending}
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                          {clearAllSearchesMut.isPending ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <Trash2 className="mr-2 h-4 w-4" />
                          )}
                          Clear all
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
              {searchesQuery.isLoading ? (
                <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
              ) : (searchesQuery.data?.length ?? 0) === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  No saved searches yet. Save one to reuse it later.
                </p>
              ) : (
                <ul className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                  {searchesQuery.data!.map((s) => (
                    <li
                      key={s.id}
                      className="group flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => applySavedSearch(s)}
                        className="min-w-0 flex-1 text-left"
                        title="Load this search"
                      >
                        <div className="truncate font-medium text-ink">
                          {journeyEndpointLabel(s.start_address, "Starting point")} →{" "}
                          {journeyEndpointLabel(s.end_address, "Destination")}
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                          {[s.mood, s.theme].filter(Boolean).join(" · ") ||
                            (journeyMode({
                              mood: s.mood,
                              theme: s.theme,
                              extraMinutes: s.extra_minutes,
                            }) === "fastest"
                              ? "Fastest"
                              : "Scenic")}{" "}
                          · +{s.extra_minutes}m
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSearchMut.mutate(s.id)}
                        disabled={deleteSearchMut.isPending}
                        title="Remove from history"
                        className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        )}

        {/* Result */}
        <div ref={resultRef} className="min-w-0 space-y-6 scroll-mt-24">
          {result && (
            <Card className="min-w-0 border-border bg-card p-4 shadow-paper sm:p-6">
              <div
                className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 0)}`}
              >
                <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-primary">
                  Today&apos;s journey
                </div>
                <h2 className="mt-2 break-words font-serif text-3xl font-semibold text-ink sm:text-4xl">
                  {result.title}
                </h2>
                {result.selectedWinner === "scenik" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    <span className="rounded-full bg-primary px-3 py-1 font-semibold text-primary-foreground">
                      ✨ Scenik Recommended
                    </span>
                    {result.selectedWaypointReason && (
                      <span className="text-muted-foreground">
                        Journey highlights:{" "}
                        <strong className="text-ink">{result.selectedWaypointReason}</strong>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-5 rounded-2xl border border-primary/25 bg-background p-4 shadow-paper sm:p-6">
                <div
                  className={`flex flex-col gap-4 transition-all duration-500 ease-out motion-reduce:transition-none sm:flex-row sm:items-center sm:justify-between ${revealClass(revealStage >= 1)}`}
                >
                  <div>
                    <div className="flex flex-wrap items-end gap-x-2">
                      <span className="font-serif text-6xl font-semibold leading-none text-primary sm:text-7xl">
                        {result.scenic_score}
                      </span>
                      <span className="pb-1 font-serif text-xl text-muted-foreground">/ 100</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-sm font-semibold text-ink">
                        {scoreLabel(result.scenic_score)}
                      </span>
                    </div>
                  </div>
                  <div className="max-w-md">
                    <p className="text-sm font-medium leading-relaxed text-ink">{evidenceLine}</p>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      {result.journeyTimeline?.length ?? 0} verified discoveries
                    </p>
                  </div>
                </div>

                {(result.badges?.length ?? 0) > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2" aria-label="Route badges">
                    {result.badges?.map((badge) => (
                      <span
                        key={badge}
                        className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                )}
                {selectedRoute && budgetExplanation && !result.surprise && (
                  <div
                    className={`mt-4 border-t border-border pt-4 transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 2)}`}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <strong className="font-serif text-xl text-ink">
                        {selectedRoute.duration ||
                          `${Math.round(selectedRoute.durationSeconds / 60)} min`}
                      </strong>
                      <span className="text-sm font-semibold text-primary">
                        +{budgetExplanation.usedMinutes} min vs fastest
                      </span>
                      <span className="text-sm text-muted-foreground">
                        Your allowance: up to {budgetExplanation.allowanceMinutes} min
                      </span>
                    </div>
                    {budgetExplanation.allowanceMinutes > 0 && (
                      <p className="mt-2 text-sm text-muted-foreground">
                        We used {budgetExplanation.usedMinutes} of your{" "}
                        {budgetExplanation.allowanceMinutes} extra minutes.{" "}
                        {budgetExplanation.explanation}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {result.score_breakdown &&
                (() => {
                  const visible = normalizeVisibleCategories(
                    result.score_breakdown,
                    result.scoring_version === "v3-category-10" ? "ten" : "legacy",
                  );
                  return (
                    <div
                      className={`mt-5 grid gap-3 transition-all duration-500 ease-out motion-reduce:transition-none sm:grid-cols-2 ${revealClass(revealStage >= 5)}`}
                    >
                      {(
                        [
                          ["Natural Beauty", visible.natural_beauty, 10, Leaf],
                          ["Points of Interest", visible.points_of_interest, 10, Landmark],
                          ["Mood Match", visible.mood_match, 10, Heart],
                          ["Road Character", visible.road_character, 10, RouteIcon],
                          ["Theme Match", visible.theme_match, 10, Sparkles],
                          ["Diversity", visible.diversity, 10, Shuffle],
                        ] as const
                      ).map(([label, value, maximum, Icon]) => {
                        const score = Number(value);
                        const max = Number(maximum);
                        const percentage = Math.round((score / max) * 100);
                        return (
                          <div
                            key={String(label)}
                            className="rounded-xl border border-border bg-background p-3.5"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-2">
                                <Icon
                                  aria-hidden="true"
                                  className="h-4 w-4 shrink-0 text-primary"
                                />
                                <span className="text-sm font-semibold text-ink">
                                  {String(label)}
                                </span>
                              </div>
                              <span className="shrink-0 font-serif text-sm font-semibold text-ink">
                                {score}/{max}
                              </span>
                            </div>
                            <div
                              className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
                              role="progressbar"
                              aria-label={`${String(label)}: ${score} out of ${max}, ${scoreLabel(percentage)}`}
                              aria-valuenow={score}
                              aria-valuemin={0}
                              aria-valuemax={max}
                            >
                              <div
                                className={`h-full rounded-full ${scoreBarClass(percentage)}`}
                                style={{ width: `${percentage}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

              {result.routeUpgradeCandidate?.available && (
                <div className="mt-5 rounded-xl border border-primary/30 bg-primary/5 p-4">
                  <h3 className="font-serif text-lg font-semibold text-ink">
                    Want an even better drive?
                  </h3>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="font-serif text-xl font-semibold text-primary">
                      Add {result.routeUpgradeCandidate.additionalMinutesBeyondSelectedRoute} more
                      minutes
                    </span>
                    <span className="text-sm font-semibold text-ink">
                      Scenic Score {result.routeUpgradeCandidate.currentScenicScore} →{" "}
                      {result.routeUpgradeCandidate.upgradeScenicScore}
                    </span>
                  </div>
                  <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Why it&apos;s better
                  </p>
                  <ul className="mt-1.5 space-y-1 text-sm text-muted-foreground">
                    {result.routeUpgradeCandidate.verifiedReasons.map((reason) => (
                      <li key={reason}>• {reason}</li>
                    ))}
                  </ul>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="button" onClick={acceptRouteUpgrade}>
                      Take the better route
                    </Button>
                    <Button type="button" variant="ghost" onClick={dismissRouteUpgrade}>
                      Keep current route
                    </Button>
                  </div>
                </div>
              )}
              {import.meta.env.DEV && (
                <InternalRouteDiagnostics diagnostics={result.routeGenerationDiagnostics} />
              )}
            </Card>
          )}

          <div
            ref={discoveryMapRef}
            tabIndex={-1}
            role="region"
            aria-label={
              highlightedDiscovery?.routeIdentity === selectedRouteIdentity
                ? `Journey map: ${highlightedDiscovery?.name}`
                : "Journey map"
            }
            className={`relative overflow-hidden rounded-2xl border border-border bg-muted shadow-paper transition-all duration-700 ease-out motion-reduce:transition-none ${
              result
                ? "h-[clamp(24rem,calc(62dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)),38rem)] sm:h-[clamp(28rem,52dvh,42rem)] lg:h-auto lg:aspect-[16/10]"
                : "aspect-[5/4] sm:aspect-[16/10]"
            } ${revealClass(!result || revealStage >= 4)}`}
          >
            {planPending ? (
              <JourneyLoadingExperience stage={loadingStage} />
            ) : planError ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
                <AlertTriangle
                  className="h-10 w-10 text-destructive opacity-80"
                  strokeWidth={1.5}
                />
                <p className="max-w-sm text-sm text-ink">{planError}</p>
                <Button size="sm" variant="outline" onClick={() => void runPlan()}>
                  <RefreshCw className="mr-2 h-3.5 w-3.5" /> Try again
                </Button>
              </div>
            ) : journeyAccessible && points.length > 0 ? (
              <>
                <ScenicMap
                  key={`plan-${selectedRoute?.identityFingerprint ?? "empty"}`}
                  points={points}
                  highlightedDiscovery={
                    highlightedDiscovery?.routeIdentity === selectedRouteIdentity
                      ? highlightedDiscovery
                      : null
                  }
                  encodedPolyline={selectedRoute?.encodedPolyline}
                  routeDistanceMeters={selectedRoute?.distanceMeters}
                  routeDurationSeconds={selectedRoute?.durationSeconds}
                  onProgress={(next) => {
                    if (!activeProgressOwner.current) setProgress(next);
                  }}
                  className="h-full w-full"
                  onError={(m) => setMapError(m)}
                  showUserLocation={locEnabled && !navOpen}
                  initialUserLocation={currentUserLocation}
                  onUserLocationChange={setCurrentUserLocation}
                  onLocationStatus={(s, msg) => {
                    setLocStatus(s);
                    setLocMessage(msg ?? null);
                  }}
                  showTraffic={showTraffic}
                  locationRetryKey={locRetryKey}
                  offline={offlineActive}
                  reports={reports}
                  onMapClick={(p) => setReportTarget(p)}
                  onReportDelete={(id) => deleteReportMut.mutate(id)}
                />

                {mapError && (
                  <div className="absolute left-2 right-2 top-2 z-10 flex items-start gap-2 rounded-md border border-destructive/40 bg-background/95 px-3 py-2 text-xs text-destructive shadow-paper sm:left-4 sm:right-auto sm:top-4 sm:max-w-sm">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="break-words leading-snug">{mapError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (locEnabled) {
                      setLocEnabled(false);
                    } else {
                      promptLocation(null);
                    }
                  }}
                  title={locEnabled ? "Hide my location" : "Show my location"}
                  className="absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-background/95 px-2.5 py-1.5 text-xs font-medium text-ink shadow-paper transition hover:border-primary/50 sm:right-4 sm:top-4 sm:px-3"
                >
                  {locEnabled && locStatus === "granted" ? (
                    <>
                      <LocateFixed className="h-3.5 w-3.5 text-primary" /> My location
                    </>
                  ) : (
                    <>
                      <LocateOff className="h-3.5 w-3.5" />{" "}
                      {locStatus === "denied" ? "Location unavailable" : "Show me"}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleTraffic}
                  title={showTraffic ? "Hide traffic overlay" : "Show traffic overlay"}
                  className={`absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium shadow-paper transition sm:left-auto sm:right-4 sm:top-14 sm:px-3 ${
                    showTraffic
                      ? "border-red-900 bg-red-900 text-white"
                      : "border-border bg-background/95 text-ink hover:border-red-900/50"
                  }`}
                >
                  <TrafficCone className="h-3.5 w-3.5" />
                  <span className="hidden xs:inline sm:inline">Traffic map</span>
                </button>

                <div className="absolute left-2 top-2 hidden max-w-[55%] rounded-md border border-border bg-background/95 px-3 py-1.5 text-[10px] text-muted-foreground shadow-paper sm:block">
                  Tap the map to report a camera, closure, works, or hazard.
                </div>
                {locEnabled &&
                  locMessage &&
                  (locStatus === "denied" ||
                    locStatus === "unsupported" ||
                    locStatus === "error") && (
                    <div className="absolute bottom-20 left-4 right-4 flex flex-col gap-2 rounded-md border border-border bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow-paper sm:right-auto sm:max-w-xs">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />{" "}
                        <span>{locMessage}</span>
                      </div>
                      {locStatus !== "unsupported" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 self-start px-3 text-xs"
                          onClick={retryLocation}
                        >
                          <RefreshCw className="mr-1.5 h-3 w-3" /> Try again
                        </Button>
                      )}
                    </div>
                  )}
                {result && (
                  <button
                    type="button"
                    onClick={openNav}
                    className="absolute bottom-4 right-4 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-stamp transition hover:opacity-90"
                  >
                    <Navigation className="h-4 w-4" /> Start route
                  </button>
                )}
                {result && locEnabled && locStatus === "granted" && progress && (
                  <div className="absolute bottom-4 left-4 max-w-[52%] rounded-xl border border-border bg-background/95 px-3 py-2 text-xs shadow-paper sm:max-w-[60%]">
                    {progress.onRoute ? (
                      <>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-serif text-sm font-semibold text-ink">
                            {routeCompleted ? 100 : Math.min(99, Math.round(progress.percent))}%
                          </span>
                          <span className="text-muted-foreground">
                            {formatKm(progress.remainingMeters)} left
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full bg-primary transition-all"
                            style={{ width: `${progress.percent}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[10px] text-muted-foreground">
                          ETA {formatEta(progress.etaRemainingSeconds ?? progress.remainingSeconds)}
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5 text-amber-700">
                        <AlertTriangle className="h-3.5 w-3.5" /> Off route (
                        {formatKm(progress.distanceFromRouteMeters)} away)
                      </div>
                    )}
                  </div>
                )}
                {result && (!progress || !progress.onRoute) && selectedRoute && (
                  <div className="absolute bottom-4 left-4 rounded-xl border border-border bg-background/95 px-3 py-2 text-xs shadow-paper">
                    ETA {formatEta(mapRemainingDurationSeconds(selectedRoute.durationSeconds))}
                  </div>
                )}
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-muted-foreground">
                <MapPin className="h-10 w-10 opacity-40" strokeWidth={1.25} />
                <p className="max-w-xs text-sm">
                  Your scenic route will appear here once Scenik has charted it.
                </p>
              </div>
            )}
          </div>

          {result && selectedRoute && budgetExplanation && (
            <Dialog open={journeyIntroOpen} onOpenChange={setJourneyIntroductionOpen}>
              <DialogContent
                className="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden border-primary/20 bg-background p-0 sm:max-w-2xl"
                style={{
                  maxHeight:
                    "calc(100dvh - max(1.5rem, env(safe-area-inset-top)) - max(1.5rem, env(safe-area-inset-bottom)))",
                }}
              >
                <div className="relative bg-gradient-to-br from-primary via-primary/90 to-amber-800 px-6 pb-7 pt-10 text-primary-foreground sm:px-9">
                  <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
                  <div
                    className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 0)}`}
                  >
                    <p className="text-xs font-semibold uppercase tracking-[0.25em] text-white/75">
                      Today&apos;s journey
                    </p>
                    <DialogTitle className="mt-3 max-w-xl font-serif text-3xl leading-tight sm:text-4xl">
                      {result.surprise?.destinationName ?? result.title}
                    </DialogTitle>
                    {result.surprise && (
                      <p className="mt-3 text-sm">
                        {result.surprise.reason} · {result.mood} · {result.theme}
                      </p>
                    )}
                  </div>
                  <div className="mt-6 flex flex-wrap items-end gap-5">
                    <div
                      className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 1)}`}
                    >
                      <div className="flex items-end gap-2">
                        <div className="font-serif text-5xl font-semibold leading-none">
                          {result.scenic_score}
                        </div>
                        <div className="pb-1 font-serif text-lg text-white/75">/ 100</div>
                      </div>
                      <div className="mt-1 text-xs font-medium text-white/85">
                        {scoreLabel(result.scenic_score)}
                      </div>
                    </div>
                    <div className="h-10 w-px bg-white/25" />
                    <div
                      className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 2)}`}
                    >
                      <div className="font-serif text-xl font-semibold">
                        {selectedRoute.duration ||
                          completedDurationLabel(selectedRoute.durationSeconds)}
                      </div>
                      <div className="mt-1 text-xs text-white/75">
                        {result.surprise
                          ? `Up to ${result.surprise.requestedDriveMinutes} min one way`
                          : `+${budgetExplanation.usedMinutes} min vs fastest`}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-6 sm:px-9">
                  <div
                    className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 2)}`}
                  >
                    <p className="text-sm font-medium leading-relaxed text-ink">{evidenceLine}</p>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {result.surprise
                        ? result.surprise.reason
                        : journeyAllowancePresentation(
                            {
                              mood: result.mood,
                              theme: result.theme,
                              extraMinutes: result.extra_minutes,
                              generationPath: resultGenerationPath,
                            },
                            budgetExplanation,
                          )}
                    </p>
                  </div>
                  {topDiscoveries.length > 0 && (
                    <div
                      className={`transition-all duration-500 ease-out motion-reduce:transition-none ${revealClass(revealStage >= 3)}`}
                    >
                      <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                        {result.journeyTimeline.length} verified discoveries
                      </p>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {topDiscoveries.map((discovery, index) => (
                          <div
                            key={
                              discovery.identity ??
                              `${discovery.name}-${discovery.category}-${index}`
                            }
                            className="rounded-2xl border border-border bg-muted/30 p-3 transition duration-300 hover:-translate-y-0.5 hover:shadow-paper"
                          >
                            <MapPinned className="h-4 w-4 text-primary" />
                            <div className="mt-2 font-serif text-sm font-semibold text-ink">
                              {discovery.name}
                            </div>
                            <div className="mt-1 text-[11px] text-muted-foreground">
                              {discovery.category}
                            </div>
                            <div className="mt-2 text-[10px] font-medium text-primary/90">
                              Near the route · around {journeyTimeLabel(discovery.atSeconds)} into
                              your journey
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <DialogFooter className="sticky bottom-0 shrink-0 gap-2 border-t border-border bg-background/95 px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur sm:px-9 sm:gap-2">
                  <Button variant="outline" onClick={() => setJourneyIntroductionOpen(false)}>
                    {result.journeyTimeline.length > topDiscoveries.length
                      ? `View all ${result.journeyTimeline.length} discoveries`
                      : "Explore details"}
                  </Button>
                  <Button
                    onClick={() => {
                      setJourneyIntroductionOpen(false);
                      openNav();
                    }}
                  >
                    <Navigation className="mr-2 h-4 w-4" /> Begin journey
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}

          {result && (
            <ActiveNavigationDialog
              open={navOpen}
              title={result.title}
              onEnd={() => setActiveNavigationOpen(false)}

              guidance={
                <>
                  {/* Maneuver banner */}
                  {stepProgress && (
                    <div className="flex items-start gap-2 rounded-xl border border-border bg-background/95 px-3 py-2 shadow-paper">
                      <Navigation className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-muted-foreground">
                          In {formatKm(stepProgress.distanceToManeuverMeters)}
                          {stepProgress.step.maneuver
                            ? ` · ${maneuverLabel(stepProgress.step.maneuver)}`
                            : ""}
                        </div>
                        <div className="mt-0.5 break-words font-serif text-lg font-semibold text-ink sm:text-lg">
                          {maneuverText(stepProgress.step)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={toggleNavigationVoice}
                        title={voiceOn ? "Mute voice" : "Unmute voice"}
                        aria-label={voiceOn ? "Mute voice" : "Unmute voice"}
                        className="min-h-11 min-w-11 shrink-0 rounded-full border border-border bg-background p-2 text-ink hover:border-primary/50 active:bg-primary/20"
                      >
                        {voiceOn ? (
                          <Volume2 className="h-4 w-4" />
                        ) : (
                          <VolumeX className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  )}
                </>
              }
              information={
                <div className="space-y-2">
                  {rerouteStatus && (
                    <p
                      role="status"
                      className="rounded-xl border border-border bg-background/95 p-2 text-sm shadow-paper"
                    >
                      {rerouteStatus}
                    </p>
                  )}
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {/* Speed limit badge */}
                    {speedKmh != null &&
                      (() => {
                        const s = formatSpeed(speedKmh, units);
                        return (
                          <div className="shrink-0 flex items-center gap-2 rounded-xl border-2 border-red-600 bg-white px-3 py-1.5 shadow-paper">
                            <Gauge className="h-3.5 w-3.5 text-red-600" />
                            <div className="text-center leading-none">
                              <div className="font-serif text-lg font-bold text-ink">{s.value}</div>
                              <div className="text-xs uppercase tracking-wider text-muted-foreground">
                                {s.unit}
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                    <button
                      type="button"
                      onClick={toggleTraffic}
                      title={showTraffic ? "Hide traffic overlay" : "Show traffic overlay"}
                      aria-label="Traffic overlay"
                      aria-pressed={showTraffic}
                      className={`min-h-11 min-w-11 shrink-0 active:opacity-70 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-paper ${
                        showTraffic
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background/95 text-ink"
                      }`}
                    >
                      <TrafficCone className="h-4 w-4" />
                      <span>Traffic {showTraffic ? "ON" : "OFF"}</span>
                    </button>
                  </div>
                  {navOpen && navigationDiscoveries.length > 0 && (
                    <NavigationDiscovery
                      key={selectedRoute?.identityFingerprint}
                      events={navigationDiscoveries}
                      progress={progress}
                      elapsedSeconds={elapsedNavigationSeconds}
                      manoeuvreImminent={
                        !!stepProgress && stepProgress.distanceToManeuverMeters <= 700
                      }
                    />
                  )}
                </div>
              }
              footer={
                <>
                  {/* Live ETA pill */}
                  {progress && progress.onRoute && (
                    <div className="min-w-0 rounded-xl border border-border bg-background/95 px-3 py-2 text-xs shadow-paper">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-serif text-sm font-semibold text-ink">
                          {routeCompleted ? 100 : Math.min(99, Math.round(progress.percent))}%
                        </span>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-muted-foreground">
                          {formatKm(progress.remainingMeters)} left
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        ETA {formatEta(progress.etaRemainingSeconds ?? progress.remainingSeconds)}
                        <span className="block">
                          {Math.max(
                            0,
                            Math.ceil(
                              (progress.etaRemainingSeconds ?? progress.remainingSeconds) / 60,
                            ),
                          )}{" "}
                          min remaining
                        </span>
                      </div>
                    </div>
                  )}
                </>
              }
            >
              <div className="relative h-full min-h-0 w-full overflow-hidden bg-muted">
                {navError ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center sm:px-6">
                    <AlertTriangle className="h-8 w-8 text-destructive" strokeWidth={1.5} />
                    <p className="text-sm text-ink">
                      Unable to launch navigation. Please try again.
                    </p>
                    <Button
                      size="sm"
                      className="min-h-11"
                      variant="outline"
                      onClick={() => setNavError(null)}
                    >
                      <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
                    </Button>
                  </div>
                ) : (
                  <ActiveNavigationMap
                    key={`navigation-${selectedRoute?.identityFingerprint ?? "empty"}`}
                    journeyIdentity={selectedRoute?.identityFingerprint ?? "empty"}
                    minimumFixTimestamp={minimumFixTimestamp}
                    onOffRoute={onOffRoute}
                    points={
                      recoveryDirections ? points.filter((point) => point.kind === "end") : points
                    }
                    encodedPolyline={selectedRoute?.encodedPolyline}
                    routeDistanceMeters={selectedRoute?.distanceMeters}
                    routeDurationSeconds={selectedRoute?.durationSeconds}
                    onProgress={(next) => {
                      // Invalidation must survive React batching null and a fresh fix.
                      if (!next)
                        arrivalRef.current = observeArrival(
                          arrivalRef.current,
                          selectedRouteIdentity ?? "",
                          null,
                        );
                      setProgress(next);
                    }}
                    className="h-full w-full"
                    onError={() => setNavError("Unable to launch navigation. Please try again.")}
                    initialUserLocation={currentUserLocation}
                    onUserLocationChange={setCurrentUserLocation}
                    steps={recoveryDirections?.steps ?? result?.directions?.steps}
                    onStepChange={(next) => {
                      const valid = rerouteBusyRef.current ? null : next;
                      const cue = valid
                        ? navigationCue(valid.distanceToManeuverMeters, units)
                        : null;
                      cuePlayback.current.observe(
                        valid && cue && valid.fixTimestamp !== undefined
                          ? {
                              step: valid.stepIndex,
                              threshold: cue.threshold,
                              fixAt: valid.fixTimestamp,
                            }
                          : null,
                      );
                      if (!valid) speechBoundaryRef.current?.cancel();
                      setStepProgress(valid);
                    }}
                    showTraffic={showTraffic}
                    locationRetryKey={locRetryKey}
                    offline={offlineActive}
                    reports={reports}
                    onMapClick={(p) => setReportTarget(p)}
                    onReportDelete={(id) => deleteReportMut.mutate(id)}
                    onLocationTick={onLocationTick}
                  />
                )}
                {/* Location permission gate */}
                {locStatus === "denied" && !navLocGateDismissed && (
                  <div className="absolute inset-0 z-30 overflow-y-auto bg-background/95 p-4 backdrop-blur-sm">
                    <div className="mx-auto w-full max-w-sm rounded-2xl border border-border bg-background p-6 text-center shadow-stamp">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                        <LocateOff className="h-6 w-6 text-primary" />
                      </div>
                      <h3 className="mt-4 font-serif text-lg font-semibold text-ink">
                        Scenik needs your location to provide navigation
                      </h3>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Turn-by-turn guidance and live progress rely on your GPS. You can still view
                        the route on the map if you prefer not to share it.
                      </p>
                      <div className="mt-5 flex flex-col gap-2">
                        <Button
                          size="sm"
                          className="min-h-11"
                          onClick={() => {
                            getFastLocation(true)
                              .then((c) => {
                                setCurrentUserLocation(c);
                                setLocStatus("granted");
                                setLocMessage(null);
                                setLocRetryKey((k) => k + 1);
                                setNavLocGateDismissed(true);
                              })
                              .catch(() => {
                                setLocRetryKey((k) => k + 1);
                                toast.error(
                                  "Location permission is still blocked. Enable it in Settings and try again.",
                                );
                              });
                          }}
                        >
                          <LocateFixed className="mr-2 h-4 w-4" /> Try again
                        </Button>
                        <Button
                          size="sm"
                          className="min-h-11"
                          variant="outline"
                          onClick={() => setNavLocGateDismissed(true)}
                        >
                          Continue without location
                        </Button>
                        <Button
                          size="sm"
                          className="min-h-11"
                          variant="ghost"
                          onClick={() => setActiveNavigationOpen(false)}
                        >
                          Go back
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </ActiveNavigationDialog>
          )}

          {result && (
            <Card
              className={`border-border bg-card p-5 shadow-paper transition-all duration-700 ease-out motion-reduce:transition-none sm:p-6 ${revealClass(revealStage >= 6)}`}
            >
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="font-serif text-sm font-semibold uppercase tracking-widest text-muted-foreground">
                    The story of your journey
                  </h3>
                  <ol className="relative mt-4 space-y-1 before:absolute before:bottom-5 before:left-[15px] before:top-5 before:w-px before:bg-primary/25">
                    <li className="relative flex gap-4 rounded-2xl p-3">
                      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                        <MapPin className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 pb-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
                          Start
                        </span>
                        <div className="font-serif text-base font-semibold text-ink">
                          {journeyEndpointLabel(
                            result.start.address,
                            "Starting point",
                            result.plannerState?.startLabel,
                          )}
                        </div>
                      </div>
                    </li>
                    {discoveryPresentation.hasDiscoveries ? (
                      result.journeyTimeline.map((event, i) => (
                        <li
                          key={event.identity ?? `${event.name}-${event.category}-${i}`}
                          className="group relative flex gap-4 rounded-2xl p-3 transition duration-300 hover:bg-muted/40"
                        >
                          <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-background font-serif text-xs font-semibold text-primary shadow-sm transition group-hover:scale-105">
                            {i + 1}
                          </span>
                          <div className="min-w-0 pb-2">
                            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
                              {journeyTimeLabel(event.atSeconds)} · Passing
                            </span>
                            <strong className="block font-serif text-base text-ink">
                              {event.name}
                            </strong>
                          </div>
                        </li>
                      ))
                    ) : (
                      <li className="relative ml-12 rounded-xl bg-muted/35 p-3 text-xs leading-relaxed text-muted-foreground">
                        {discoveryPresentation.legacySummary ?? evidenceLine}
                      </li>
                    )}
                    <li className="relative flex gap-4 rounded-2xl p-3">
                      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary bg-background text-primary shadow-sm">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">
                          Arrival
                        </span>
                        <div className="font-serif text-base font-semibold text-ink">
                          {journeyEndpointLabel(result.end.address, "Destination")}
                        </div>
                      </div>
                    </li>
                  </ol>
                </div>
                <div>
                  {discoveryPresentation.showDiscoveryHeading && featuredDiscoveries.length > 0 ? (
                    <>
                      <h3 className="font-serif text-sm font-semibold uppercase tracking-widest text-muted-foreground">
                        Featured discoveries
                      </h3>
                      <div className="mt-4 space-y-3">
                        {featuredDiscoveries.map((place, i) => (
                          <FeaturedDiscoveryCard
                            key={place.identity ?? `${place.name}-${place.category}-card-${i}`}
                            place={place}
                            onShowMap={
                              !navOpen && online && !mapError && selectedRouteIdentity
                                ? (location) => {
                                    setHighlightedDiscovery({
                                      ...location,
                                      routeIdentity: selectedRouteIdentity,
                                    });
                                    requestAnimationFrame(() => {
                                      discoveryMapRef.current?.focus({ preventScroll: true });
                                      discoveryMapRef.current?.scrollIntoView({
                                        block: "center",
                                        behavior: "smooth",
                                      });
                                    });
                                  }
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    </>
                  ) : !discoveryPresentation.hasDiscoveries ? (
                    <div className="rounded-2xl border border-border bg-muted/25 p-5">
                      <h3 className="font-serif text-sm font-semibold uppercase tracking-widest text-muted-foreground">
                        Route character
                      </h3>
                      <p className="mt-3 text-sm leading-relaxed text-ink">{evidenceLine}</p>
                    </div>
                  ) : null}
                </div>
              </div>

              {routeCompleted && (completionSummary || recoveryDirections) && (
                <div
                  className="fixed inset-0 z-50 overflow-y-auto bg-[#f5f1e8]/98 px-4 py-8 backdrop-blur-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700 sm:py-12"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="journey-complete-title"
                >
                  <div className="mx-auto max-w-xl motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-700">
                    <div className="text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-primary">
                        <Check className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <p className="mt-5 text-xs font-semibold uppercase tracking-[0.28em] text-primary">
                        Journey complete
                      </p>
                      <h2
                        id="journey-complete-title"
                        className="mt-2 font-serif text-4xl font-semibold text-ink"
                      >
                        {recoveryDirections ? "Road endpoint reached" : completionSummary?.title}
                      </h2>
                      {!recoveryDirections && completionSummary && (
                        <div className="mt-6 motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:delay-300 motion-safe:duration-700">
                          <div className="font-serif text-6xl font-semibold leading-none text-ink">
                            {completionSummary.scenicScore}
                            <span className="ml-2 text-2xl font-normal text-muted-foreground">
                              / 100
                            </span>
                          </div>
                          <p className="mt-2 font-serif text-lg text-primary">
                            {scoreLabel(completionSummary.scenicScore)}
                          </p>
                        </div>
                      )}
                    </div>

                    {recoveryDirections && (
                      <p className="mt-4 text-center text-sm text-muted-foreground">
                        You’ve reached the routed road endpoint. Check safe access to your
                        destination before continuing.
                      </p>
                    )}
                    {!recoveryDirections && completionSummary && (
                      <div className="mt-9 rounded-2xl border border-border/80 bg-background/80 p-5 shadow-paper sm:p-7">
                        <h3 className="font-serif text-xl font-semibold text-ink">
                          Today you explored
                        </h3>
                        <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                          <div>
                            <dd className="font-serif text-xl font-semibold text-ink">
                              {formatDistance(completionSummary.distanceMeters, units)}
                            </dd>
                            <dt className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                              Distance
                            </dt>
                          </div>
                          <div className="border-x border-border px-2">
                            <dd className="font-serif text-xl font-semibold text-ink">
                              {completedDurationLabel(completionSummary.durationSeconds)}
                            </dd>
                            <dt className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                              Time
                            </dt>
                          </div>
                          <div>
                            <dd className="font-serif text-xl font-semibold text-primary">
                              +{completionSummary.extraMinutes} min
                            </dd>
                            <dt className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                              Scenic
                            </dt>
                          </div>
                        </dl>

                        <div className="mt-6 border-t border-border pt-5">
                          <h3 className="font-serif text-xl font-semibold text-ink">Discoveries</h3>
                          <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                            <p>{completionSummary.discoveryCounts.natural} natural places</p>
                            <p>{completionSummary.discoveryCounts.historic} historic places</p>
                            <p>
                              {completionSummary.discoveryCounts.waterside} waterside discoveries
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {!recoveryDirections &&
                      unlockedAchievements.map((achievement) => (
                        <div
                          key={achievement.key}
                          className="mt-4 flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3"
                        >
                          <Award className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                              New discovery badge
                            </p>
                            <p className="mt-0.5 font-serif text-lg font-semibold text-ink">
                              {achievement.name}
                            </p>
                          </div>
                        </div>
                      ))}

                    <div className="mt-7 grid gap-2">
                      {!recoveryDirections && (
                        <>
                          <Button
                            onClick={() => {
                              if (!save.isPending && !save.isSuccess) save.mutate();
                            }}
                            disabled={save.isPending || save.isSuccess}
                            className="w-full shadow-stamp"
                          >
                            <Bookmark className="mr-2 h-4 w-4" />
                            {save.isPending
                              ? "Saving…"
                              : save.isSuccess
                                ? "Journey saved"
                                : "Save Journey"}
                          </Button>
                          <JourneyMemoryCompletionPrompt onCreate={shareJourney} />
                        </>
                      )}
                      <Button
                        variant="ghost"
                        className="w-full"
                        onClick={() => {
                          setActiveNavigationOpen(false);
                          setRouteCompleted(false);
                          setCompletionSummary(null);
                        }}
                      >
                        Done
                      </Button>
                    </div>
                    <p className="mt-6 text-center font-serif text-sm italic text-muted-foreground">
                      Made for the journey.
                    </p>
                  </div>
                </div>
              )}

              {!routeCompleted && (
                <div className="mt-6 flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    onClick={() => {
                      if (save.isPending || save.isSuccess) return;
                      save.mutate();
                    }}
                    disabled={save.isPending || save.isSuccess}
                    className="w-full shadow-stamp sm:w-auto"
                  >
                    <Bookmark className="mr-2 h-4 w-4" />
                    {save.isPending ? "Saving…" : save.isSuccess ? "Saved" : "Save route"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      discardActiveCheckpoint();
                      if (navOpen) setActiveNavigationOpen(false);
                      requestCoordinatorRef.current?.reset();
                      setPlanPending(false);
                      generationBusy.current = false;
                      setPlanError(null);
                      setResult(null);
                      setResultGenerationPath(undefined);
                      setRouteSummary(null);
                      setProgress(null);
                      introductoryResumeAttempted.current = true;
                      startNewPlannerDraft(authenticatedUserId);
                      // Consume the explicit reopen URL so remounts/paywall return
                      // cannot restore the previous introductory result.
                      void navigate({ to: "/plan", search: {}, replace: true });
                    }}
                    disabled={save.isPending}
                    className="w-full sm:w-auto"
                  >
                    Start over
                  </Button>
                </div>
              )}
            </Card>
          )}
        </div>

        {memoriesIntro && !navOpen && (
          <JourneyMemoriesIntro
            key={authenticatedUserId}
            ownerId={authenticatedUserId}
            onDone={finishMemoriesIntro}
          />
        )}
        {journeyImage &&
          journeyImage.ownerId === authenticatedUserId &&
          routeCompleted &&
          !navOpen &&
          !recoveryDirections && (
            <JourneyMemoryEditor
              key={authenticatedUserId}
              ownerId={authenticatedUserId}
              data={journeyImage.data}
              onClose={() => setJourneyImage(null)}
            />
          )}

        {/* Report dialog */}
        <ReportDialog
          target={reportTarget}
          onCancel={() => setReportTarget(null)}
          onSubmit={(kind, note) => {
            if (!reportTarget) return;
            createReportMut.mutate({
              kind,
              note,
              lat: reportTarget.lat,
              lng: reportTarget.lng,
            });
          }}
          submitting={createReportMut.isPending}
        />

        <LocationDisclosure
          open={locationDisclosureOpen}
          onOpenChange={(open) => {
            setLocationDisclosureOpen(open);
            if (!open && pendingLocationActionRef.current) {
              const cancelledAction = pendingLocationActionRef.current;
              pendingLocationActionRef.current = null;
              if (cancelledAction === "start") {
                startLocationActiveRef.current = false;
                setLocating(false);
                console.info("[Location] loading cleared");
              }
            }
          }}
          onAllow={allowLocation}
        />
      </div>
    </div>
  );
}
