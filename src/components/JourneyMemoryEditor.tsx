import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { authorizeJourneyShare } from "@/lib/journey-share.functions";
import { getMemoriesPreference } from "@/lib/journey-memories.functions";
import { reencodePhoto, saveMemory } from "@/lib/journey-memories-store";
import {
  drawJourneyImage,
  journeyImageFile,
  type JourneyImageData,
} from "@/lib/journey-memory-image";
import { shareJourneyFile } from "@/lib/journey-share-native";
import { memoriesAccessFeedback } from "@/lib/memories-access-feedback";
import { MEMORIES_VERSION } from "@/lib/journey-memories";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
export function JourneyMemoryEditor({
  data,
  ownerId,
  onClose,
}: {
  data: JourneyImageData;
  ownerId: string;
  onClose: () => void;
}) {
  const authorize = useServerFn(authorizeJourneyShare),
    preference = useServerFn(getMemoriesPreference);
  const [allowed, setAllowed] = useState(false),
    [parked, setParked] = useState(false);
  const [photo, setPhoto] = useState<Blob | null>(null),
    [ready, setReady] = useState<File | null>(null),
    [error, setError] = useState("");
  const [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  const picker = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (parked) editorHeading.current?.focus();
  }, [parked]);
  const canvas = useRef<HTMLCanvasElement>(null),
    alive = useRef(true),
    revision = useRef(0);
  async function check() {
    if (data.source !== "completed") throw Error("MEMORIES_COMPLETION_REQUIRED");
    const [a, p] = await Promise.all([authorize(), preference()]);
    const session = await supabase.auth.getSession();
    if (
      !alive.current ||
      session.data.session?.user.id !== ownerId ||
      a.userId !== ownerId ||
      p.ownerId !== ownerId
    )
      throw Error("MEMORIES_ACCOUNT_CHANGED");
    if (!p.preference?.enabled || p.preference.version !== MEMORIES_VERSION)
      throw Error("MEMORIES_PREFERENCE_OFF");
  }
  useEffect(() => {
    alive.current = true;
    void check()
      .then(() => {
        if (alive.current) setAllowed(true);
      })
      .catch((failure) => {
        if (alive.current) setError(memoriesAccessFeedback(failure));
      });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== ownerId) {
        alive.current = false;
        setAllowed(false);
        setPhoto(null);
        setReady(null);
        onClose();
      }
    });
    return () => {
      alive.current = false;
      listener.subscription.unsubscribe();
    };
    // Account identity is the lifetime boundary; check() reads fresh authority on every action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId]);
  useEffect(() => {
    setReady(null);
    setSaved(false);
    const token = ++revision.current;
    let cancelled = false;
    if (!photo || !canvas.current || !allowed) return;
    const url = URL.createObjectURL(photo);
    const image = new Image();
    image.src = url;
    void image
      .decode()
      .then(async () => {
        await document.fonts.ready;
        if (cancelled || !alive.current || token !== revision.current || !canvas.current) return;
        drawJourneyImage(canvas.current, data, image);
        const file = await journeyImageFile(canvas.current);
        if (!cancelled && alive.current && token === revision.current) setReady(file);
      })
      .catch(() => {
        if (!cancelled && alive.current)
          setError("Photo preview unavailable. Choose another photo.");
      });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [photo, data, allowed]);
  async function select(file?: File) {
    if (!file || !parked || busy) return;
    setBusy(true);
    setReady(null);
    setError("");
    try {
      await check();
      const image = await reencodePhoto(file);
      await check();
      setPhoto(image);
    } catch {
      if (alive.current)
        setError(
          "Could not open this photo. Check access and choose a supported image up to 15 MB.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function act(kind: "save" | "share") {
    if (!ready || !photo || !parked || busy) return;
    setBusy(true);
    setError("");
    try {
      await check();
      if (kind === "save") {
        await saveMemory(ownerId, photo, ready, data);
        if (alive.current) setSaved(true);
      } else await shareJourneyFile(ready);
    } catch (e) {
      if (alive.current && !(e instanceof Error && e.name === "AbortError"))
        setError(
          "Action unavailable. Your postcard has not been shared. Save a local copy or try again when connected.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-[#FBF3E7]">
        <DialogTitle
          ref={editorHeading}
          tabIndex={-1}
          className="pr-12 font-serif text-2xl text-[#41362D]"
        >
          {parked ? "Your Scenik postcard" : "A moment for your safety"}
        </DialogTitle>
        <DialogDescription>
          {parked
            ? "A personal keepsake, made on this device. No automatic uploads."
            : "Before opening the editor, confirm that it is safe to use your phone."}
        </DialogDescription>
        {error && <p role="alert">{error}</p>}
        {allowed && !parked && (
          <div className="space-y-5 rounded-2xl border border-[#C65B2B]/20 bg-[#FFF9F0] p-5">
            <p className="font-serif text-xl">Your choice. Your safety.</p>
            <p>
              Only use Journey Memories when safely and legally parked. Never use it while driving
              or stopped in traffic. Scenik cannot verify safe parking.
            </p>
            <p>
              Places are not instructions to stop, park, leave your vehicle or take photographs.
            </p>
            <Button
              className="h-auto w-full whitespace-normal bg-[#B64D25] py-3 text-white hover:bg-[#963E1E]"
              onClick={() => setParked(true)}
            >
              I am safely and legally parked
            </Button>
            <Button className="w-full" variant="outline" onClick={onClose}>
              Not now
            </Button>
          </div>
        )}
        {allowed && parked && (
          <>
            <p className="text-xs">
              Use only your own or authorised photos. Check for faces, children, addresses and
              private details. Selecting a photo does not save it.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                className="border-[#C65B2B] text-[#A64420]"
                disabled={busy}
                onClick={() => picker.current?.click()}
              >
                Choose Photo
              </Button>
              <Button
                variant="outline"
                className="border-[#C65B2B] text-[#A64420]"
                disabled={busy}
                onClick={() => camera.current?.click()}
              >
                Take Photo
              </Button>
            </div>
            <input
              ref={picker}
              hidden
              aria-label="Choose photo"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              disabled={busy}
              onChange={(e) => {
                void select(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <input
              ref={camera}
              hidden
              aria-label="Take photo"
              type="file"
              accept="image/*"
              capture="environment"
              disabled={busy}
              onChange={(e) => {
                void select(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {!photo && (
              <div className="flex aspect-[9/16] w-full max-w-[360px] mx-auto items-center justify-center rounded-2xl border border-[#C65B2B]/20 bg-[#FFF9F0] p-8 text-center font-serif text-xl text-[#756354]">
                Choose a photograph to make it a memory.
              </div>
            )}
            <p className="text-xs">
              Unavailable details are omitted. No addresses, stops, route geometry or Google
              imagery. Navigation time is not a verified driving duration.
            </p>
            <canvas
              ref={canvas}
              hidden={!photo}
              className="mx-auto w-full max-w-[360px] rounded-xl shadow-lg"
              aria-label="1080 by 1920 postcard preview"
            />
            <Button
              className="h-12 bg-[#B64D25] text-white hover:bg-[#963E1E]"
              disabled={!ready || !parked || busy || saved}
              onClick={() => void act("save")}
            >
              {saved ? "Saved on this device" : "Save Postcard"}
            </Button>
            <Button
              variant="outline"
              className="h-12 border-[#C65B2B] text-[#A64420]"
              disabled={!ready || !parked || busy}
              onClick={() => void act("share")}
            >
              Share Postcard
            </Button>
            <p className="text-xs">
              Save keeps an app-local copy, managed in Settings. Share opens another app; its terms
              apply. If sharing is unavailable, export your saved copy from Settings.
            </p>
          </>
        )}
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </DialogContent>
    </Dialog>
  );
}
