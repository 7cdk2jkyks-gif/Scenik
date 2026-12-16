export type AuthenticationMethod = "apple" | "google" | "email" | "guest";

export type AuthenticationAttemptResult<T> =
  | { status: "blocked" }
  | { status: "succeeded"; value: T }
  | { status: "failed"; error: unknown };

export function createAuthenticationAttemptCoordinator(input: {
  isMounted(): boolean;
  setLoading(loading: boolean): void;
}) {
  let inFlight = false;
  return {
    active: () => inFlight,
    release: () => {
      inFlight = false;
    },
    async run<T>(attempt: {
      method: AuthenticationMethod;
      execute(): Promise<T>;
      onSuccess?(value: T): void | Promise<void>;
      onFailure?(error: unknown): void | Promise<void>;
      retainLockOnSuccess?: boolean;
    }): Promise<AuthenticationAttemptResult<T>> {
      if (inFlight) return { status: "blocked" };
      inFlight = true;
      if (input.isMounted()) input.setLoading(true);
      let succeeded = false;
      try {
        const value = await attempt.execute();
        succeeded = true;
        if (input.isMounted()) await attempt.onSuccess?.(value);
        return { status: "succeeded", value };
      } catch (error) {
        if (input.isMounted()) await attempt.onFailure?.(error);
        return { status: "failed", error };
      } finally {
        if (!succeeded || !attempt.retainLockOnSuccess) inFlight = false;
        if (input.isMounted() && (!succeeded || !attempt.retainLockOnSuccess)) {
          input.setLoading(false);
        }
      }
    },
  };
}

export async function executeSocialAuthentication<TNative>(input: {
  provider: "apple" | "google";
  nativeAvailable: boolean;
  nativeSignIn(provider: "apple" | "google"): Promise<TNative>;
  startWebOAuth(provider: "apple" | "google"): Promise<{ error: Error | null }>;
}): Promise<{ flow: "native"; result: TNative } | { flow: "web" }> {
  if (input.nativeAvailable) {
    return { flow: "native", result: await input.nativeSignIn(input.provider) };
  }
  const { error } = await input.startWebOAuth(input.provider);
  if (error) throw error;
  return { flow: "web" };
}

export async function executeGuestAuthentication(
  auth: {
    signInAnonymously(input?: { options?: { captchaToken?: string } }): Promise<{
      error: unknown | null;
    }>;
  },
  options?: { captchaToken?: string; captchaRequired?: boolean },
): Promise<void> {
  if (options?.captchaRequired && !options.captchaToken) throw new Error("CAPTCHA_REQUIRED");
  const { error } = await auth.signInAnonymously(
    options?.captchaToken ? { options: { captchaToken: options.captchaToken } } : undefined,
  );
  if (error) throw error;
}
