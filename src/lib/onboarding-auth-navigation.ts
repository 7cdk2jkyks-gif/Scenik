export type OnboardingAuthMethod = "apple" | "google" | "email";
const TERMS_KEY = "scenik:onboarding:terms-accepted";
type TermsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readOnboardingTermsAcceptance(storage: TermsStorage | null): boolean {
  try {
    return storage?.getItem(TERMS_KEY) === "true";
  } catch {
    return false;
  }
}

export function clearOnboardingTermsAcceptance(storage: TermsStorage | null): void {
  try {
    storage?.removeItem(TERMS_KEY);
  } catch {
    // This is a consent UI handoff, never an authentication credential.
  }
}

export async function navigateToOnboardingAuth(input: {
  method: OnboardingAuthMethod;
  acceptedTerms: boolean;
  preview: boolean;
  storage: () => TermsStorage;
  navigate: (destination: {
    to: "/auth";
    search: { authIntent: "onboarding" | "onboarding_preview"; authMethod: OnboardingAuthMethod };
  }) => Promise<unknown>;
  trace?: (
    stage: "storage_saved" | "storage_unavailable" | "navigation_started" | "navigation_completed",
  ) => void;
}): Promise<void> {
  if (!input.acceptedTerms) throw new Error("TERMS_REQUIRED");
  try {
    input.storage().setItem(TERMS_KEY, "true");
    input.trace?.("storage_saved");
  } catch {
    // Still open the requested method. Auth will visibly request consent again.
    input.trace?.("storage_unavailable");
  }
  input.trace?.("navigation_started");
  await input.navigate({
    to: "/auth",
    search: {
      authIntent: input.preview ? "onboarding_preview" : "onboarding",
      authMethod: input.method,
    },
  });
  input.trace?.("navigation_completed");
}
