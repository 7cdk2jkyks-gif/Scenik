import { JourneyMemoriesSettings } from "@/components/JourneyMemoriesSettings";
import { deleteMemories } from "@/lib/journey-memories-store";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getMyProfile, updateMyProfile } from "@/lib/profiles.functions";
import {
  prepareAppleDeletion,
  finishAppleDeletion,
} from "@/lib/apple-deletion-prerequisites.functions";
import {
  reauthenticateAppleForDeletion,
  type AppleDeletionChallenge,
  type AppleDeletionProof,
} from "@/lib/apple-deletion-client";
import { isIOS } from "@/lib/native";
import { deleteMyAccount } from "@/lib/account.functions";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Ruler,
  Award,
  Crown,
  ExternalLink,
  Loader2,
  LogOut,
  Trash2,
  ShieldAlert,
  RefreshCw,
  ShieldCheck,
  Volume2,
  CircleHelp,
  Mail,
} from "lucide-react";
import { detectLocaleUnits } from "@/lib/units";
import { getMyBadges, getCustomerPortalUrl, restorePurchases } from "@/lib/payments.functions";
import { useSubscription } from "@/hooks/useSubscription";
import { useRCStoreState } from "@/hooks/useRevenueCat";
import { getPaddleEnvironment } from "@/lib/paddle";
import { BadgeGrid } from "@/components/BadgeGrid";
import { capture, reset as resetAnalytics } from "@/lib/analytics/client";
import { AnalyticsEvent } from "@/lib/analytics/events";
import { clearSensitiveRouteCache } from "@/lib/offline-cache";
import {
  loadNarrationPreferences,
  saveNarrationPreferences,
  type NarrationPreferences,
  type NarrationMode,
} from "@/lib/scenic-narration";
import { createBrowserSpeechBoundary, type LocalSpeechBoundary } from "@/lib/local-speech";
import { createPremiumSpeechBoundary } from "@/lib/premium-speech";
import { requestPremiumSpeech } from "@/lib/premium-speech.functions";
import { getMyScenikVoice, saveMyScenikVoice } from "@/lib/voice-preferences.functions";
import {
  DEFAULT_SCENIK_VOICE,
  SCENIK_VOICE_CATALOGUE,
  scenikVoiceQueryKey,
  type ScenikVoiceKey,
} from "@/lib/scenik-voice";
import {
  restoreRevenueCatPurchases,
  waitForServerPremium,
  type RevenueCatTransactionResult,
} from "@/lib/revenuecat";
import { clearPlannerSession } from "@/lib/planner-session";
import { clearAchievementProgress } from "@/lib/journey-achievements";
import { clearPreAuthOnboardingDraft } from "@/lib/onboarding-domain";

const VOICE_PREVIEW_LINE = "Welcome to Scenik. Let’s take the road worth remembering.";

