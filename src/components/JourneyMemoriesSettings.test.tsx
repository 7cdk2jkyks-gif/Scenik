import { test, mock } from "bun:test";
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let user = "owner",
  allowed = true,
  reads = 0,
  exports = 0;
let preferenceEnabled = true;
let readFailure = false;
let writeResult: boolean | undefined = undefined;
let waitForWrite: Promise<void> | undefined;
let empty = false,
  listReads = 0;
const deletions: { owner: string; id?: string }[] = [];
let confirmDelete = true;
let writes: { enabled: boolean; version: number }[] = [];
let listener: (_event: string, session: { user: { id: string } } | null) => void = () => {};
const authorize = async () => {
  reads++;
  if (!allowed) throw Error("denied");
  return { userId: user };
};
mock.module("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));
mock.module("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
mock.module("@/lib/journey-share.functions", () => ({ authorizeJourneyShare: authorize }));
mock.module("@/lib/journey-memories.functions", () => ({
  getMemoriesPreference: async () => {
    if (readFailure) throw Error("MEMORIES_UNAVAILABLE");
    return {
      ownerId: user,
      preference: { enabled: preferenceEnabled, version: 1 },
    };
  },
  setMemoriesPreference: async ({ data }: { data: { enabled: boolean; version: number } }) => {
    writes.push(data);
    if (data.enabled && !allowed) throw Error("SCENIK_SUBSCRIPTION_REQUIRED");
    await waitForWrite;
    return { ownerId: user, enabled: writeResult ?? data.enabled };
  },
}));
mock.module("@/lib/journey-memories-store", () => ({
  listMemories: async (owner: string) => {
    listReads++;
    return empty
      ? []
      : [{ id: "one", owner, postcard: new Blob(["image"]), createdAt: Date.now() }];
  },
  deleteMemories: async (owner: string, id?: string) => {
    deletions.push({ owner, id });
  },
}));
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
// Model controlled dialog state only; actual Radix focus/scroll behavior needs browser acceptance.
const DialogState = React.createContext({ open: false, onOpenChange: (_open: boolean) => {} });
mock.module("./ui/dialog", () => ({
  Dialog: ({
    open,
    onOpenChange,
    children,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    children: React.ReactNode;
  }) => <DialogState.Provider value={{ open, onOpenChange }}>{children}</DialogState.Provider>,
  DialogTrigger: ({ children }: { children: React.ReactElement<{ onClick?: () => void }> }) => {
    const state = React.useContext(DialogState);
    return React.cloneElement(children, { onClick: () => state.onOpenChange(true) });
  },
  DialogContent: ({ children }: { children: React.ReactNode }) => {
    const state = React.useContext(DialogState);
    return state.open ? (
      <div role="dialog">
        <button onClick={() => state.onOpenChange(false)}>Close</button>
        {children}
      </div>
    ) : null;
  },
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}));
Object.assign(globalThis, {
  window: { confirm: () => confirmDelete },
  document: { createElement: () => ({ click: () => exports++ }) },
});
const { JourneyMemoriesSettings } = await import("./JourneyMemoriesSettings");
async function create(enabled = true, page = true, noMemories = false) {
  readFailure = false;
  writeResult = undefined;
  waitForWrite = undefined;
  empty = noMemories;
  listReads = 0;
  deletions.length = 0;
  confirmDelete = true;
  preferenceEnabled = enabled;
  writes = [];
  user = "owner";
  allowed = true;
  reads = 0;
  exports = 0;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<JourneyMemoriesSettings page={page} />);
  });
  return tree;
}
const button = (tree: TestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType("button").find((n) => n.props.children === label)!;
async function click(tree: TestRenderer.ReactTestRenderer, label: string) {
  await act(async () => button(tree, label).props.onClick({ currentTarget: { focus() {} } }));
}
const confirmExport = "I am safely and legally parked — Export";
test("Settings has no creator or persistent checkbox; View needs no acknowledgment", async () => {
  const tree = await create();
  assert.equal(button(tree, "Create a photo postcard"), undefined);
  assert.equal(tree.root.findAllByType("input").length, 0);
  assert.equal(button(tree, "Disable Journey Memories").props.disabled, false);
  assert.equal(button(tree, "Delete").props.disabled, false);
  await click(tree, "View");
  assert.match(JSON.stringify(tree.toJSON()), /Viewing does not save or share/);
  assert.equal(button(tree, confirmExport), undefined);
  assert.equal(reads, 0);
  assert.equal(exports, 0);
  await click(tree, "Done");
  await click(tree, "Export");
  assert.equal(reads, 0);
  assert.equal(exports, 0);
  await click(tree, "Not now");
  assert.equal(exports, 0);
  await click(tree, "Export");
  await click(tree, confirmExport);
  assert.equal(reads, 1);
  assert.equal(exports, 1);
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
  await click(tree, "Export");
  assert.ok(button(tree, confirmExport));
  assert.equal(exports, 1);
  await act(async () => tree.unmount());
});
test("export confirmation cannot bypass fresh entitlement denial", async () => {
  const tree = await create();
  await click(tree, "Export");
  allowed = false;
  await click(tree, confirmExport);
  assert.equal(reads, 1);
  assert.equal(exports, 0);
  assert.match(JSON.stringify(tree.toJSON()), /active paid subscription/);
  await act(async () => tree.unmount());
});
test("account switch invalidates an open export confirmation and viewed memory", async () => {
  const tree = await create();
  await click(tree, "Export");
  const staleConfirm = button(tree, confirmExport).props.onClick;
  user = "other";
  await act(async () => listener("SIGNED_IN", { user: { id: user } }));
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
  await act(async () => staleConfirm());
  assert.equal(exports, 0);
  assert.equal(reads, 0);
  await click(tree, "View");
  user = "owner";
  await act(async () => listener("SIGNED_IN", { user: { id: user } }));
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
  await act(async () => tree.unmount());
});

test("Settings opt-in opens a sectioned dialog; dismissal does not enable", async () => {
  const tree = await create(false);
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
  await act(async () => button(tree, "Enable Journey Memories").props.onClick());
  assert.equal(writes.length, 0);
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 1);
  assert.match(JSON.stringify(tree.toJSON()), /Before you begin/);
  assert.equal(tree.root.findByProps({ role: "dialog" }).findAllByType("h3").length, 5);
  assert.deepEqual(
    tree.root.findAllByType("a").map((n) => n.props.href),
    ["/privacy#journey-memories", "/terms", "/privacy#journey-memories"],
  );
  assert.equal(tree.root.findByProps({ role: "region" }).props.tabIndex, 0);
  for (const dismiss of ["Not now", "Close"]) {
    await act(async () => button(tree, dismiss).props.onClick());
    assert.equal(writes.length, 0);
    assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
    await act(async () => button(tree, "Enable Journey Memories").props.onClick());
  }
  await act(async () => tree.unmount());
});
test("Agree & Enable records versioned preference, collapses agreement and preserves withdrawal", async () => {
  const tree = await create(false);
  await act(async () => button(tree, "Enable Journey Memories").props.onClick());
  await act(async () => button(tree, "Agree & Enable").props.onClick());
  assert.deepEqual(writes, [{ enabled: true, version: 1 }]);
  assert.equal(tree.root.findByProps({ role: "status" }).props.children, "Journey Memories: On");
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
  allowed = false;
  await act(async () => button(tree, "Disable Journey Memories").props.onClick());
  assert.deepEqual(writes[1], { enabled: false, version: 1 });
  assert.ok(button(tree, "Enable Journey Memories"));
  await act(async () => tree.unmount());
});
test("denied opt-in remains disabled and shows dialog feedback", async () => {
  const tree = await create(false);
  await act(async () => button(tree, "Enable Journey Memories").props.onClick());
  allowed = false;
  await act(async () => button(tree, "Agree & Enable").props.onClick());
  assert.equal(
    tree.root.findByProps({ role: "status" }).props.children,
    "Journey Memories: not confirmed",
  );
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 1);
  assert.match(JSON.stringify(tree.toJSON()), /server did not confirm an eligible Premium/);
  await act(async () => tree.unmount());
});

