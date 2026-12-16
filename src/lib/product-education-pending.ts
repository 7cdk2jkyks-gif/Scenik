import { TOUR_VERSION, HINTS, type EducationAction } from "./product-education";
const memory = new Map<string, EducationAction[]>();
const key = (owner: string) => `scenik:education-pending:v${TOUR_VERSION}:${owner}`;
export function pendingEducation(owner: string): EducationAction[] {
  if (memory.has(owner)) return memory.get(owner)!;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key(owner)) ?? "[]");
    const actions = Array.isArray(raw)
      ? raw
          .slice(0, 5)
          .filter(
            (a): a is EducationAction =>
              a &&
              ((a.kind === "tour" &&
                a.version === TOUR_VERSION &&
                ["completed", "skipped"].includes(a.outcome)) ||
                (a.kind === "hint" && Object.hasOwn(HINTS, a.hint))),
          )
      : [];
    memory.set(owner, actions);
    return actions;
  } catch {
    return [];
  }
}
export function queueEducation(owner: string, action: EducationAction) {
  const next = [
    ...pendingEducation(owner).filter(
      (a) =>
        (a.kind === "hint" && (action.kind !== "hint" || a.hint !== action.hint)) ||
        (a.kind === "tour" && action.kind !== "tour"),
    ),
    action,
  ];
  persist(owner, next);
}
export function acknowledgeEducation(owner: string, action: EducationAction) {
  persist(
    owner,
    pendingEducation(owner).filter((a) => JSON.stringify(a) !== JSON.stringify(action)),
  );
}
function persist(owner: string, actions: EducationAction[]) {
  memory.set(owner, actions);
  try {
    if (actions.length) localStorage.setItem(key(owner), JSON.stringify(actions));
    else localStorage.removeItem(key(owner));
  } catch {
    /* Session memory still prevents repeat teaching. */
  }
}
