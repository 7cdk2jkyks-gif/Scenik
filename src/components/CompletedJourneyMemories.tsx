import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { listCompletedMemoryJourneys } from "@/lib/completed-memories.functions";
import { prepareJourneyImage, type JourneyImageData } from "@/lib/journey-memory-image";
import { JourneyMemoryEditor } from "./JourneyMemoryEditor";
import { Button } from "./ui/button";
export function CompletedJourneyMemories({ ownerId }: { ownerId: string }) {
  const list = useServerFn(listCompletedMemoryJourneys);
  const [journeys, setJourneys] = useState<
    Awaited<ReturnType<typeof listCompletedMemoryJourneys>>["journeys"]
  >([]);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<JourneyImageData | null>(null);
  useEffect(() => {
    let active = true;
    void list()
      .then((result) => {
        if (active && result.ownerId === ownerId) setJourneys(result.journeys);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [list, ownerId]);
  return (
    <section className="mt-6 space-y-3">
      <h2 className="font-serif text-lg text-ink">Completed journeys</h2>
      <p className="text-sm text-muted-foreground">
        Revisit a completed journey to create its postcard. Saved plans are not completed journeys.
      </p>
      {error && (
        <p role="alert">
          Completed journeys are unavailable. Your local postcards remain available above.
        </p>
      )}
      {journeys.map(
        (j) =>
          j.completed_at && (
            <div key={j.id} className="rounded-xl border border-border bg-card p-4 shadow-paper">
              <p className="mb-2 text-sm">
                Completed · {new Date(j.completed_at).toLocaleDateString()}
              </p>
              <Button
                onClick={() =>
                  setSelected(
                    prepareJourneyImage({
                      source: "completed",
                      scenicScore: j.completed_scenic_score ?? NaN,
                      navigationSeconds: j.measured_navigation_seconds ?? undefined,
                      mood: j.mood,
                      theme: j.theme,
                    }),
                  )
                }
              >
                Create your Journey Memory
              </Button>
            </div>
          ),
      )}
      {selected && (
        <JourneyMemoryEditor ownerId={ownerId} data={selected} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}
