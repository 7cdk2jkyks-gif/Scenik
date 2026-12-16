import { expect, mock, test } from "bun:test";
import { createElement } from "react";
import TestRenderer, { act } from "react-test-renderer";

mock.module("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => createElement("a", null, children),
}));
const { ConsentBanner } = await import("./ConsentBanner");

test("analytics waits for confirmed Terms, disappears immediately when blocked, and remains optional", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let view!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    view = TestRenderer.create(<ConsentBanner termsAccepted={false} />);
  });
  expect(view.toJSON()).toBeNull();
  await act(async () => {
    view.update(<ConsentBanner termsAccepted />);
  });
  expect(view.root.findAllByProps({ "aria-label": "Analytics consent" })).toHaveLength(1);
  await act(async () => {
    view.update(<ConsentBanner termsAccepted={false} />);
  });
  expect(view.toJSON()).toBeNull();
  await act(async () => {
    view.update(<ConsentBanner termsAccepted />);
  });
  await act(async () => {
    view.root
      .findAllByType("button")
      .find((b) => b.children.includes("Decline"))!
      .props.onClick();
  });
  expect(view.toJSON()).toBeNull();
  await act(async () => view.unmount());
});

test("only the confirmed Terms branch presents analytics; global provider cannot overlay legal consent", async () => {
  const gate = await Bun.file("src/components/TermsGate.tsx").text();
  const provider = await Bun.file("src/components/AnalyticsProvider.tsx").text();
  expect(gate).toContain("if (isLoading || !data) return null;");
  expect(gate).toContain("if (data.terms_accepted_at) return <ConsentBanner termsAccepted />;");
  expect(provider).not.toContain("<ConsentBanner");
});