test("compact Settings card links to memories without reading photo storage", async () => {
  const tree = await create(true, false);
  assert.equal(listReads, 0);
  assert.equal(tree.root.findByProps({ role: "status" }).props.children, "Journey Memories: On");
  assert.equal(
    tree.root.findAllByType("a").find((n) => n.props.href === "/memories")?.props.children,
    "My Journey Memories",
  );
  assert.equal(button(tree, "View"), undefined);
  assert.equal(button(tree, "Export"), undefined);
  assert.equal(button(tree, "Delete"), undefined);
  assert.equal(tree.root.findAllByType("img").length, 0);
  await act(async () => tree.unmount());
});
test("memories page has a device-local empty state and no manual creator", async () => {
  const tree = await create(true, true, true);
  assert.match(JSON.stringify(tree.toJSON()), /No memories saved yet/);
  assert.match(JSON.stringify(tree.toJSON()), /this device only/);
  assert.equal(button(tree, "Create a photo postcard"), undefined);
  assert.equal(button(tree, "Delete all memories on this device").props.disabled, true);
  await act(async () => tree.unmount());
});
test("individual and all-memory deletion require confirmation and retain owner scope", async () => {
  const tree = await create();
  confirmDelete = false;
  await click(tree, "Delete");
  assert.equal(deletions.length, 0);
  confirmDelete = true;
  await click(tree, "Delete");
  await click(tree, "Delete all memories on this device");
  assert.deepEqual(deletions, [
    { owner: "owner", id: "one" },
    { owner: "owner", id: undefined },
  ]);
  await act(async () => tree.unmount());
});

