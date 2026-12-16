import { beforeAll, afterAll, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import TestRenderer, { act } from "react-test-renderer";
import {
  emptyEducation,
  mergeEducation,
  type EducationAction,
  type EducationSnapshot,
} from "@/lib/product-education";
let snapshot: EducationSnapshot | null = null,
  ownerId = "A",
  replay = false;
const actions: EducationAction[] = [];
const navigation: unknown[] = [];
let focusCount = 0;
const target = {
  scrollIntoView() {},
  focus() {
    focusCount++;
  },
  getBoundingClientRect() {
    return { top: 160, left: 16, bottom: 250, width: 358, height: 90 };
  },
};
const listeners = new Map<string, () => void>();
beforeAll(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    getComputedStyle: () => ({ borderRadius: "24px" }),
    window: {
      innerHeight: 844,
      innerWidth: 390,
      addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
    },
    document: { getElementById: () => target },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  mock.module("./EducationProvider", () => ({
    useEducation: () => ({
      ownerId,
      snapshot,
      record: (action: EducationAction) => {
        actions.push(action);
        if (snapshot) snapshot = { ...snapshot, state: mergeEducation(snapshot.state, action) };
      },
    }),
  }));
  mock.module("@tanstack/react-router", () => ({
    useNavigate: () => (value: unknown) => {
      navigation.push(value);
      return Promise.resolve();
    },
    useRouterState: () => ({ pathname: "/", state: { appTourReplay: replay } }),
  }));
  mock.module("@/lib/analytics/client", () => ({ capture: () => {} }));
  const part =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  mock.module("@radix-ui/react-dialog", () =>
    Object.fromEntries(
      ["Root", "Portal", "Overlay", "Content", "Title", "Description"].map((name) => [
        name,
        part(`dialog-${name}`),
      ]),
    ),
  );
});
afterAll(() => mock.restore());
async function render() {
  const { HomeTour } = await import("./HomeTour");
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<HomeTour />);
  });
  return {
    renderer,
    refresh: async () => {
      await act(async () => renderer.update(<HomeTour />));
    },
  };
}
function setup() {
  ownerId = "A";
  replay = false;
  actions.length = 0;
  snapshot = { ownerId: "A", onboardingComplete: true, state: emptyEducation() };
}
async function click(renderer: TestRenderer.ReactTestRenderer, label: string) {
  const button = renderer.root.findAllByType("button").find((n) => n.props.children === label)!;
  expect(button).toBeTruthy();
  await act(async () => button.props.onClick());
}
test("late completed response never shows a coach; A to B resets transient state", async () => {
  setup();
  snapshot = null;
  const { renderer, refresh } = await render();
  expect(renderer.toJSON()).toBeNull();
  snapshot = {
    ownerId: "A",
    onboardingComplete: true,
    state: mergeEducation(emptyEducation(), { kind: "tour", version: 1, outcome: "completed" }),
  };
  await refresh();
  expect(renderer.toJSON()).toBeNull();
  ownerId = "B";
  await refresh();
  expect(renderer.toJSON()).toBeNull();
  snapshot = { ownerId: "B", onboardingComplete: true, state: emptyEducation() };
  await refresh();
  expect(renderer.root.findAllByType("button")).toHaveLength(2);
  await act(async () => renderer.unmount());
});
test("Next advances three real targets, Finish records once and closes", async () => {
  setup();
  const { renderer, refresh } = await render();
  expect(JSON.stringify(renderer.toJSON())).toContain("Know where");
  await click(renderer, "Next");
  expect(JSON.stringify(renderer.toJSON())).toContain("Don’t know");
  await click(renderer, "Next");
  expect(JSON.stringify(renderer.toJSON())).toContain("See where");
  await click(renderer, "Finish");
  expect(actions).toEqual([{ kind: "tour", version: 1, outcome: "completed" }]);
  expect(renderer.toJSON()).toBeNull();
  await refresh();
  expect(renderer.toJSON()).toBeNull();
  await act(async () => renderer.unmount());
});
test("Skip and back dismiss without activating an underlying Home action", async () => {
  for (const method of ["Skip", "back"]) {
    setup();
    const { renderer } = await render();
    const before = navigation.length;
    if (method === "Skip") await click(renderer, "Skip");
    else await act(async () => listeners.get("popstate")?.());
    expect(actions).toEqual([{ kind: "tour", version: 1, outcome: "skipped" }]);
    expect(renderer.toJSON()).toBeNull();
    expect(navigation.length).toBe(before);
    await act(async () => renderer.unmount());
  }
});
test("ephemeral replay clears history marker and never mutates permanent state", async () => {
  setup();
  replay = true;
  snapshot!.state = mergeEducation(emptyEducation(), {
    kind: "tour",
    version: 1,
    outcome: "skipped",
  });
  const before = JSON.stringify(snapshot);
  const { renderer } = await render();
  await click(renderer, "Next");
  await click(renderer, "Next");
  await click(renderer, "Finish");
  expect(actions).toEqual([]);
  expect(JSON.stringify(snapshot)).toBe(before);
  expect(navigation.length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
});
test("accessible title names target; outside click cannot click through; focus restored", async () => {
  setup();
  const { renderer } = await render();
  const content = renderer.root.find((n) => String(n.type) === "dialog-Content");
  let prevented = false;
  content.props.onPointerDownOutside({
    preventDefault: () => {
      prevented = true;
    },
  });
  expect(prevented).toBe(true);
  const before = focusCount;
  content.props.onCloseAutoFocus({ preventDefault() {} });
  expect(focusCount).toBe(before + 1);
  expect(renderer.root.findByProps({ className: "sr-only" }).props.children.join("")).toBe(
    "Plan my drive: ",
  );
  const root = renderer.root.find((n) => String(n.type) === "dialog-Root");
  await act(async () => root.props.onOpenChange(false));
  expect(actions).toEqual([{ kind: "tour", version: 1, outcome: "skipped" }]);
  await act(async () => renderer.unmount());
});

test("all coach highlights use the exact target bounds and computed corner radius", async () => {
  setup();
  const { renderer } = await render();
  for (let step = 0; step < 3; step++) {
    const highlight = renderer.root.find(
      (node) =>
        node.type === "div" && node.props["aria-hidden"] === "true" && node.props.style?.boxShadow,
    );
    expect(highlight.props.style).toMatchObject({
      top: 160,
      left: 16,
      width: 358,
      height: 90,
      borderRadius: "24px",
      boxSizing: "border-box",
    });
    if (step < 2) await click(renderer, "Next");
  }
  await act(async () => renderer.unmount());
});
