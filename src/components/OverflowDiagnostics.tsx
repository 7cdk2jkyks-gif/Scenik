import { useEffect } from "react";
import { overflowDiagnosticsEnabled } from "@/lib/overflow-diagnostics";

export function OverflowDiagnostics() {
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem("scenik:overflow-diagnostics");
    } catch {
      /* optional */
    }
    if (!overflowDiagnosticsEnabled(location.search, stored)) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import("@/lib/overflow-diagnostics").then(({ startOverflowDiagnostics }) => {
      if (!cancelled) stop = startOverflowDiagnostics();
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);
  return null;
}
