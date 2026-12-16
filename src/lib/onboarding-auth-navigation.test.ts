import { describe, expect, test } from "bun:test";
import {
  navigateToOnboardingAuth,
  readOnboardingTermsAcceptance,
  clearOnboardingTermsAcceptance,
} from "./onboarding-auth-navigation";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

describe("onboarding auth action boundary", () => {
  for (const method of ["email", "apple", "google"] as const) {
    test(`${method} preserves the explicit method and onboarding intent`, async () => {
      const saved = storage();
      const destinations: unknown[] = [];
      const stages: string[] = [];
      await navigateToOnboardingAuth({
        method,
        acceptedTerms: true,
        preview: false,
        storage: () => saved,
        navigate: async (destination) => {
          destinations.push(destination);
        },
        trace: (stage) => stages.push(stage),
      });
      expect(destinations).toEqual([
        { to: "/auth", search: { authIntent: "onboarding", authMethod: method } },
      ]);
      expect(stages).toEqual(["storage_saved", "navigation_started", "navigation_completed"]);
      expect(readOnboardingTermsAcceptance(saved)).toBe(true);
      // Repeated render reads cannot consume the handoff; clear only after commit.
      expect(readOnboardingTermsAcceptance(saved)).toBe(true);
      clearOnboardingTermsAcceptance(saved);
      expect(readOnboardingTermsAcceptance(saved)).toBe(false);
    });
  }
  test("unavailable storage still opens the selected method, with no assumed consent", async () => {
    const destinations: unknown[] = [];
    const stages: string[] = [];
    await navigateToOnboardingAuth({
      method: "email",
      acceptedTerms: true,
      preview: false,
      storage: () => {
        throw new Error("SecurityError");
      },
      navigate: async (d) => {
        destinations.push(d);
      },
      trace: (s) => stages.push(s),
    });
    expect(destinations).toHaveLength(1);
    expect(stages[0]).toBe("storage_unavailable");
    expect(readOnboardingTermsAcceptance(null)).toBe(false);
  });
  test("failed navigation propagates for visible UI failure feedback", async () => {
    await expect(
      navigateToOnboardingAuth({
        method: "google",
        acceptedTerms: true,
        preview: false,
        storage,
        navigate: async () => {
          throw new Error("route failed");
        },
      }),
    ).rejects.toThrow("route failed");
  });
  test("unchecked terms never initiate navigation", async () => {
    let called = false;
    await expect(
      navigateToOnboardingAuth({
        method: "apple",
        acceptedTerms: false,
        preview: false,
        storage,
        navigate: async () => {
          called = true;
        },
      }),
    ).rejects.toThrow("TERMS_REQUIRED");
    expect(called).toBe(false);
  });
  test("preview retains its distinct return intent", async () => {
    let intent = "";
    await navigateToOnboardingAuth({
      method: "email",
      acceptedTerms: true,
      preview: true,
      storage,
      navigate: async (d) => {
        intent = d.search.authIntent;
      },
    });
    expect(intent).toBe("onboarding_preview");
  });
});
