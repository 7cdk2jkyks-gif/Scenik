import { OnboardingExitContext } from "@/components/onboarding/OnboardingExitContext";
import { useState } from "react";
import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { OnboardingFlow } from "@/components/onboarding/OnboardingExperience";
import { getMyRetakePreferences, saveRetakenJourneyPreferences } from "@/lib/onboarding.functions";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/retake-preferences")({
  head: () => ({
    meta: [
      { title: "Retake preferences — Scenik" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: RetakePreferences,
});
const authenticated = getRouteApi("/_authenticated");

function RetakePreferences() {
  const { user } = authenticated.useRouteContext();
  return <OwnedRetake key={user.id} ownerId={user.id} />;
}

function OwnedRetake({ ownerId }: { ownerId: string }) {
  const [saving, setSaving] = useState(false);
  const read = useServerFn(getMyRetakePreferences);
  const save = useServerFn(saveRetakenJourneyPreferences);
  const navigate = useNavigate();
  const router = useRouter();
  const queries = useQueryClient();
  const loaded = useQuery({
    queryKey: ["retake-preferences", ownerId],
    queryFn: () => read(),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (loaded.isPending || (!loaded.isFetchedAfterMount && !loaded.isError))
    return (
      <main className="app-screen">
        <p role="status">Loading your preferences…</p>
        <Link to="/settings">Cancel</Link>
      </main>
    );
  if (loaded.isError || loaded.data.ownerId !== ownerId)
    return (
      <main className="app-screen">
        <h1>Your preferences couldn’t be loaded.</h1>
        <Button onClick={() => void loaded.refetch()}>Try again</Button>
        <Link to="/settings">Cancel</Link>
      </main>
    );
  return (
    <OnboardingExitContext.Provider
      value={{ cancel: () => void navigate({ to: "/settings" }), saving }}
    >
      <OnboardingFlow
        mode="product"
        returning
        replay
        retake={{
          initial: loaded.data.preferences,
          save: async (preferences) => {
            setSaving(true);
            try {
              const result = await save({ data: { ownerId, preferences } });
              if (!result.saved || result.ownerId !== ownerId)
                throw new Error("PREFERENCE_OWNER_CHANGED");
              queries.setQueryData(["retake-preferences", ownerId], { ownerId, preferences });
              // Refresh loader defaults; do not clear planner session, edits or cached journeys.
              await router.invalidate().catch(() => undefined);
            } finally {
              setSaving(false);
            }
          },
          done: () => void navigate({ to: "/settings" }),
        }}
      />
    </OnboardingExitContext.Provider>
  );
}
