import { beforeEach, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanChoices } from "./subscription/PlanChoices";
let status = { available: true, showTransition: true, journeyId: null as string | null };
const destinations: string[] = [];
mock.module("@tanstack/react-start", () => ({ useServerFn: () => async () => status }));
mock.module("@tanstack/react-router", () => ({
  useNavigate: () => (input: { to: string }) => {
    destinations.push(input.to);
  },
}));
mock.module("@/lib/introductory-journey.functions", () => ({
  acknowledgeIntroductoryOffer: () => {},
  getIntroductoryJourneyAccess: () => {},
}));
mock.module("@/hooks/useIntroductoryJourney", () => ({
  useIntroductoryJourney: () => ({ data: status }),
}));
mock.module("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "owner" } } } }) },
  },
}));
// Portal primitives are replaced only to inspect transition state without a browser.
mock.module("./ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
  DialogContent: ({ children }: { children: ReactNode }) =>
    createElement("section", null, children),
  DialogTitle: ({ children }: { children: ReactNode }) => createElement("h2", null, children),
  DialogDescription: ({ children }: { children: ReactNode }) => createElement("p", null, children),
}));
const { IntroductoryNotNow, IntroductoryHomeStatus } = await import("./IntroductoryJourney");
beforeEach(() => {
  status = { available: true, showTransition: true, journeyId: null };
  destinations.length = 0;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
const button = (renderer: TestRenderer.ReactTestRenderer, label: string) =>
  renderer.root.findAllByType("button").find((node) => node.children.includes(label))!;
test("eligible Not now shows included journey and primary CTA opens Plan", async () => {
  let later = 0,
    postponed = 0;
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(
      <IntroductoryNotNow onLater={() => later++} onPostpone={() => postponed++} />,
    );
  });
  expect(button(renderer, "Plan my first journey")).toBeUndefined();
  await act(async () => button(renderer, "Not now").props.onClick());
  expect(JSON.stringify(renderer.toJSON())).toContain("Your first complete journey is included.");
  expect(postponed).toBe(1);
  expect(later).toBe(0);
  await act(async () => button(renderer, "Plan my first journey").props.onClick());
  expect(destinations).toEqual(["/plan"]);
  expect(later).toBe(0);
  await act(async () => renderer.unmount());
});
test("consumed, ineligible or already-seen transition returns through existing continuation", async () => {
  for (const next of [
    { available: false, showTransition: false },
    { available: true, showTransition: false },
  ]) {
    status = { ...next, journeyId: null };
    let later = 0;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<IntroductoryNotNow onLater={() => later++} />);
    });
    await act(async () => button(renderer, "Not now").props.onClick());
    expect(button(renderer, "Plan my first journey")).toBeUndefined();
    expect(later).toBe(1);
    await act(async () => renderer.unmount());
  }
});
test("Maybe later preserves normal navigation without automatically generating", async () => {
  let later = 0;
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<IntroductoryNotNow onLater={() => later++} />);
  });
  await act(async () => button(renderer, "Not now").props.onClick());
  await act(async () => button(renderer, "Maybe later").props.onClick());
  expect(later).toBe(1);
  expect(destinations).toEqual([]);
  await act(async () => renderer.unmount());
});
test("Home indicator is eligible-only; consumed journey offers reopening, no risk labels", () => {
  const eligible = renderToStaticMarkup(<IntroductoryHomeStatus />);
  expect(eligible).toContain("1 journey included");
  status = { available: false, showTransition: false, journeyId: "saved" };
  const consumed = renderToStaticMarkup(<IntroductoryHomeStatus />);
  expect(consumed).not.toContain("1 journey included");
  expect(consumed).toContain("Open my included journey");
  status.journeyId = null;
  expect(renderToStaticMarkup(<IntroductoryHomeStatus />)).toBe("");
  expect(eligible + consumed).not.toMatch(/risk|trust score|fraud|DeviceCheck/i);
});
test("Monthly remains above Annual with store price display and no invented trial", () => {
  const html = renderToStaticMarkup(<PlanChoices selected="monthly" onChange={() => {}} />);
  expect(html.indexOf("Monthly")).toBeLessThan(html.indexOf("Annual"));
  expect(html).toContain("Price unavailable");
  expect(html).not.toMatch(/7.day|Start free trial/);
});
