import { reserveServerRouteGeneration } from "./route-generation-metering.server";
import { enforceExpensiveOperationRateLimit } from "./expensive-operation-rate-limit.server";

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
  readPremium(): Promise<boolean>;
  dependencies: Omit<RouteGenerationOrchestrationDependencies, "generateRoute"> & {
    generateRoute(input: { isPremium: boolean }): Promise<T>;
  };
}): Promise<T> {
  const isPremium = await input.readPremium();
  await input.dependencies.rateLimit(input.verifiedUserId);
  await input.dependencies.reserve({
    verifiedUserId: input.verifiedUserId,
    isPremium,
    internalTester: input.internalTester,
  });
  return input.dependencies.generateRoute({ isPremium });
}

export function executeProductionRouteGeneration<T>(input: {
  verifiedUserId: string;
  internalTester: boolean;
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
