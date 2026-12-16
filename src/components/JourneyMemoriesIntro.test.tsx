import { test, expect, mock } from "bun:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let existing = false,
  fail = false;
const choices: boolean[] = [];
const get = async () => ({
  ownerId: "owner",
  preference: existing ? { version: 1, enabled: false } : null,
});
const set = async ({ data }: { data: { enabled: boolean } }) => {
  choices.push(data.enabled);
  if (fail) throw Error();
  return { ownerId: "owner" };
};
mock.module("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
mock.module("@/lib/journey-memories.functions", () => ({
  getMemoriesPreference: get,
  setMemoriesPreference: set,
}));
const Wrapper = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
  Dialog: Wrapper,
  DialogContent: Wrapper,
  DialogTitle: Wrapper,
  DialogDescription: Wrapper,
}));
const { JourneyMemoriesIntro } = await import("./JourneyMemoriesIntro");
test("exactly five slides: four small images then large sample, explicit enable only", async () => {
  let done = 0;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<JourneyMemoriesIntro ownerId="owner" onDone={() => done++} />);
  });
  for (let step = 0; step < 4; step++) {
    expect(tree.root.findByType("img").props.className).toContain("h-24");
    expect(choices).toHaveLength(0);
    const next = tree.root.findAllByType("button").find((b) => b.props.children === "Next")!;
    await act(async () => next.props.onClick());
  }
  expect(tree.root.findByType("img").props.alt).toContain("not your journey");
  expect(tree.root.findAllByType("p").some((p) => p.children.join("") === "5 of 5")).toBe(true);
  const enable = tree.root
    .findAllByType("button")
    .find((b) => b.props.children === "Enable Journey Memories")!;
  await act(async () => enable.props.onClick());
  expect(choices).toEqual([true]);
  expect(done).toBe(1);
  await act(async () => tree.unmount());
});
test("Not now continues even when preference persistence fails; existing choice skips intro", async () => {
  fail = true;
  let done = 0;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<JourneyMemoriesIntro ownerId="owner" onDone={() => done++} />);
  });
  await act(async () =>
    tree.root
      .findAllByType("button")
      .find((b) => b.props.children === "Not now")!
      .props.onClick(),
  );
  expect(done).toBe(1);
  await act(async () => tree.unmount());
  existing = true;
  await act(async () => {
    tree = TestRenderer.create(<JourneyMemoriesIntro ownerId="owner" onDone={() => done++} />);
  });
  expect(done).toBe(2);
  await act(async () => tree.unmount());
});