test("On is shown only after the server confirms the requested write", async () => {
  const tree = await create(false, false);
  let resolve!: () => void;
  waitForWrite = new Promise<void>((done) => {
    resolve = done;
  });
  await click(tree, "Enable Journey Memories");
  let pending!: Promise<void>;
  await act(async () => {
    pending = button(tree, "Agree & Enable").props.onClick();
  });
  assert.equal(tree.root.findByProps({ role: "status" }).props.children, "Journey Memories: Off");
  await act(async () => {
    resolve();
    await pending;
  });
  assert.equal(tree.root.findByProps({ role: "status" }).props.children, "Journey Memories: On");
  await act(async () => tree.unmount());
});

test("contradictory write confirmation never displays On; status can be checked again", async () => {
  const tree = await create(false, false);
  writeResult = false;
  await click(tree, "Enable Journey Memories");
  await click(tree, "Agree & Enable");
  assert.equal(
    tree.root.findByProps({ role: "status" }).props.children,
    "Journey Memories: not confirmed",
  );
  await click(tree, "Not now");
  await click(tree, "Check status");
  assert.equal(tree.root.findByProps({ role: "status" }).props.children, "Journey Memories: Off");
  await act(async () => tree.unmount());
});

test("account switch and failed preference read remove previously confirmed On", async () => {
  const tree = await create(true, false);
  readFailure = true;
  user = "other";
  await act(async () => listener("SIGNED_IN", { user: { id: user } }));
  assert.equal(
    tree.root.findByProps({ role: "status" }).props.children,
    "Journey Memories: not confirmed",
  );
  assert.equal(button(tree, "Enable Journey Memories").props.disabled, true);
  assert.match(JSON.stringify(tree.toJSON()), /not confirmation of missing Premium/);
  await act(async () => tree.unmount());
});
