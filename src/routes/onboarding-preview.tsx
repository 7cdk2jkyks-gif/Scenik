import { createFileRoute, redirect } from "@tanstack/react-router";

import { lazy, Suspense } from "react";
const Review = import.meta.env.DEV
  ? lazy(() =>
      import("@/components/onboarding/OnboardingReview").then((m) => ({
        default: m.OnboardingReview,
      })),
    )
  : () => null;

import { OnboardingExperience } from "@/components/onboarding/OnboardingExperience";

export const Route = createFileRoute("/onboarding-preview")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw redirect({ to: "/" });
  },
  validateSearch: (search: Record<string, unknown>) => ({
    review: search.review === true || search.review === "true",
  }),
  head: () => ({
    meta: [
      { title: "Onboarding preview — Scenik" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: PreviewPage,
});

function PreviewPage() {
  const { review } = Route.useSearch();
  return import.meta.env.DEV && review ? (
    <Suspense fallback={<p>Opening local review…</p>}>
      <Review />
    </Suspense>
  ) : (
    <OnboardingExperience mode="preview" />
  );
}