export const Route = createFileRoute("/_authenticated/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const getFn = useServerFn(getMyProfile);
  const updateFn = useServerFn(updateMyProfile);
  const { data, isLoading } = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => getFn(),
  });

  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [units, setUnits] = useState<"auto" | "mi" | "km">("auto");
  const subscription = useSubscription();
  const isPremium = !!subscription.data?.isPremium;
  const [narration, setNarration] = useState<NarrationPreferences>(() =>
    loadNarrationPreferences(typeof window === "undefined" ? null : window.localStorage),
  );
  const speechBoundaryRef = useRef<LocalSpeechBoundary | null>(null);
  const requestPremiumSpeechFn = useServerFn(requestPremiumSpeech);
  const getMyScenikVoiceFn = useServerFn(getMyScenikVoice);
  const saveMyScenikVoiceFn = useServerFn(saveMyScenikVoice);
  const [scenikVoiceKey, setScenikVoiceKey] = useState<ScenikVoiceKey>(DEFAULT_SCENIK_VOICE);
  const previewVoiceKeyRef = useRef<ScenikVoiceKey>(DEFAULT_SCENIK_VOICE);
  const [previewCoolingDown, setPreviewCoolingDown] = useState(false);
  const [voiceOwnerId, setVoiceOwnerId] = useState<string | null>(null);
  useEffect(() => {
    void supabase.auth
      .getUser()
      .then(({ data: authData }) => setVoiceOwnerId(authData.user?.id ?? null));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setVoiceOwnerId(session?.user.id ?? null);
      setScenikVoiceKey(DEFAULT_SCENIK_VOICE);
      previewVoiceKeyRef.current = DEFAULT_SCENIK_VOICE;
    });
    return () => listener.subscription.unsubscribe();
  }, []);
  const voicePreferenceQuery = useQuery({
    queryKey: scenikVoiceQueryKey(voiceOwnerId),
    queryFn: () => getMyScenikVoiceFn(),
    enabled: !!voiceOwnerId && isPremium,
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (!voicePreferenceQuery.data) return;
    setScenikVoiceKey(voicePreferenceQuery.data.voiceKey);
    previewVoiceKeyRef.current = voicePreferenceQuery.data.voiceKey;
  }, [voicePreferenceQuery.data]);
  const saveVoice = useMutation({
    mutationFn: (voiceKey: ScenikVoiceKey) => saveMyScenikVoiceFn({ data: { voiceKey } }),
    onSuccess: ({ voiceKey }) => {
      qc.setQueryData(scenikVoiceQueryKey(voiceOwnerId), { voiceKey });
    },
    onError: () => {
      const prior = voicePreferenceQuery.data?.voiceKey ?? DEFAULT_SCENIK_VOICE;
      setScenikVoiceKey(prior);
      previewVoiceKeyRef.current = prior;
      toast.error("Your voice preference could not be saved.");
    },
  });
  const displayedNarrationMode =
    narration.mode === "full" && !isPremium ? "highlights" : narration.mode;
  const updateNarration = (next: NarrationPreferences) => {
    setNarration(next);
    try {
      saveNarrationPreferences(next, localStorage);
    } catch {
      toast.error("Narration settings could not be saved on this device.");
    }
  };
  useEffect(() => {
    const local = createBrowserSpeechBoundary();
    const boundary = isPremium
      ? createPremiumSpeechBoundary({
          local,
          requestAudio: (data) => requestPremiumSpeechFn({ data }),
          getVoiceKey: () => previewVoiceKeyRef.current,
        })
      : local;
    speechBoundaryRef.current = boundary;
    return () => {
      boundary?.dispose();
      if (speechBoundaryRef.current === boundary) speechBoundaryRef.current = null;
    };
  }, [isPremium, requestPremiumSpeechFn]);

  const previewVoice = (voiceKey: ScenikVoiceKey) => {
    if (previewCoolingDown) return;
    previewVoiceKeyRef.current = voiceKey;
    speechBoundaryRef.current?.cancel();
    setPreviewCoolingDown(true);
    const request = {
      text: VOICE_PREVIEW_LINE,
      kind: "preview",
      profile: voiceKey === "voice_1" ? ("calm" as const) : ("warm" as const),
      volume: narration.volume,
    } as const;
    const premium = speechBoundaryRef.current as LocalSpeechBoundary & {
      prepare?: (value: typeof request) => void;
    };
    premium.speak(request);
    window.setTimeout(() => setPreviewCoolingDown(false), 2_000);
  };
  useEffect(() => {
    if (!data) return;
    setDisplayName(data.display_name ?? "");
    setBio(data.bio ?? "");
    setUnits((data.units as "auto" | "mi" | "km") ?? "auto");
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      updateFn({
        data: { display_name: displayName.trim(), bio: bio.trim(), units },
      }),
    onSuccess: () => {
      toast.success("Settings saved");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const detected = detectLocaleUnits();

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="font-serif text-2xl font-semibold text-ink sm:text-3xl">Settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Profile, guidance and account preferences.
      </p>

      <JourneyMemoriesSettings />

      {isLoading ? (
        <p className="mt-8 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
          <h2 className="font-serif text-base font-semibold text-ink">Public profile</h2>
          <p className="mt-1 text-xs text-muted-foreground">Shown next to any routes you share.</p>

          <div className="mt-4 space-y-4">
            <div>
              <Label htmlFor="display_name">Display name</Label>
              <Input
                id="display_name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value.slice(0, 60))}
                placeholder="e.g. Coastal Wanderer"
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="bio">Bio</Label>
              <Textarea
                id="bio"
                value={bio}
                onChange={(e) => setBio(e.target.value.slice(0, 280))}
                placeholder="A line or two about the kind of drives you love…"
                rows={3}
                className="mt-1.5"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">{bio.length}/280</p>
            </div>
          </div>

          <div className="mt-6 border-t border-border pt-5">
            <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
              <Ruler className="h-4 w-4 text-primary" /> Units
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              How distances and speeds are shown across the app.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {[
                {
                  id: "auto" as const,
                  label: "Auto",
                  hint: `Detected: ${detected === "mi" ? "Miles" : "Kilometres"}`,
                },
                { id: "mi" as const, label: "Miles", hint: "mi · mph · ft" },
                {
                  id: "km" as const,
                  label: "Kilometres",
                  hint: "km · km/h · m",
                },
              ].map((opt) => {
                const active = units === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setUnits(opt.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-primary bg-primary/5"
                        : "border-border bg-background hover:border-primary/40"
                    }`}
                  >
                    <div
                      className={`font-serif text-sm font-semibold ${active ? "text-primary" : "text-ink"}`}
                    >
                      {opt.label}
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">{opt.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 border-t border-border pt-5">
            <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
              <Volume2 className="h-4 w-4 text-primary" /> Journey Narration
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Premium voices use secure cloud speech with immediate device fallback. Turn guidance
              always takes priority.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {[
                {
                  id: "off" as NarrationMode,
                  label: "Off",
                  hint: "Turn guidance only",
                },
                {
                  id: "highlights" as NarrationMode,
                  label: "Highlights",
                  hint: "A calm, occasional guide",
                },
                {
                  id: "full" as NarrationMode,
                  label: "Full Guide",
                  hint: isPremium ? "More discoveries" : "Scenik subscription required",
                },
              ].map((option) => {
                const locked = option.id === "full" && !isPremium;
                const active = displayedNarrationMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={locked}
                    onClick={() => updateNarration({ ...narration, mode: option.id })}
                    className={`rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-55 ${active ? "border-primary bg-primary/5" : "border-border bg-background hover:border-primary/40"}`}
                  >
                    <div
                      className={`font-serif text-sm font-semibold ${active ? "text-primary" : "text-ink"}`}
                    >
                      {option.label}
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">{option.hint}</div>
                  </button>
                );
              })}
            </div>

            <fieldset className="mt-5">
              <legend className="text-sm font-medium text-ink">Voice</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {SCENIK_VOICE_CATALOGUE.map((option) => {
                  const selected = scenikVoiceKey === option.key;
                  return (
                    <div
                      key={option.key}
                      className={`rounded-xl border p-3 transition ${selected ? "border-primary bg-primary/5" : "border-border bg-background"}`}
                    >
                      <label className="flex min-h-11 cursor-pointer items-start gap-3">
                        <input
                          type="radio"
                          name="scenik-voice"
                          value={option.key}
                          checked={selected}
                          disabled={!isPremium || saveVoice.isPending}
                          onChange={() => {
                            speechBoundaryRef.current?.cancel();
                            setScenikVoiceKey(option.key);
                            previewVoiceKeyRef.current = option.key;
                            saveVoice.mutate(option.key);
                          }}
                          className="mt-1 h-4 w-4 accent-primary"
                        />
                        <span>
                          <span className="block text-sm font-semibold text-ink">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {option.description}
                          </span>
                        </span>
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        disabled={!isPremium || previewCoolingDown}
                        onClick={() => previewVoice(option.key)}
                        aria-label={`Preview ${option.label}`}
                      >
                        <Volume2 className="mr-2 h-4 w-4" /> Preview
                      </Button>
                    </div>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-5">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="narration-volume">Narration volume</Label>
                <span className="text-xs text-muted-foreground">
                  {Math.round(narration.volume * 100)}%
                </span>
              </div>
              <input
                id="narration-volume"
                type="range"
                min="0"
                max="1"
                step="0.1"
                value={narration.volume}
                disabled={narration.mode === "off"}
                onChange={(event) =>
                  updateNarration({
                    ...narration,
                    volume: Number(event.target.value),
                  })
                }
                className="mt-2 w-full accent-primary disabled:opacity-50"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Device mute and accessibility settings are always respected.
              </p>
            </div>
          </div>

          <div className="mt-6 flex justify-end">
            <Button
              onClick={() => save.mutate()}
              disabled={save.isPending || !displayName.trim()}
              className="shadow-stamp"
            >
              {save.isPending ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </Card>
      )}

      <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
        <h2 className="font-serif text-base font-semibold text-ink">Your Scenik</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Update the kinds of journeys Scenik shapes for you.
        </p>
        <Link to="/retake-preferences">
          <Button variant="outline" className="mt-3">
            Retake preferences
          </Button>
        </Link>
      </Card>

      <SubscriptionSection />
      <BadgesSection />
      <HelpSupportSection />
      <PrivacySection />
      <DangerZone />
    </div>
  );
}

function HelpSupportSection() {
  return (
    <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
        <CircleHelp className="h-4 w-4 text-primary" /> Help &amp; Support
      </h2>
      <div className="mt-3 grid gap-2 text-sm">
        <Link
          to="/"
          state={{ appTourReplay: true }}
          className="min-h-11 rounded-lg py-2 font-medium text-primary underline underline-offset-4"
        >
          Replay app tour
        </Link>
        <Link
          to="/help"
          className="rounded-lg py-2 font-medium text-primary underline underline-offset-4"
        >
          Frequently Asked Questions
        </Link>
        <a
          href="mailto:support@goscenik.com"
          className="flex items-center gap-2 rounded-lg py-2 font-medium text-primary underline underline-offset-4"
        >
          <Mail className="h-4 w-4" /> Contact Scenik
        </a>
        <Link to="/privacy" className="rounded-lg py-2 text-ink/80">
          Privacy Policy
        </Link>
        <Link to="/terms" className="rounded-lg py-2 text-ink/80">
          Terms
        </Link>
        <Link to="/refund" className="rounded-lg py-2 text-ink/80">
          Subscription &amp; Refund Terms
        </Link>
        <Link to="/delete-account" className="rounded-lg py-2 text-ink/80">
          Delete account
        </Link>
      </div>
    </Card>
  );
}

function PrivacySection() {
  return (
    <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
        <ShieldCheck className="h-4 w-4 text-primary" /> Privacy &amp; location
      </h2>
      <p className="mt-2 text-sm text-ink/85">
        We use your location only to provide navigation and route guidance. Scenik does not store
        detailed location history or track your movements after navigation ends.
      </p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>Live GPS is used in-session for turn-by-turn guidance and route progress.</li>
        <li>We do not persist raw GPS coordinates after navigation ends.</li>
        <li>No continuous GPS tracks or background location history are collected.</li>
        <li>
          Analytics never receive precise coordinates — only aggregate events like route generated,
          started, completed.
        </li>
        <li>You can opt out of analytics any time from the consent banner.</li>
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        Read the full{" "}
        <Link to="/privacy" className="text-primary underline">
          Privacy Notice
        </Link>
        .
      </p>
    </Card>
  );
}

function DangerZone() {
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const deleteFn = useServerFn(deleteMyAccount);
  const prepareFn = useServerFn(prepareAppleDeletion);
  const finishFn = useServerFn(finishAppleDeletion);
  const [appleChallenge, setAppleChallenge] = useState<AppleDeletionChallenge | null>(null);
  useEffect(() => {
    setAppleChallenge(null);
  }, [user.id]);
  const [confirmText, setConfirmText] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  const del = useMutation({
    gcTime: 0,
    mutationFn: async (proof: Promise<AppleDeletionProof> | undefined) => {
      if (proof) {
        try {
          const verifiedProof = await proof;
          await deleteMemories(user.id);
          return await finishFn({ data: verifiedProof });
        } finally {
          setAppleChallenge(null);
        }
      }
      const preparation = await prepareFn({ data: { platform: isIOS() ? "native" : "web" } });
      if (preparation.required) {
        setAppleChallenge(preparation);
        return null;
      }
      await deleteMemories(user.id);
      return deleteFn();
    },
    onSuccess: async (result) => {
      if (!result?.ok) return;
      const current = await supabase.auth.getSession();
      if (current.data.session?.user.id !== user.id) return;
      capture(AnalyticsEvent.AccountDeleted);
      toast.success("Your account has been deleted.");
      await qc.cancelQueries();
      qc.clear();
      clearPlannerSession(user.id);
      clearAchievementProgress(user.id);
      try {
        clearPreAuthOnboardingDraft(window.localStorage);
        clearPreAuthOnboardingDraft(window.sessionStorage);
      } catch {
        // Storage may be unavailable; server-side deletion has already succeeded.
      }
      await clearSensitiveRouteCache();
      resetAnalytics();
      await supabase.auth.signOut();
      navigate({ to: "/auth", replace: true });
    },
    onError: (e: Error) => toast.error(e.message ?? "Could not delete account"),
  });

  async function handleSignOut() {
    setSigningOut(true);
    try {
      capture(AnalyticsEvent.UserSignedOut, { source: "settings" });
      await qc.cancelQueries();
      qc.clear();
      clearPlannerSession(user.id);
      await clearSensitiveRouteCache();
      await supabase.auth.signOut();
      navigate({ to: "/auth", replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Card className="mt-6 border-destructive/40 bg-card p-5 shadow-paper sm:p-6">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
        <ShieldAlert className="h-4 w-4 text-destructive" /> Account
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Sign out on this device, or permanently delete your account.
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" onClick={handleSignOut} disabled={signingOut}>
          {signingOut ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="mr-2 h-4 w-4" />
          )}
          Sign out
        </Button>

        <AlertDialog onOpenChange={(o) => !o && setConfirmText("")}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive">
              <Trash2 className="mr-2 h-4 w-4" /> Delete account
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently deletes your profile, saved routes, and all associated data. This
                action cannot be undone. It does not cancel a subscription billed by Apple or
                Paddle; cancel that separately with the store or billing provider. Type{" "}
                <strong>DELETE</strong> to confirm. If your account is linked to Apple, you will
                verify that Apple account before deletion. This does not change your sign-in
                account.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              autoFocus
            />
            <AlertDialogFooter>
              <AlertDialogCancel disabled={del.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  e.preventDefault();
                  const proof = appleChallenge
                    ? reauthenticateAppleForDeletion(appleChallenge, isIOS())
                    : undefined;
                  del.mutate(proof);
                }}
                disabled={confirmText !== "DELETE" || del.isPending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {del.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="mr-2 h-4 w-4" />
                )}
                {appleChallenge ? "Verify with Apple and delete" : "Delete permanently"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </Card>
  );
}

function nativeRestoreError(outcome: RevenueCatTransactionResult): Error {
  const message =
    outcome.status === "busy"
      ? "Another subscription action is already in progress."
      : outcome.status === "pending"
        ? "The restored purchase is still pending approval."
        : outcome.status === "identity_error"
          ? "We couldn’t verify the subscription account. Please sign in again."
          : "App Store purchases could not be restored right now.";
  return new Error(message);
}

function SubscriptionSection() {
  const qc = useQueryClient();
  const sub = useSubscription();
  const portalFn = useServerFn(getCustomerPortalUrl);
  const restoreFn = useServerFn(restorePurchases);
  const [portalLoading, setPortalLoading] = useState(false);
  const isPremium = sub.data?.isPremium ?? false;
  const routeUser = Route.useRouteContext().user as { id?: string } | undefined;
  const userId = routeUser?.id ?? null;
  const rcStore = useRCStoreState(userId);
  const isNativePremium =
    sub.isNative && isPremium && sub.data?.accessSubscription?.provider === "apple";

  const restore = useMutation({
    mutationFn: async () => {
      if (sub.isNative) {
        if (!userId) throw new Error("RC_IDENTITY_FAILED");
        const outcome = await restoreRevenueCatPurchases(userId);
        if (outcome.status !== "store_completed") throw nativeRestoreError(outcome);
        const activation = await waitForServerPremium({
          readAuthoritativePremium: async () => {
            const refreshed = await sub.refetch();
            return refreshed.data?.isPremium === true;
          },
        });
        return activation === "active"
          ? { restored: true as const }
          : { restored: false as const, reason: "activation_pending" as const };
      }
      return restoreFn({ data: {} });
    },
    onSuccess: (result) => {
      if (result?.restored) {
        toast.success("Subscription restored — welcome back to Scenik!");
        qc.invalidateQueries({
          queryKey: ["subscription", getPaddleEnvironment()],
        });
      } else if (result?.reason === "no_customer") {
        toast.error("No Paddle customer found for this email.");
      } else if (result?.reason === "no_subscription") {
        toast.error("No active subscription found to restore.");
      } else if (result?.reason === "missing_product_info") {
        toast.error("Subscription data is incomplete. Please contact support.");
      } else if (result?.reason === "activation_pending") {
        toast.message("The App Store restore completed, but Scenik is not server-verified yet.");
      } else {
        toast.error("Could not restore purchases.");
      }
    },
    onError: (e: Error) => toast.error(e.message ?? "Could not restore purchases"),
  });

  async function openPortal() {
    // Native purchases must be managed via Apple/Google, not a web portal.
    if (isNativePremium) {
      const url = rcStore.data?.managementURL ?? "https://apps.apple.com/account/subscriptions";
      window.open(url, "_blank");
      return;
    }
    setPortalLoading(true);
    try {
      const url = await portalFn({
        data: { environment: getPaddleEnvironment() },
      });
      window.open(url, "_blank");
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Could not open portal");
    } finally {
      setPortalLoading(false);
    }
  }

  return (
    <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
        <Crown className="h-4 w-4 text-primary" /> Plan
      </h2>
      {isPremium ? (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            <strong className="text-ink">Your Scenik subscription</strong>
            {sub.data?.entitlement?.access === "premium_trial"
              ? " — trial active."
              : sub.data?.accessSubscription?.cancel_at_period_end
                ? ` — ending ${sub.data.accessSubscription.current_period_end ? new Date(sub.data.accessSubscription.current_period_end).toLocaleDateString() : "at the current period end"}. Access continues until then.`
                : " — active."}
          </p>
          <Button variant="outline" onClick={openPortal} disabled={portalLoading} className="mt-3">
            {portalLoading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <ExternalLink className="mr-2 h-4 w-4" />
            )}
            {isNativePremium ? "Manage in App Store" : "Manage subscription"}
          </Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            <strong className="text-ink">Not subscribed.</strong> Unlock live scenic journeys and
            the complete Scenik experience.
          </p>
          <div className="mt-3 grid auto-rows-fr gap-2">
            <Link to="/pricing" className="h-full w-full">
              <Button className="h-full min-h-11 w-full whitespace-normal rounded-xl px-4 py-2 text-center leading-snug shadow-stamp">
                <Crown className="mr-2 h-4 w-4" /> Unlock Scenik
              </Button>
            </Link>
            <Button
              variant="outline"
              onClick={() => restore.mutate()}
              disabled={restore.isPending}
              className="h-full min-h-11 w-full whitespace-normal rounded-xl px-4 py-2 text-center leading-snug"
            >
              {restore.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Restore Purchases
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

function BadgesSection() {
  const fn = useServerFn(getMyBadges);
  const { data } = useQuery({ queryKey: ["my-badges"], queryFn: () => fn() });
  const keys = (data ?? []).map((r) => r.badge_key);
  return (
    <Card className="mt-6 border-border bg-card p-5 shadow-paper sm:p-6">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-ink">
        <Award className="h-4 w-4 text-primary" /> Rewards
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Badges you've earned by exploring, saving, and sharing routes.
      </p>
      <div className="mt-4">
        <BadgeGrid badgeKeys={keys} />
      </div>
    </Card>
  );
}
