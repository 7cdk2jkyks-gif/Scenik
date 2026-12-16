import { SurpriseInput } from "./surprise";
import { cachedPlannerState, type CachedPlannerState } from "./last-plan-presentation";

const KEY = "scenik:planner-checkout:v1";
const TTL = 60 * 60 * 1000;
const OWNER = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Intent = { ownerId: string; planner: CachedPlannerState; expires: number; resume: boolean };
let memory: Intent | null = null;

// Only a short-lived draft, never entitlement, credentials or generated routes.
// sessionStorage survives the web checkout redirect and is scoped to this tab.
function persist(value: Intent | null) {
  memory = value;
  try {
    if (value) sessionStorage.setItem(KEY, JSON.stringify(value));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* Native/private browsing still retains the in-memory draft. */
  }
}

export function readPlannerContinuation(ownerId: string): Intent | null {
  if (!OWNER.test(ownerId)) return null;
  try {
    const value: Intent | null = memory ?? JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (!value) return null;
    const p = value.planner;
    if (
      value.ownerId !== ownerId ||
      !Number.isFinite(value.expires) ||
      value.expires <= Date.now() ||
      value.expires > Date.now() + TTL ||
      typeof value.resume !== "boolean" ||
      !p ||
      typeof p.start !== "string" ||
      typeof p.end !== "string" ||
      ![p.stops, p.moods, p.themes].every(
        (a) => Array.isArray(a) && a.every((v) => typeof v === "string"),
      ) ||
      !Number.isFinite(p.requestedExtraMinutes)
    ) {
      persist(null);
      return null;
    }
    memory = { ...value, planner: cachedPlannerState(p) };
    return memory;
  } catch {
    return memory?.ownerId === ownerId && memory.expires > Date.now() ? memory : null;
  }
}

export function savePlannerContinuation(ownerId: string, planner: CachedPlannerState) {
  clearSurpriseContinuation();
  if (OWNER.test(ownerId))
    persist({
      ownerId,
      planner: cachedPlannerState(planner),
      expires: Date.now() + TTL,
      resume: false,
    });
}

export function armPlannerContinuation(ownerId: string): boolean {
  const intent = readPlannerContinuation(ownerId);
  if (!intent) return false;
  persist({ ...intent, resume: true });
  return true;
}

export function postponePlannerContinuation(ownerId: string) {
  const intent = readPlannerContinuation(ownerId);
  if (intent) persist({ ...intent, resume: false });
}

// Consume synchronously before starting work: rerenders/remounts cannot replay it.
// This is only UI intent; generation always rechecks authority on the server.
export function consumePlannerContinuation(ownerId: string): CachedPlannerState | null {
  const intent = readPlannerContinuation(ownerId);
  if (!intent?.resume) return null;
  persist(null);
  return intent.planner;
}

export function clearPlannerContinuation(ownerId?: string) {
  if (ownerId === undefined || readSurpriseContinuation(ownerId)) clearSurpriseContinuation();
  if (ownerId === undefined || readPlannerContinuation(ownerId)) persist(null);
}

// Separate discriminator and storage namespace prevent planner drafts being
// interpreted as destination-free requests while retaining existing planner data.
const SURPRISE_KEY = "scenik:surprise-checkout:v1";
type SurpriseIntent = {
  kind: "surprise";
  ownerId: string;
  draft: import("./surprise").SurpriseRequest;
  expires: number;
  resume: boolean;
};
let surpriseMemory: SurpriseIntent | null = null;
function persistSurprise(value: SurpriseIntent | null) {
  surpriseMemory = value;
  try {
    if (value) sessionStorage.setItem(SURPRISE_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(SURPRISE_KEY);
  } catch {
    /* memory fallback */
  }
}
export function clearSurpriseContinuation() {
  persistSurprise(null);
}
export function readSurpriseContinuation(ownerId: string): SurpriseIntent | null {
  try {
    const value =
      surpriseMemory ??
      (JSON.parse(sessionStorage.getItem(SURPRISE_KEY) ?? "null") as SurpriseIntent | null);
    if (!value) return null;
    if (
      !OWNER.test(ownerId) ||
      value.ownerId !== ownerId ||
      value.kind !== "surprise" ||
      value.expires <= Date.now() ||
      value.expires > Date.now() + TTL ||
      !SurpriseInput.safeParse(value.draft).success
    ) {
      persistSurprise(null);
      return null;
    }
    return value;
  } catch {
    return surpriseMemory?.ownerId === ownerId && surpriseMemory.expires > Date.now()
      ? surpriseMemory
      : null;
  }
}
export function saveSurpriseContinuation(
  ownerId: string,
  draft: import("./surprise").SurpriseRequest,
) {
  if (!OWNER.test(ownerId)) return;
  persist(null);
  persistSurprise({
    kind: "surprise",
    ownerId,
    draft: SurpriseInput.parse(draft),
    expires: Date.now() + TTL,
    resume: false,
  });
}
export function armSurpriseContinuation(ownerId: string) {
  const value = readSurpriseContinuation(ownerId);
  if (!value) return false;
  persistSurprise({ ...value, resume: true });
  return true;
}
export function postponeSurpriseContinuation(ownerId: string) {
  const value = readSurpriseContinuation(ownerId);
  if (value) persistSurprise({ ...value, resume: false });
}
export function consumeSurpriseContinuation(ownerId: string) {
  const value = readSurpriseContinuation(ownerId);
  if (!value?.resume) return null;
  persistSurprise(null);
  return value.draft;
}
