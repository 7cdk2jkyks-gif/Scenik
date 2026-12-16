import { clearPlannerContinuation } from "./planner-continuation";
import { cachedPlannerState, type CachedPlannerState } from "./last-plan-presentation";

const CANONICAL_OWNER =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PlannerRouteSummary = Readonly<{
  distance: string;
  duration: string;
  steps: readonly unknown[];
}>;

export type PlannerSessionSnapshot<T> = Readonly<{
  planner: CachedPlannerState;
  result: T | null;
  routeSummary: PlannerRouteSummary | null;
  revision: number;
}>;

let activeOwner: string | null = null;
let activeSnapshot: PlannerSessionSnapshot<unknown> | null = null;
let revision = 0;

function owner(value: unknown): string | null {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return CANONICAL_OWNER.test(normalized) ? normalized : null;
}

export function readPlannerSession<T>(ownerId: unknown): PlannerSessionSnapshot<T> | null {
  const nextOwner = owner(ownerId);
  if (!nextOwner) return null;
  if (activeOwner && activeOwner !== nextOwner) clearPlannerSession();
  return activeOwner === nextOwner ? (activeSnapshot as PlannerSessionSnapshot<T> | null) : null;
}

export function writePlannerSession<T>(input: {
  ownerId: unknown;
  planner: CachedPlannerState;
  result: T | null;
  routeSummary: PlannerRouteSummary | null;
}): number {
  const nextOwner = owner(input.ownerId);
  if (!nextOwner) return revision;
  if (activeOwner && activeOwner !== nextOwner) clearPlannerSession();
  revision += 1;
  activeOwner = nextOwner;
  activeSnapshot = {
    planner: cachedPlannerState(input.planner),
    result: input.result,
    routeSummary: input.routeSummary
      ? {
          distance: input.routeSummary.distance,
          duration: input.routeSummary.duration,
          steps: [...input.routeSummary.steps],
        }
      : null,
    revision,
  };
  return revision;
}

export function plannerSessionRevision(ownerId: unknown): number | null {
  return owner(ownerId) === activeOwner ? revision : null;
}

// Reset presentation only. The owned introductory journey and redemption remain
// persisted and may be reopened explicitly without authorizing another generation.
export function startNewPlannerDraft(ownerId: string): void {
  const snapshot = readPlannerSession(ownerId);
  clearPlannerContinuation(ownerId);
  if (snapshot) {
    writePlannerSession({ ownerId, planner: snapshot.planner, result: null, routeSummary: null });
  }
}

export function clearPlannerSession(ownerId?: unknown): void {
  if (ownerId !== undefined && owner(ownerId) !== activeOwner) return;
  clearPlannerContinuation(ownerId === undefined ? undefined : (owner(ownerId) ?? undefined));
  activeOwner = null;
  activeSnapshot = null;
  revision += 1;
}
