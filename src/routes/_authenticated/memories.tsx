import { CompletedJourneyMemories } from "@/components/CompletedJourneyMemories";
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { JourneyMemoriesSettings } from "@/components/JourneyMemoriesSettings";

export const Route = createFileRoute("/_authenticated/memories")({
  component: MemoriesPage,
});
function MemoriesPage() {
  const { user } = getRouteApi("/_authenticated").useRouteContext();
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
      <Link to="/settings" className="text-sm text-muted-foreground underline">
        Back to Settings
      </Link>
      <h1 className="mt-3 font-serif text-2xl font-semibold text-ink sm:text-3xl">
        My Journey Memories
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Your private postcards, stored on this device. No cloud syncing.
      </p>
      <JourneyMemoriesSettings page />
      <CompletedJourneyMemories key={user.id} ownerId={user.id} />
    </div>
  );
}
