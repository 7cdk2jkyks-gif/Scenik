import { beforeAll, afterAll, expect, mock, test } from "bun:test";
import TestRenderer, { act } from "react-test-renderer";
import {
  emptyEducation,
  mergeEducation,
  HINTS,
  type HintId,
  type EducationAction,
} from "@/lib/product-education";
let state = emptyEducation(),
  activeHint: string | null = null;
const actions: EducationAction[] = [];
const observers: Array<
  (entries: Array<{ isIntersecting: boolean; intersectionRatio: number }>) => void
> = [];
let restoredFocus = 0;
const node = {
  parentElement: {
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return {
        focus() {
          restoredFocus++;
        },
      };
    },
  },
  contains() {
    return true;
  },
};
beforeAll(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    document: { activeElement: {} },
    IntersectionObserver: class {
      constructor(callback: (typeof observers)[number]) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  });
  mock.module("./EducationProvider", () => ({
    useEducation: () => ({
      snapshot: { ownerId: "A", onboardingComplete: true, state },
      activeHint,
      requestHint: (hint: HintId) => {
        activeHint ??= hint;
      },
      dismissHint: () => {
        activeHint = null;
      },
      record: (action: EducationAction) => {
        actions.push(action);
        state = mergeEducation(state, action);
      },
    }),
  }));
});
afterAll(() => mock.restore());
test("all four contextual hints activate on visibility, dismiss once, and restore field focus", async () => {
  const { EducationHint } = await import("./EducationHint");
  for (const hint of Object.keys(HINTS) as HintId[]) {
    state = emptyEducation();
    activeHint = null;
    actions.length = 0;
    observers.length = 0;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<EducationHint hint={hint} />, { createNodeMock: () => node });
    });
    expect(renderer.root.findAllByType("button")).toHaveLength(0);
    await act(async () => {
      observers[0]([{ isIntersecting: true, intersectionRatio: 1 }]);
      renderer.update(<EducationHint hint={hint} />);
    });
    expect(renderer.root.findByProps({ role: "status" }).props.children[1]).toBe(HINTS[hint].copy);
    expect(renderer.root.findByType("button").props["aria-label"]).toContain("Dismiss");
    const before = restoredFocus;
    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      renderer.update(<EducationHint hint={hint} />);
    });
    expect(actions).toEqual([{ kind: "hint", hint }]);
    expect(restoredFocus).toBe(before + 1);
    expect(renderer.root.findAllByType("aside")).toHaveLength(0);
    await act(async () => renderer.unmount());
    await act(async () => {
      renderer = TestRenderer.create(<EducationHint hint={hint} />, { createNodeMock: () => node });
    });
    expect(renderer.root.findAllByType("aside")).toHaveLength(0);
    await act(async () => renderer.unmount());
  }
});
test("Mood and Theme do not repeat in another planner; only one hint is visible", async () => {
  const { EducationHint } = await import("./EducationHint");
  state = mergeEducation(emptyEducation(), { kind: "hint", hint: "mood-v1" });
  activeHint = null;
  observers.length = 0;
  let renderer!: TestRenderer.ReactTestRenderer;
  const content = (
    <>
      <EducationHint hint="mood-v1" />
      <EducationHint hint="theme-v1" />
      <EducationHint hint="drive-time-v1" />
    </>
  );
  await act(async () => {
    renderer = TestRenderer.create(content, { createNodeMock: () => node });
  });
  await act(async () => {
    for (const observer of [...observers])
      observer([{ isIntersecting: true, intersectionRatio: 1 }]);
    renderer.update(<div>{content}</div>);
  });
  expect(renderer.root.findAllByType("aside")).toHaveLength(1);
  expect(String(activeHint)).toBe("theme-v1");
  await act(async () => renderer.unmount());
});
