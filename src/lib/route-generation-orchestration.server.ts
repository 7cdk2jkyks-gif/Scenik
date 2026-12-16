import { reserveServerRouteGeneration } from "./route-generation-metering.server";
import { enforceExpensiveOperationRateLimit } from "./expensive-operation-rate-limit.server";
import { providerSpendIsDisabled, PROVIDER_SPEND_DISABLED } from "./provider-cost-boundary.server";

export type RouteGenerationOrchestrationDependencies = {
  rateLimit(verifiedUserId: string): Promise<void>;
  reserve(input: {
    verifiedUserId: string;
    isPremium: boolean;
    internalTester: boolean;
  }): Promise<void>;
  generateRoute(input: { isPremium: boolean }): Promise<unknown>;
};

export async function executeRouteGenerationOrchestration<T>(input: {
  verifiedUserId: string;
  internalTester: boolean;
  signal?: AbortSignal;
  readPremium(): Promise<boolean>;
  dependencies: Omit<RouteGenerationOrchestrationDependencies, "generateRoute"> & {
    generateRoute(input: { isPremium: boolean }): Promise<T>;
  };
}): Promise<T> {
  if (providerSpendIsDisabled()) {
    console.info("[abuse-control]", {
      event: "provider_spend_disabled",
      errorCode: PROVIDER_SPEND_DISABLED,
    });
    throw new Error(PROVIDER_SPEND_DISABLED);
  }
  input.signal?.throwIfAborted();
  const isPremium = await input.readPremium();
  input.signal?.throwIfAborted();
  // Journey access is resolved by the caller from server-owned subscriptions,
  // introductory reservation or a verified owner-testing grant. Keep this before
  // cost-control/provider boundaries; client flags cannot establish authority.
  if (!isPremium) throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
  await input.dependencies.rateLimit(input.verifiedUserId);
  input.signal?.throwIfAborted();
  await input.dependencies.reserve({
    verifiedUserId: input.verifiedUserId,
    isPremium,
    internalTester: input.internalTester,
  });
  input.signal?.throwIfAborted();
  return input.dependencies.generateRoute({ isPremium });
}

export function executeProductionRouteGeneration<T>(input: {
  verifiedUserId: string;
  internalTester: boolean;
  signal?: AbortSignal;
  readPremium(): Promise<boolean>;
  generateRoute(input: { isPremium: boolean }): Promise<T>;
}): Promise<T> {
  return executeRouteGenerationOrchestration({
    ...input,
    dependencies: {
      rateLimit: (verifiedUserId) =>
        enforceExpensiveOperationRateLimit(verifiedUserId, "route_generation"),
      reserve: reserveServerRouteGeneration,
      generateRoute: input.generateRoute,
    },
  });
}
