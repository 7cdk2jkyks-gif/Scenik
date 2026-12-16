import { test, mock } from "bun:test";
import assert from "node:assert/strict";
let native = true;
let nativeCalls = 0;
let webCalls = 0;
let fail = false;
mock.module("./journey-image-native", () => ({
  canShareJourneyNatively: () => native,
  shareJourneyNatively: async (file: File) => {
    assert.equal(file.type, "image/png");
    nativeCalls++;
    if (fail) throw Error("IMAGE_SHARE_UNAVAILABLE");
    return { completed: false };
  },
}));
const { shareJourneyFile } = await import("./journey-share-native");
test("original native bridge preserves cancellation and does not retry failed sharing", async () => {
  const file = new File(["pixels"], "scenik.png", { type: "image/png" });
  await shareJourneyFile(file);
  assert.equal(nativeCalls, 1);
  fail = true;
  await assert.rejects(shareJourneyFile(file), /IMAGE_SHARE_UNAVAILABLE/);
  assert.equal(nativeCalls, 2);
  assert.equal(webCalls, 0);
});
test("web sharing checks exact file support and fails closed when unavailable", async () => {
  native = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const file = new File(["pixels"], "scenik.png", { type: "image/png" });
  let supported = true;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      canShare: ({ files }: { files: File[] }) => files[0] === file && supported,
      share: async () => {
        webCalls++;
      },
    },
  });
  try {
    await shareJourneyFile(file);
    assert.equal(webCalls, 1);
    supported = false;
    await assert.rejects(shareJourneyFile(file), /IMAGE_SHARE_UNAVAILABLE/);
    assert.equal(webCalls, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});
