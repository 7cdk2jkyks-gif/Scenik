import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { OnboardingDiscover } from "./OnboardingDiscover";
import { canonicalPreferenceModel, SCENIK_DISCOVER } from "@/lib/journey-preferences";
import { ProfileReveal } from "./PersonalizedJourney";
import { illustrativeJourney } from "@/lib/illustrative-journey";
test("Discover shows all eight options and replaces the single selection with conditional food subtypes", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let value = canonicalPreferenceModel({});
  let renderer!: TestRenderer.ReactTestRenderer;
  const render = () =>
    createElement(OnboardingDiscover, {
      value,
      onChange: (next) => {
        value = next;
        renderer.update(render());
      },
    });
  await act(async () => {
    renderer = TestRenderer.create(render());
  });
  expect(renderer.root.findAllByType("button")).toHaveLength(9);
  const click = async (label: string) =>
    act(async () => {
      const button = renderer.root
        .findAllByType("button")
        .find(
          (b) => b.findAll((node) => node.children.some((child) => child === label)).length > 0,
        )!;
      button.props.onClick();
    });
  await click("Food & drink");
  expect(value.discover).toBe("Food & drink");
  expect(renderer.root.findAllByType("button").length).toBeGreaterThan(9);
  await click(SCENIK_DISCOVER.find((v) => v !== "Food & drink")!);
  expect(value.discover).not.toBe("Food & drink");
  expect(value.foodSubtype).toBeNull();
  await click("No preference");
  expect(value.discover).toBeNull();
  await act(async () => renderer.unmount());
});
test("reveal includes selected categories and allowance with a restrained route motif", () => {
  const preferences = {
    onboardingVersion: 1 as const,
    onboardingCompletedAt: null,
    preferredMoods: ["Joyful" as const, "Curious" as const],
    preferredThemes: ["Forest" as const],
    preferredDiscover: "Food & drink" as const,
    foodSubtype: "Country pub" as const,
    preferredExtraTime: 45 as const,
    drivingPriorities: [],
    detourPriorities: [],
    journeyOccasions: [],
    travelCompanions: [],
  };
  const html = renderToStaticMarkup(
    <ProfileReveal journey={illustrativeJourney(preferences)} preferences={preferences} />,
  );
  for (const label of [
    "Joyful",
    "Curious",
    "Forest",
    "Food &amp; drink",
    "Country pub",
    "Up to 45 min",
    "reveal-route-mark",
  ])
    expect(html).toContain(label);
  expect(html).not.toContain("illustration-fastest");
});
