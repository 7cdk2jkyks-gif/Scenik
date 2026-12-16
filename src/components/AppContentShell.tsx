import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { AppPageHeader } from "./AppPageHeader";

import { hasAppBackEntry } from "@/lib/app-control-interaction";
export function AppContentShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  return (
    <div className="app-screen app-content-shell min-w-0 bg-background">
      <AppPageHeader
        onBack={() => {
          if (hasAppBackEntry(router.history.location.state.__TSR_index)) router.history.back();
          else void router.navigate({ to: "/" });
        }}
      />
      {children}
    </div>
  );
}
