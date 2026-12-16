// Isolated mounted acceptance harness, invoked in a subprocess to contain module mocks.
import { mock } from "bun:test";
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
let forbidden = 0;
const deny = () => {
  forbidden++;
  throw Error("Forbidden side effect during retake");
};
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window: {
    matchMedia: () => ({ matches: true }),
    scrollTo() {},
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    localStorage: { getItem: deny, setItem: deny },
    sessionStorage: { getItem: deny, setItem: deny },
  },
  document: { addEventListener() {}, removeEventListener() {} },
  fetch: deny,
});
mock.module("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => deny,
  useLocation: () => ({}),
}));
mock.module("@tanstack/react-start", () => ({ useServerFn: () => deny }));
mock.module("@/lib/onboarding.functions", () => ({
  getMyJourneyPreferences: deny,
  saveMyJourneyPreferences: deny,
}));
mock.module("@/integrations/supabase/client", () => ({
  supabase: { auth: new Proxy({}, { get: () => deny }) },
}));
mock.module("@/components/education/EducationHint", () => ({ EducationHint: () => null }));
mock.module("@/lib/analytics/client", () => ({ capture() {} }));
mock.module("@/components/AppleSignInButton", () => ({
  AppleSignInButton: () => {
    deny();
    return null;
  },
}));
const { OnboardingFlow } = await import("../components/onboarding/OnboardingExperience");
const { OnboardingExitContext } = await import("../components/onboarding/OnboardingExitContext");
const initial = {
  onboardingVersion: 1 as const,
  onboardingCompletedAt: null,
  drivingPriorities: [],
  preferredThemes: ["Forest"] as const,
  preferredMoods: ["Peaceful"] as const,
  preferredExtraTime: 45 as const,
  journeyOccasions: [],
  travelCompanions: [],
  detourPriorities: [],
};
let saves = 0,
  done = 0,
  cancelled = 0;
let saved: unknown;
let rejectSave: (reason: Error) => void = () => {};
let release: () => void = () => {};
let renderer!: TestRenderer.ReactTestRenderer;
const label = (node: TestRenderer.ReactTestInstance): string =>
  node.children.map((c) => (typeof c === "string" ? c : label(c))).join("");
const button = (name: string) =>
  renderer.root.findAllByType("button").find((b) => label(b).replaceAll("✓", "").trim() === name)!;
const click = async (name: string) => {
  const b = button(name);
  assert(b, `Missing ${name}`);
  assert(!b.props.disabled, `Disabled ${name}`);
  await act(async () => b.props.onClick());
};
async function mount(empty = false) {
  await act(async () => {
    renderer = TestRenderer.create(
      <OnboardingExitContext.Provider
        value={{
          cancel: () => {
            cancelled++;
          },
          saving: false,
        }}
      >
        <OnboardingFlow
          mode="product"
          returning
          replay
          retake={{
            initial: empty
              ? null
              : {
                  ...initial,
                  preferredThemes: [...initial.preferredThemes],
                  preferredMoods: [...initial.preferredMoods],
                },
            save: async (p) => {
              saves++;
              saved = p;
              await new Promise<void>((r, reject) => {
                release = r;
                rejectSave = reject;
              });
            },
            done: () => {
              done++;
            },
          }}
        />
      </OnboardingExitContext.Provider>,
    );
  });
}
await mount();
await click("Retake preferences");
await click("Beautiful scenery");
await click("Cancel");
assert.equal(cancelled, 1);
assert.equal(saves, 0);
await act(async () => renderer.unmount());
await mount();
await click("Retake preferences");
await click("Beautiful scenery");
// Existing themes and moods stay selected.
await click("Continue");
assert(
  renderer.root
    .findAllByType("button")
    .some((b) => label(b).includes("Forest") && b.props["aria-pressed"] === true),
);
await click("Continue");
assert(
  renderer.root
    .findAllByType("button")
    .some((b) => label(b).includes("Peaceful") && b.props["aria-pressed"] === true),
);
await click("Continue");
await click("Continue"); // Optional Discover.
assert(
  renderer.root
    .findAllByType("button")
    .some((b) => label(b).includes("45") && b.props["aria-pressed"] === true),
);
const extra = renderer.root
  .findAllByType("button")
  .find((b) => label(b).includes("20") && "aria-pressed" in b.props)!;
await act(async () => extra.props.onClick());
await click("Continue");
await click("Incredible view");
await click("Continue");
await click("Weekend drives");
await click("Continue");
await click("Continue");
await act(async () => {
  await new Promise((r) => setTimeout(r, 1600));
});
await click("Continue");
assert.equal(saves, 0);
assert(
  !renderer.root
    .findAllByType("button")
    .some((b) => /Choose Plan|Apple|Google|email|purchase/i.test(label(b))),
);
const saveButton = button("Save preferences");
await act(async () => {
  saveButton.props.onClick();
  saveButton.props.onClick();
});
assert.equal(saves, 1);
await act(async () => rejectSave(new Error("offline")));
assert.equal(done, 0);
assert(renderer.root.findAllByProps({ role: "alert" }).length > 0);
await act(async () => button("Save preferences").props.onClick());
assert.equal(saves, 2);
await act(async () => release());
assert.equal(done, 1);
assert.equal((saved as { preferredExtraTime: number }).preferredExtraTime, 20);
assert.equal(initial.preferredExtraTime, 45);
assert.equal(forbidden, 0);
await act(async () => renderer.unmount());
await mount(true);
await click("Retake preferences");
await click("Beautiful scenery");
await click("Continue");
await click("Forest");
await click("Continue");
await click("Peaceful");
await click("Continue");
await click("Continue"); // Optional Discover.
assert(!renderer.root.findAllByType("button").some((b) => b.props["aria-pressed"] === true));
assert.equal(button("Continue").props.disabled, true);
assert.equal(saves, 2);
await act(async () => renderer.unmount());
console.log("Mounted retake acceptance PASS");
