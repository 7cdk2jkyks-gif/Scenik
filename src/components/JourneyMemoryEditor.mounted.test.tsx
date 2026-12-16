import { test, mock } from "bun:test";
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let user = "owner",
  allowed = true,
  enabled = true,
  reads = 0;
let listener: (_event: string, session: { user: { id: string } } | null) => void = () => {};
const authorize = async () => {
  reads++;
  if (!allowed) throw Error("SCENIK_SUBSCRIPTION_REQUIRED");
  return { userId: user };
};
const preference = async () => ({ ownerId: user, preference: { enabled, version: 1 } });
mock.module("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
mock.module("@/lib/journey-share.functions", () => ({ authorizeJourneyShare: authorize }));
mock.module("@/lib/journey-memories.functions", () => ({ getMemoriesPreference: preference }));
mock.module("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: user } } } }),
      onAuthStateChange: (fn: typeof listener) => {
        listener = fn;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  },
}));
const Wrapper = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
  Dialog: Wrapper,
  DialogContent: Wrapper,
  DialogTitle: Wrapper,
  DialogDescription: Wrapper,
}));
const { JourneyMemoryEditor } = await import("./JourneyMemoryEditor");
const data = { score: 72, source: "completed" as const };
async function create(source: "completed" | "saved" | "manual" = "completed") {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <JourneyMemoryEditor ownerId="owner" data={{ ...data, source }} onClose={() => {}} />,
    );
  });
  return tree;
}
test("denied entitlement, mismatched owner and withdrawn preference cannot open photo controls", async () => {
  for (const state of [
    { allowed: false, user: "owner", enabled: true },
    { allowed: true, user: "other", enabled: true },
    { allowed: true, user: "owner", enabled: false },
  ]) {
    ({ allowed, user, enabled } = state);
    const tree = await create();
    assert.equal(tree.root.findAllByType("input").length, 0);
    assert.match(
      JSON.stringify(tree.toJSON()),
      /could not be confirmed|server did not confirm|Journey Memories is off/,
    );
    await act(async () => tree.unmount());
  }
});
test("parked acknowledgment gates camera and picker; sign-out clears the controls", async () => {
  allowed = true;
  user = "owner";
  enabled = true;
  reads = 0;
  const tree = await create();
  assert.equal(reads, 1);
  const files = () => tree.root.findAllByType("input").filter((n) => n.props.type === "file");
  assert.equal(files().length, 0);
  assert.match(JSON.stringify(tree.toJSON()), /cannot verify safe parking/);
  await act(async () =>
    tree.root
      .findAllByType("button")
      .find((n) => n.props.children === "I am safely and legally parked")!
      .props.onClick(),
  );
  assert.equal(files().length, 2);
  assert.ok(files().every((n) => n.props.hidden && !n.props.disabled));
  assert.equal(
    tree.root.findAllByType("input").filter((n) => n.props.type === "checkbox").length,
    0,
  );
  assert.equal(files()[1].props.capture, "environment");
  await act(async () => listener("SIGNED_OUT", null));
  assert.equal(files().length, 0);
  await act(async () => tree.unmount());
});

test("saved plans and manual sources cannot enter new postcard creation", async () => {
  allowed = true;
  user = "owner";
  enabled = true;
  for (const source of ["saved", "manual"] as const) {
    const tree = await create(source);
    assert.equal(tree.root.findAllByType("input").length, 0);
    assert.equal(
      tree.root
        .findAllByType("button")
        .some((b) => b.props.children === "I am safely and legally parked"),
      false,
    );
    await act(async () => tree.unmount());
  }
});
