import { useEffect, useState, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { Card } from "./ui/card";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getMemoriesPreference, setMemoriesPreference } from "@/lib/journey-memories.functions";
import { authorizeJourneyShare } from "@/lib/journey-share.functions";
import { deleteMemories, listMemories, type LocalMemory } from "@/lib/journey-memories-store";
import { memoriesAccessFeedback } from "@/lib/memories-access-feedback";
import { MEMORIES_VERSION } from "@/lib/journey-memories";
import { MemoriesAgreement } from "./MemoriesAgreement";
import { Button } from "./ui/button";
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
function MemoryThumbnail({ blob, full = false }: { blob: Blob; full?: boolean }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? (
    <img
      src={url}
      alt="Saved postcard"
      className={
        full
          ? "mx-auto max-h-[65dvh] w-auto rounded-2xl object-contain"
          : "mx-auto aspect-[9/16] w-full max-w-[240px] rounded-2xl object-contain"
      }
    />
  ) : null;
}
export function JourneyMemoriesSettings({ page = false }: { page?: boolean }) {
  const get = useServerFn(getMemoriesPreference),
    set = useServerFn(setMemoriesPreference),
    authorize = useServerFn(authorizeJourneyShare);
  const [owner, setOwner] = useState<string | null>(null),
    [enabled, setEnabled] = useState(false),
    [loaded, setLoaded] = useState(false),
    [refresh, setRefresh] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [rows, setRows] = useState<LocalMemory[]>([]),
    [memoriesLoaded, setMemoriesLoaded] = useState(false),
    [agreement, setAgreement] = useState(false),
    [viewing, setViewing] = useState<LocalMemory | null>(null),
    [exporting, setExporting] = useState<LocalMemory | null>(null);
  const exportRequest = useRef<LocalMemory | null>(null);
  const memoryAction = useRef<HTMLButtonElement | null>(null);
  function closeExport() {
    exportRequest.current = null;
    setExporting(null);
  }
  const currentOwner = useRef<string | null>(null);
  const preferenceControl = useRef<HTMLButtonElement>(null);
  const agreementContent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    let observedAuth = false;
    const { data: subscription } = supabase.auth.onAuthStateChange((_e, session) => {
      observedAuth = true;
      if (active && currentOwner.current !== (session?.user.id ?? null)) {
        currentOwner.current = session?.user.id ?? null;
        setOwner(session?.user.id ?? null);
        setRows([]);
        setMemoriesLoaded(false);
        setLoaded(false);
        setEnabled(false);
        setError("");
        setAgreement(false);
        setViewing(null);
        closeExport();
      }
    });
    void supabase.auth.getSession().then((r) => {
      if (active && !observedAuth) {
        currentOwner.current = r.data.session?.user.id ?? null;
        setOwner(currentOwner.current);
      }
    });
    return () => {
      active = false;
      exportRequest.current = null;
      subscription.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoaded(false);
    if (!owner) return;
    void get()
      .then((r) => {
        if (active && currentOwner.current === owner) {
          if (r.ownerId !== owner) throw Error("MEMORIES_ACCOUNT_CHANGED");
          setEnabled(r.preference?.version === MEMORIES_VERSION && r.preference.enabled);
          setLoaded(true);
        }
      })
      .catch((failure) => {
        if (active && currentOwner.current === owner) setError(memoriesAccessFeedback(failure));
      });
    if (page)
      void listMemories(owner)
        .then((r) => {
          if (active) {
            setRows(r);
            setMemoriesLoaded(true);
          }
        })
        .catch(() => {
          if (active) setError("Local memories unavailable. Reconnect and try again.");
        });
    return () => {
      active = false;
    };
  }, [owner, get, page, refresh]);
  async function current(expected: string) {
    const r = await supabase.auth.getSession();
    if (r.data.session?.user.id !== expected) throw Error("MEMORIES_ACCOUNT_CHANGED");
  }
  async function toggle(value: boolean) {
    if (!owner || busy || (value && !agreement)) return;
    const expected = owner;
    setBusy(true);
    setError("");
    try {
      const r = await set({ data: { enabled: value, version: MEMORIES_VERSION } });
      await current(expected);
      if (currentOwner.current !== expected || r.ownerId !== expected)
        throw Error("MEMORIES_ACCOUNT_CHANGED");
      if (r.enabled !== value) throw Error("MEMORIES_SAVE_FAILED");
      setEnabled(r.enabled);
      setLoaded(true);
      setAgreement(false);
    } catch (failure) {
      if (currentOwner.current === expected) {
        setLoaded(false);
        setError("Preference change not confirmed. " + memoriesAccessFeedback(failure));
      }
    } finally {
      setBusy(false);
    }
  }
  async function remove(id?: string) {
    if (!owner || busy) return;
    if (
      !window.confirm(
        id
          ? "Delete this app-local memory? Original and exported photos are unchanged."
          : "Delete all app-local memories for this account on this device?",
      )
    )
      return;
    setBusy(true);
    try {
      await deleteMemories(owner, id);
      const remaining = await listMemories(owner);
      await current(owner);
      setRows(remaining);
    } catch {
      setError("Deletion could not be confirmed. Try again before signing out.");
    } finally {
      setBusy(false);
    }
  }
  async function download(row: LocalMemory) {
    if (!owner || row.owner !== owner || exportRequest.current !== row || busy) return;
    setBusy(true);
    try {
      const r = await authorize();
      await current(row.owner);
      if (r.userId !== row.owner) throw Error();
      if (exportRequest.current !== row) return;
      const url = URL.createObjectURL(row.postcard);
      const a = document.createElement("a");
      a.href = url;
      a.download = "scenik-postcard.png";
      a.click();
      closeExport();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError("Export requires a connection and an active paid subscription.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mt-6 space-y-4 border-border bg-card p-5 shadow-paper sm:p-6">
      {!page && (
        <div>
          <h2 className="font-serif text-base font-semibold text-ink">Journey Memories</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Personal postcards from your scenic journeys, saved on this device.
          </p>
        </div>
      )}
      {!page && (
        <Button asChild className="w-full sm:w-auto">
          <Link to="/memories">My Journey Memories</Link>
        </Button>
      )}
      <section aria-label="Journey Memories preference" className="text-sm">
        <p role="status" aria-live="polite" className="font-medium">
          {loaded
            ? `Journey Memories: ${enabled ? "On" : "Off"}`
            : "Journey Memories: not confirmed"}
        </p>
        {!loaded && (
          <Button
            variant="outline"
            disabled={!owner || busy}
            onClick={() => {
              setError("");
              setRefresh((n) => n + 1);
            }}
          >
            Check status
          </Button>
        )}
        <div className="mt-3 space-y-3">
          {error && <p role="alert">{error}</p>}
          {loaded && enabled ? (
            <div className="flex items-center gap-3">
              <Button
                disabled={!loaded || busy}
                variant="outline"
                ref={preferenceControl}
                onClick={() => void toggle(false)}
              >
                Disable Journey Memories
              </Button>
            </div>
          ) : null}
          <Dialog open={agreement} onOpenChange={setAgreement}>
            {(!loaded || !enabled) && (
              <DialogTrigger asChild>
                <Button ref={preferenceControl} disabled={!loaded || busy}>
                  Enable Journey Memories
                </Button>
              </DialogTrigger>
            )}
            <DialogContent
              className="flex flex-col overflow-hidden rounded-3xl"
              style={{
                top: "calc(env(safe-area-inset-top, 0px) + 1rem)",
                translate: "-50% 0",
                maxHeight:
                  "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 2rem)",
                width:
                  "calc(100% - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px) - 2rem)",
              }}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                agreementContent.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                preferenceControl.current?.focus();
              }}
            >
              <div className="shrink-0 pr-10">
                <DialogTitle>Before you begin</DialogTitle>
              </div>
              <div
                ref={agreementContent}
                role="region"
                aria-label="Journey Memories safety and privacy information"
                tabIndex={0}
                className="min-h-0 overflow-y-auto overscroll-contain rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <DialogDescription className="mt-2">
                  Read the safety and privacy information before choosing whether to enable Journey
                  Memories.
                </DialogDescription>
                <MemoriesAgreement sectioned />
                {error && (
                  <p role="alert" className="mt-3">
                    {error}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setAgreement(false)}>
                    Not now
                  </Button>
                  <Button
                    className="h-auto min-h-11 whitespace-normal"
                    disabled={busy}
                    onClick={() => void toggle(true)}
                  >
                    Agree &amp; Enable
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </section>
      {page && (
        <>
          {error && <p role="alert">{error}</p>}
          <p className="text-sm text-muted-foreground">
            Disabling does not delete copies. Up to 30 memories are stored in this app/browser on
            this device. They do not sync. Originals and external exports are managed in Photos,
            Files or the recipient app.
          </p>
          <a href="/privacy#journey-memories" className="inline-block text-sm underline">
            Journey Memories Privacy Information
          </a>
          <p className="text-sm text-muted-foreground">Create postcards from completed journeys.</p>
          <h3 className="font-serif text-lg">Saved memories</h3>
          {!memoriesLoaded && !error && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading memories…
            </p>
          )}
          {memoriesLoaded && !rows.length && (
            <div className="rounded-2xl border border-dashed border-border p-6 text-center">
              <h4 className="font-serif text-lg text-ink">No memories saved yet</h4>
              <p className="mt-2 text-sm text-muted-foreground">
                Save a postcard from a completed journey. It will appear here on this device only.
              </p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {rows.map((row) => (
              <article
                key={row.id}
                className="space-y-3 rounded-3xl border border-primary/15 bg-card p-4 shadow-sm"
              >
                <MemoryThumbnail blob={row.postcard} />
                <h4 className="font-serif text-lg">
                  Postcard · {new Date(row.createdAt).toLocaleDateString()}
                </h4>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={(event) => {
                      memoryAction.current = event.currentTarget;
                      setViewing(row);
                    }}
                  >
                    View
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={(event) => {
                      memoryAction.current = event.currentTarget;
                      exportRequest.current = row;
                      setExporting(row);
                    }}
                  >
                    Export
                  </Button>
                  <Button disabled={busy} variant="ghost" onClick={() => void remove(row.id)}>
                    Delete
                  </Button>
                </div>
              </article>
            ))}
          </div>
          <Dialog
            open={!!viewing}
            onOpenChange={(open) => {
              if (!open) setViewing(null);
            }}
          >
            <DialogContent
              className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl bg-background"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                memoryAction.current?.focus();
              }}
            >
              <DialogTitle className="pr-10">Saved postcard</DialogTitle>
              <DialogDescription>
                Your app-local copy. Viewing does not save or share it.
              </DialogDescription>
              {viewing && <MemoryThumbnail blob={viewing.postcard} full />}
              <Button variant="outline" onClick={() => setViewing(null)}>
                Done
              </Button>
            </DialogContent>
          </Dialog>
          <Dialog
            open={!!exporting}
            onOpenChange={(open) => {
              if (!open) closeExport();
            }}
          >
            <DialogContent
              className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl bg-background"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                memoryAction.current?.focus();
              }}
            >
              <DialogTitle className="pr-10">A moment for your safety</DialogTitle>
              <DialogDescription>
                Only export when safely and legally parked. Never use Journey Memories while driving
                or stopped in traffic. Scenik cannot verify safe parking.
              </DialogDescription>
              {error && <p role="alert">{error}</p>}
              <Button
                disabled={busy}
                onClick={() => {
                  if (exporting) void download(exporting);
                }}
              >
                I am safely and legally parked — Export
              </Button>
              <Button variant="outline" onClick={closeExport}>
                Not now
              </Button>
            </DialogContent>
          </Dialog>
          <Button disabled={busy || !rows.length} variant="outline" onClick={() => void remove()}>
            Delete all memories on this device
          </Button>
        </>
      )}
    </Card>
  );
}
