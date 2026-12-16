import { useEffect, useState, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getMemoriesPreference, setMemoriesPreference } from "@/lib/journey-memories.functions";
import { MEMORIES_SLIDES, MEMORIES_VERSION } from "@/lib/journey-memories";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { MemoriesAgreement } from "./MemoriesAgreement";
export function JourneyMemoriesIntro({ ownerId, onDone }: { ownerId: string; onDone: () => void }) {
  const get = useServerFn(getMemoriesPreference),
    set = useServerFn(setMemoriesPreference);
  const [step, setStep] = useState<number | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    void get()
      .then((r) => {
        if (!active) return;
        if (r.ownerId !== ownerId || r.preference?.version === MEMORIES_VERSION) onDone();
        else setStep(0);
      })
      .catch(() => {
        if (active) onDone();
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [get, ownerId, onDone]);
  async function choose(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await set({ data: { enabled, version: MEMORIES_VERSION } });
      if (!mounted.current) return;
      if (r.ownerId !== ownerId) throw Error();
      onDone();
    } catch {
      if (!mounted.current) return;
      if (!enabled) onDone();
      else
        setError(
          "Could not enable Memories. An active paid subscription and a connection are required. You can continue without it.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  if (step === null)
    return (
      <Button variant="ghost" onClick={onDone}>
        Continue without Memories
      </Button>
    );
  const [title, body] = MEMORIES_SLIDES[step];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void choose(false);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-[#FBF3E7]">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
        <p className="text-xs">{step + 1} of 5</p>
        {step < 4 ? (
          <img
            src="/assets/memories-sample.png"
            alt="Illustrative coastal landscape"
            className="mx-auto h-24 w-40 rounded-lg object-cover"
          />
        ) : (
          <div className="mx-auto w-full max-w-[280px] rounded border bg-[#FBF3E7] p-4 text-center shadow-lg">
            <p className="font-serif text-xl">Scenik</p>
            <img
              src="/assets/memories-sample.png"
              alt="Illustrative sample postcard, not your journey"
              className="mt-3 aspect-[3/4] w-full object-cover"
            />
            <p className="mt-4 font-serif text-2xl">A little more journey.</p>
            <p className="mt-2 text-xs">Illustrative sample · no journey metrics</p>
          </div>
        )}
        {step === 4 && <MemoriesAgreement />}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {step > 0 && (
            <Button variant="outline" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          {step < 4 ? (
            <Button onClick={() => setStep(step + 1)}>Next</Button>
          ) : (
            <Button disabled={busy} onClick={() => void choose(true)}>
              Enable Journey Memories
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              if (busy) onDone();
              else void choose(false);
            }}
          >
            {busy ? "Continue to journey" : "Not now"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
