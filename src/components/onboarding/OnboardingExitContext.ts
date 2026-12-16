import { createContext } from "react";

export const OnboardingExitContext = createContext<{ cancel: () => void; saving: boolean } | null>(
  null,
);
