/** Called after diagnostic capture, before returning or persisting a journey. */
export function requireScenicDetour(extraMinutes: number, outcome: string): void {
  if (extraMinutes > 0 && outcome === "BASELINE_FALLBACK") {
    throw new Error("NO_QUALIFYING_SCENIC_ROUTE");
  }
}
