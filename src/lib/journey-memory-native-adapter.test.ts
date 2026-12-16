import { test } from "bun:test";
import assert from "node:assert/strict";
import { shareJourneyNatively, canShareJourneyNatively } from "./journey-image-native";

test("native export denies invalid files before reading or sending", async () => {
  let calls = 0;
  const send = async () => {
    calls++;
    return { completed: true };
  };
  for (const file of [
    new File(["x"], "secret.txt", { type: "text/plain" }),
    new File([], "x.png", { type: "image/png" }),
    new File([new Uint8Array(8_000_001)], "x.png", { type: "image/png" }),
  ]) {
    await assert.rejects(shareJourneyNatively(file, send), /IMAGE_SHARE_INVALID/);
  }
  assert.equal(calls, 0);
  assert.equal(canShareJourneyNatively(), false);
});

test("native adapter passes only image bytes, treats cancellation quietly and surfaces failures", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
  class Reader {
    result = "data:image/png;base64,cGl4ZWxz";
    onload: (() => void) | null = null;
    readAsDataURL() {
      this.onload?.();
    }
  }
  Object.defineProperty(globalThis, "FileReader", { configurable: true, value: Reader });
  try {
    const file = new File(["pixels"], "private-name.png", { type: "image/png" });
    assert.deepEqual(
      await shareJourneyNatively(file, async (input) => {
        assert.deepEqual(input, { png: "cGl4ZWxz" });
        return { completed: false };
      }),
      { completed: false },
    );
    await assert.rejects(
      shareJourneyNatively(file, async () => {
        throw new Error("IMAGE_SHARE_UNAVAILABLE");
      }),
      /IMAGE_SHARE_UNAVAILABLE/,
    );
  } finally {
    if (previous) Object.defineProperty(globalThis, "FileReader", previous);
    else Reflect.deleteProperty(globalThis, "FileReader");
  }
});
