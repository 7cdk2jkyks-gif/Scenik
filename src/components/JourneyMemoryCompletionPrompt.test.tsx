import { test } from "bun:test";
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { JourneyMemoryCompletionPrompt } from "./JourneyMemoryCompletionPrompt";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
test("optional completion prompt dismisses without creating or hiding save/arrival", async () => {
  let created = 0;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <div>
        <p>Arrived</p>
        <button>Save Journey</button>
        <JourneyMemoryCompletionPrompt onCreate={() => created++} />
      </div>,
    );
  });
  await act(async () =>
    tree.root
      .findAllByType("button")
      .find((b) => b.props.children === "Not now")!
      .props.onClick(),
  );
  assert.equal(created, 0);
  assert.match(JSON.stringify(tree.toJSON()), /Arrived/);
  assert.match(JSON.stringify(tree.toJSON()), /Save Journey/);
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /Create your Journey Memory/);
  await act(async () => tree.unmount());
});
