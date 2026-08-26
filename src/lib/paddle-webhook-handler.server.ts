import { EventName, type PaddleEnv } from "./paddle.server";

type VerifiedPaddleEvent = { eventType: EventName; data: unknown };

export type PaddleWebhookHandlerDependencies = {
  verify(request: Request, environment: PaddleEnv): Promise<VerifiedPaddleEvent>;
  subscriptionCreated(data: unknown, environment: PaddleEnv): Promise<void>;
  subscriptionUpdated(data: unknown, environment: PaddleEnv): Promise<void>;
  subscriptionCanceled(data: unknown, environment: PaddleEnv): Promise<void>;
};

export function paddleWebhookEnvironment(request: Request): PaddleEnv {
  const requested = new URL(request.url).searchParams.get("env");
  if (requested === null || requested === "sandbox") return "sandbox";
  if (requested === "live") return "live";
  throw new Error("PADDLE_WEBHOOK_INVALID_ENVIRONMENT");
}

export async function executePaddleWebhookRequest(
  request: Request,
  dependencies: PaddleWebhookHandlerDependencies,
): Promise<void> {
  const environment = paddleWebhookEnvironment(request);
  const event = await dependencies.verify(request, environment);
  switch (event.eventType) {
    case EventName.SubscriptionCreated:
      await dependencies.subscriptionCreated(event.data, environment);
      break;
    case EventName.SubscriptionUpdated:
      await dependencies.subscriptionUpdated(event.data, environment);
      break;
    case EventName.SubscriptionCanceled:
      await dependencies.subscriptionCanceled(event.data, environment);
      break;
  }
}
