export const PROVIDER_SPEND_DISABLED = "PROVIDER_SPEND_DISABLED";
export const ELEVENLABS_SPEND_DISABLED = "ELEVENLABS_SPEND_DISABLED";

export function providerSpendIsDisabled(
  value = process.env.SCENIK_PROVIDER_SPEND_DISABLED,
): boolean {
  return value?.trim().toLowerCase() === "true";
}

export function elevenLabsSpendIsDisabled(
  value = process.env.SCENIK_ELEVENLABS_SPEND_DISABLED,
): boolean {
  return value?.trim().toLowerCase() === "true";
}

export async function executeSubscriberProviderOperation<T>(input: {
  verifiedUserId: string;
  readPremium(): Promise<boolean>;
  rateLimit(verifiedUserId: string): Promise<void>;
  invokeProvider(): Promise<T>;
  spendDisabled?: boolean;
}): Promise<T> {
  if (input.spendDisabled ?? providerSpendIsDisabled()) {
    console.info("[abuse-control]", {
      event: "provider_spend_disabled",
      errorCode: PROVIDER_SPEND_DISABLED,
    });
    throw new Error(PROVIDER_SPEND_DISABLED);
  }
  if (!(await input.readPremium())) {
    throw new Error("SCENIK_SUBSCRIPTION_REQUIRED");
  }
  await input.rateLimit(input.verifiedUserId);
  return input.invokeProvider();
}
