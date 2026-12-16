import { Capacitor, registerPlugin } from "@capacitor/core";
import { createActiveJourneyMemory, type MemoryBridge } from "./active-journey-checkpoint";
import { isIOS } from "./native";
import { withNavigationDeadline } from "./navigation-deadline";
import { initializeActiveJourney } from "./active-journey-initialization";
import { traceCheckpoint, checkpointFailureReason } from "./active-journey-trace";

let memory: ReturnType<typeof createActiveJourneyMemory> | null | undefined;
export function activeJourneyMemory() {
  if (typeof window === "undefined") return null;
  if (memory !== undefined) return memory;
  if (!isIOS() || !Capacitor.isPluginAvailable("SecureJourneyStorage")) {
    traceCheckpoint("adapter_missing");
    return (memory = null);
  }
  const plugin = registerPlugin<{ activeJourney: MemoryBridge }>("SecureJourneyStorage");
  let unavailable = false;
  memory = createActiveJourneyMemory(async (request) => {
    if (unavailable) throw new Error("CHECKPOINT_UNAVAILABLE");
    const action = request.action === "bind" || request.action === "write" ? request.action : null;
    const started = Date.now();
    if (action) traceCheckpoint(`${action}_request`);
    try {
      if (request.action === "boot")
        return await initializeActiveJourney((boot) => plugin.activeJourney(boot));
      const reply = await withNavigationDeadline(() => plugin.activeJourney(request), 1500);
      if (action) traceCheckpoint(`${action}_reply`, Date.now() - started);
      return reply;
    } catch (error) {
      if (action)
        traceCheckpoint(
          `${action}_failed`,
          Date.now() - started,
          undefined,
          checkpointFailureReason(error),
        );
      traceCheckpoint(
        "adapter_disabled",
        Date.now() - started,
        undefined,
        checkpointFailureReason(error),
      );
      unavailable = true;
      // Fence a late native write after an ambiguous acknowledgement. An old
      // document cannot clear a newer document's lease. No retry queue builds up.
      if (request.document !== undefined) {
        void plugin
          .activeJourney({ action: "bind", document: request.document, owner: null })
          .catch(() => undefined);
      }
      throw new Error("CHECKPOINT_UNAVAILABLE");
    }
  });
  return memory;
}

export function bootActiveJourneyDocument() {
  void activeJourneyMemory()
    ?.start()
    .catch(() => undefined);
}
export function bindActiveJourneyOwner(owner: string | null) {
  return activeJourneyMemory()
    ?.bind(owner)
    .catch(() => undefined);
}
export function clearActiveJourney() {
  return activeJourneyMemory()
    ?.clear()
    .catch(() => undefined);
}
// Explicit diagnostic export for Web Inspector; never exports the checkpoint.
export async function activeJourneyDiagnostics() {
  return (await activeJourneyMemory()?.diagnostics())?.events ?? [];
}
