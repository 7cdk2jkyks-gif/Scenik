import { useState } from "react";
import { Button } from "./ui/button";
export function JourneyMemoryCompletionPrompt({ onCreate }: { onCreate: () => void }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
      <p className="font-serif font-semibold text-ink">Create your Journey Memory</p>
      <p className="text-sm text-muted-foreground">
        An optional postcard from your completed journey. Only continue when safely parked.
      </p>
      <Button className="w-full" onClick={onCreate}>
        Create your Journey Memory
      </Button>
      <Button variant="ghost" className="w-full" onClick={() => setDismissed(true)}>
        Not now
      </Button>
    </div>
  );
}
