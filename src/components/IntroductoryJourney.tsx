import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { acknowledgeIntroductoryOffer } from "@/lib/introductory-journey.functions";
import { useIntroductoryJourney } from "@/hooks/useIntroductoryJourney";
import { supabase } from "@/integrations/supabase/client";

export function IntroductoryNotNow({
  onLater,
  onPostpone,
}: {
  onLater(): void;
  onPostpone?(): void;
}) {
  const acknowledge = useServerFn(acknowledgeIntroductoryOffer);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          onPostpone?.();
          try {
            const status = await acknowledge();
            if (status.available && status.showTransition) setOpen(true);
            else onLater();
          } catch {
            onLater();
          } finally {
            setPending(false);
          }
        }}
      >
        Not now
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) onLater();
        }}
      >
        <DialogContent className="rounded-3xl bg-background p-8 text-ink">
          <p className="text-xs font-semibold tracking-widest text-primary">
            YOUR FIRST ONE&apos;S ON US
          </p>
          <DialogTitle className="font-serif text-3xl">
            One Scenik journey.
            <br />
            Wherever you want.
          </DialogTitle>
          <DialogDescription>
            Plan a drive or let Scenik surprise you.
            <br />
            Your first complete journey is included.
          </DialogDescription>
          <Button
            className="mt-4"
            onClick={() => {
              setOpen(false);
              void navigate({ to: "/plan" });
            }}
          >
            Plan my first journey
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setOpen(false);
              onLater();
            }}
          >
            Maybe later
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
export function IntroductoryHomeStatus() {
  const [owner, setOwner] = useState<string>();
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setOwner(data.session?.user.id);
    });
    return () => {
      active = false;
    };
  }, []);
  const access = useIntroductoryJourney(owner);
  const navigate = useNavigate();
  if (access.data?.available)
    return <p className="mt-3 text-sm text-muted-foreground">1 journey included</p>;
  if (access.data?.journeyId)
    return (
      <Button
        variant="ghost"
        className="mt-3"
        onClick={() => void navigate({ to: "/plan", search: { included: true } })}
      >
        Open my included journey
      </Button>
    );
  return null;
}
