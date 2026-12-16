import { createFileRoute } from "@tanstack/react-router";

import { OnboardingExperience } from "@/components/onboarding/OnboardingExperience";

export const Route = createFileRoute("/onboarding")({
  head: () => ({
    meta: [
      { title: "Your Scenik — personalise your journeys" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: () => <OnboardingExperience mode="product" />,
});
