export type EntitlementResolution = "unresolved" | "free" | "premium";

export type LastPlanHydrationDecision = "wait" | "skip" | "hydrate";

/**
 * Request-local lifecycle gate for Premium offline hydration. A decision is
 * consumed only after both the authenticated owner and entitlement are known.
 */
export class LastPlanHydrationGate {
  private ownerId: string | null = null;
  private decided = false;

  decide(input: {
    ownerId: string | null;
    ownerActivated: boolean;
    entitlement: EntitlementResolution;
  }): LastPlanHydrationDecision {
    if (input.ownerId !== this.ownerId) {
      this.ownerId = input.ownerId;
      this.decided = false;
    }
    if (!input.ownerId || !input.ownerActivated || input.entitlement === "unresolved") {
      return "wait";
    }
    if (this.decided) return "skip";
    this.decided = true;
    return input.entitlement === "premium" ? "hydrate" : "skip";
  }
}
