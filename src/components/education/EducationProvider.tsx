import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getMyProductEducation, recordMyProductEducation } from "@/lib/product-education.functions";
import {
  mergeEducation,
  type EducationAction,
  type EducationSnapshot,
  type HintId,
} from "@/lib/product-education";
import {
  pendingEducation,
  queueEducation,
  acknowledgeEducation,
} from "@/lib/product-education-pending";
import { capture } from "@/lib/analytics/client";

type EducationContextValue = {
  ownerId: string | null;
  snapshot: EducationSnapshot | null;
  activeHint: string | null;
  requestHint(hint: HintId): void;
  dismissHint(): void;
  record(action: EducationAction): void;
};
const EducationContext = createContext<EducationContextValue>({
  ownerId: null,
  snapshot: null,
  activeHint: null,
  requestHint: () => {},
  dismissHint: () => {},
  record: () => {},
});
// Context hook shares this provider module intentionally.
// eslint-disable-next-line react-refresh/only-export-components
export const useEducation = () => useContext(EducationContext);
export function EducationProvider({ children }: { children: ReactNode }) {
  const [ownerId, setOwner] = useState<string | null>(null);
  const [activeHint, setActiveHint] = useState<string | null>(null);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const load = useServerFn(getMyProductEducation),
    save = useServerFn(recordMyProductEducation);
  const client = useQueryClient();
  useEffect(() => {
    let live = true,
      changed = false;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      changed = true;
      if (live) setOwner(session?.user && !session.user.is_anonymous ? session.user.id : null);
    });
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (live && !changed)
          setOwner(
            data.session?.user && !data.session.user.is_anonymous ? data.session.user.id : null,
          );
      })
      .catch(() => {});
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);
  const query = useQuery({
    queryKey: ["product-education", ownerId, path],
    enabled: Boolean(ownerId && ["/", "/plan", "/surprise"].includes(path)),
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const result = await load({ data: { ownerId: ownerId! } });
      for (const action of pendingEducation(result.ownerId)) {
        try {
          result.state = await save({ data: { ownerId: result.ownerId, action } });
          acknowledgeEducation(result.ownerId, action);
        } catch {
          result.state = mergeEducation(result.state, action);
        }
      }
      return result;
    },
  });
  const snapshot = query.data?.ownerId === ownerId && !query.isError ? query.data : null;
  const record = useCallback(
    async (action: EducationAction) => {
      if (!ownerId) return;
      queueEducation(ownerId, action);
      await client.cancelQueries({ queryKey: ["product-education", ownerId] });
      client.setQueriesData<EducationSnapshot>(
        { queryKey: ["product-education", ownerId] },
        (old) => (old ? { ...old, state: mergeEducation(old.state, action) } : old),
      );
      capture(
        action.kind === "hint"
          ? "education_hint_completed"
          : action.outcome === "completed"
            ? "tour_completed"
            : "tour_skipped",
        action.kind === "hint" ? { hint: action.hint } : { version: 1 },
      );
      // Local suppression survives a failed write; the next authoritative load retries the owner-only outbox.
      void save({ data: { ownerId, action } })
        .then(() => acknowledgeEducation(ownerId, action))
        .catch(() => {});
    },
    [ownerId, client, save],
  );
  const requestHint = useCallback(
    (hint: HintId) =>
      setActiveHint((current) =>
        current?.startsWith(`${ownerId}:${path}:`) ? current : `${ownerId}:${path}:${hint}`,
      ),
    [ownerId, path],
  );
  const dismissHint = useCallback(() => setActiveHint(null), []);
  return (
    <EducationContext.Provider
      value={{
        ownerId,
        snapshot,
        record,
        activeHint: activeHint?.startsWith(`${ownerId}:${path}:`)
          ? activeHint.split(":").at(-1)!
          : null,
        requestHint,
        dismissHint,
      }}
    >
      {children}
    </EducationContext.Provider>
  );
}
