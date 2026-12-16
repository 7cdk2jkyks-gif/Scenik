import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isNativePlatform } from "@/lib/native";
import {
  drawJourneyImage,
  journeyImageFile,
  supportsImageShare,
  type JourneyImageData,
  type JourneyImageFormat,
} from "@/lib/journey-image";

export function JourneyImageChoices({
  value,
  onChange,
}: {
  value: JourneyImageFormat;
  onChange: (value: JourneyImageFormat) => void;
}) {
  return (
    <div role="group" aria-label="Journey image format" className="grid grid-cols-2 gap-2">
      {(
        [
          ["route", "Route line"],
          ["postcard", "Journey postcard"],
        ] as const
      ).map(([format, label]) => (
        <Button
          key={format}
          variant={value === format ? "default" : "outline"}
          aria-pressed={value === format}
          onClick={() => onChange(format)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

export function JourneyImageShare({
  data,
  onClose,
}: {
  data: JourneyImageData;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<JourneyImageFormat>("route");
  const [image, setImage] = useState<{
    file: File;
    url: string;
    format: JourneyImageFormat;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ready = image?.format === format ? image : null;
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    setImage(null);
    setError(null);
    const target = canvas.current;
    if (!target) return;
    try {
      drawJourneyImage(target, data, format);
      void journeyImageFile(target, format)
        .then((file) => {
          if (!active) return;
          url = URL.createObjectURL(file);
          setImage({ file, url, format });
        })
        .catch(() => {
          if (active) setError("Couldn't create the image. Close this preview and try again.");
        });
    } catch {
      setError("Image previews aren't supported on this device.");
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [data, format]);

  async function share() {
    if (!ready || sharing) return;
    setError(null);
    setSharing(true);
    try {
      // PNG already exists: call from the click before any asynchronous preparation.
      await navigator.share({ files: [ready.file], title: "My Scenik journey" });
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        setError("Sharing wasn't available. Use Save image below.");
    } finally {
      setSharing(false);
    }
  }
  const canShare = !!ready && supportsImageShare(ready.file);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogTitle>Share your journey</DialogTitle>
        <DialogDescription>
          Choose a private image. Addresses and precise endpoints are hidden. Nothing is published
          to Community.
        </DialogDescription>
        <JourneyImageChoices
          value={format}
          onChange={(value) => {
            if (!sharing) setFormat(value);
          }}
        />
        <canvas
          ref={canvas}
          className="mx-auto w-full max-w-[220px] rounded-xl"
          role="img"
          aria-label={`${format === "route" ? "Privacy-trimmed loaded route line" : "Scenik journey postcard"} preview, 1080 by 1920 pixels`}
        />
        <p className="text-xs text-muted-foreground">
          Route shape may still be recognisable. Preview before sharing. No discovery visits are
          claimed.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!ready && !error && (
          <p role="status" className="text-sm">
            Preparing PNG…
          </p>
        )}
        <Button onClick={share} disabled={!canShare || sharing}>
          {sharing ? "Sharing…" : "Share image"}
        </Button>
        {ready && (
          <a
            href={ready.url}
            download={ready.file.name}
            className="rounded-lg border px-4 py-3 text-center text-sm font-medium"
          >
            Save image
          </a>
        )}
        {!canShare && ready && (
          <p className="text-xs text-muted-foreground">
            {isNativePlatform()
              ? "This app may not support sharing or saving image files. If Save image does not work, image export requires a supported browser."
              : "File sharing isn't available here. Save the PNG; if your browser opens it, touch and hold the image to save it."}
          </p>
        )}
        <Button variant="ghost" onClick={onClose}>
          Back to journey
        </Button>
      </DialogContent>
    </Dialog>
  );
}
