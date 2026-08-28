import { nativeStorageDebug } from "./native-journey-storage";
import type { SensitiveCacheOwnerResult } from "./offline-cache";

export type AuthenticatedEntryResult =
  | { kind: "session_failed" }
  | { kind: "session_missing" }
  | { kind: "authenticated"; ownerActivation: SensitiveCacheOwnerResult };

export async function prepareAuthenticatedRouteEntry(input: {
  sessionOutcome: "authenticated" | "missing" | "failed";
  userId: string | null;
  activateOwner: (userId: string) => Promise<SensitiveCacheOwnerResult>;
}): Promise<AuthenticatedEntryResult> {
  if (input.sessionOutcome === "failed") return { kind: "session_failed" };
  if (input.sessionOutcome !== "authenticated" || !input.userId) {
    nativeStorageDebug("session_missing");
    return { kind: "session_missing" };
  }

  nativeStorageDebug("session_present");
  let ownerActivation: SensitiveCacheOwnerResult;
  try {
    ownerActivation = await input.activateOwner(input.userId);
  } catch {
    ownerActivation = "failed";
    nativeStorageDebug("owner_activation_failed");
  }
  nativeStorageDebug("authenticated_guard_completed");
  return { kind: "authenticated", ownerActivation };
}
