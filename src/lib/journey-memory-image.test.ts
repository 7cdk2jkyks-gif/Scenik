import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  drawJourneyImage,
  prepareJourneyImage,
  journeyImageFile,
  supportsImageShare,
} from "./journey-memory-image";

Object.assign(globalThis, {
  Path2D: class {
    constructor(_path: string) {}
  },
});
function fixture() {
  const texts: string[] = [];
  const ctx = new Proxy(
    {
      fillText: (text: string) => texts.push(text),
      measureText: (text: string) => ({ width: text.length * 12 }),
    },
    {
      get(target, key) {
        return key in target ? target[key as keyof typeof target] : () => {};
      },
      set() {
        return true;
      },
    },
  );
  return {
    texts,
    canvas: { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement,
  };
}
test("export boundary discards private metadata and all Google content", () => {
  const input = {
    scenicScore: 72,
    source: "saved" as const,
    title: "PRIVATE",
    start_address: "PRIVATE",
    encodedPolyline: "PRIVATE",
    distanceMeters: 1234,
    durationSeconds: 600,
    discoveries: ["PRIVATE"],
    lat: 51,
    lng: -1,
  };
  assert.deepEqual(prepareJourneyImage(input), { score: 72, source: "saved" });
  assert.equal(input.encodedPolyline, "PRIVATE");
  for (const scenicScore of [NaN, Infinity, -1, 101])
    assert.equal(prepareJourneyImage({ scenicScore, source: "completed" }).score, null);
});
test("photo portrait automatically includes only available canonical truthful details", () => {
  const { canvas, texts } = fixture();
  const photo = { naturalWidth: 2000, naturalHeight: 1000 } as HTMLImageElement;
  drawJourneyImage(canvas, { score: 72, source: "saved", mood: "peaceful" }, photo);
  assert.equal(canvas.width, 1080);
  assert.equal(canvas.height, 1920);
  assert.ok(texts.some((s) => s.includes("72")));
  assert.ok(texts.includes("Peaceful"));
  assert.ok(!texts.some((s) => /Google|PRIVATE| min/.test(s)));
  texts.length = 0;
  drawJourneyImage(
    canvas,
    { score: 72, source: "completed", mood: "peaceful", navigationSeconds: 600 },
    photo,
    true,
  );
  assert.deepEqual(texts, [
    "Scenik",
    "Scenic Score",
    "72 / 100",
    "Time",
    "10 min",
    "Mood",
    "Peaceful",
    "Scenik",
  ]);
  texts.length = 0;
  drawJourneyImage(canvas, { score: null, source: "saved" }, photo, true);
  assert.ok(!texts.some((s) => /score| min/.test(s)));
});
test("PNG uses generic format/size filenames and reports encoding failure", async () => {
  const canvas = {
    toBlob: (cb: BlobCallback, type: string) => cb(new Blob(["pixels"], { type })),
  } as HTMLCanvasElement;
  const file = await journeyImageFile(canvas);
  assert.equal(file.name, "scenik-postcard.png");
  assert.equal(file.type, "image/png");
  await assert.rejects(
    journeyImageFile({ toBlob: (cb: BlobCallback) => cb(null) } as HTMLCanvasElement),
    /Couldn't create/,
  );
});
test("web fallback is offered when exact PNG sharing is unavailable", () => {
  const file = new File(["pixels"], "test.png");
  assert.equal(supportsImageShare(file, {} as Navigator), false);
  assert.equal(supportsImageShare(file, { share: async () => {}, canShare: () => false }), false);
  assert.equal(
    supportsImageShare(file, {
      share: async () => {},
      canShare: () => {
        throw Error();
      },
    }),
    false,
  );
  assert.equal(
    supportsImageShare(file, {
      share: async () => {},
      canShare: (data) => {
        assert.deepEqual(data?.files, [file]);
        return true;
      },
    }),
    true,
  );
});

test("manual postcards omit invented metrics and free-text theme content", () => {
  const { canvas, texts } = fixture();
  drawJourneyImage(canvas, { source: "manual", score: null }, {
    naturalWidth: 100,
    naturalHeight: 100,
  } as HTMLImageElement);
  assert.ok(!texts.some((s) => /Score| min|SAVED JOURNEYS/.test(s)));
  assert.ok(texts.includes("Scenik"));
  assert.deepEqual(
    prepareJourneyImage({ source: "saved", scenicScore: 70, theme: "Coastal, PRIVATE ADDRESS" }),
    { source: "saved", score: 70, theme: "coastal" },
  );
});

test("prepared multi-theme and mood details survive rendering without provider labels", () => {
  const { canvas, texts } = fixture();
  const data = prepareJourneyImage({
    source: "saved",
    scenicScore: 80,
    theme: "Coastal, Forest",
    mood: "Peaceful, Curious",
  });
  drawJourneyImage(canvas, data, { naturalWidth: 100, naturalHeight: 100 } as HTMLImageElement);
  assert.ok(texts.includes("Coastal · Forest"));
  assert.ok(texts.includes("Peaceful · Curious"));
});

test("four tiles retain required order and missing values have no labels or placeholders", () => {
  const { canvas, texts } = fixture();
  const photo = { naturalWidth: 2400, naturalHeight: 1000 } as HTMLImageElement;
  drawJourneyImage(
    canvas,
    { source: "completed", score: 82, navigationSeconds: 1260, mood: "peaceful", theme: "coastal" },
    photo,
  );
  assert.deepEqual(texts, [
    "Scenik",
    "Scenic Score",
    "82 / 100",
    "Time",
    "21 min",
    "Mood",
    "Peaceful",
    "Theme",
    "Coastal",
    "Scenik",
  ]);
  texts.length = 0;
  drawJourneyImage(canvas, { source: "saved", score: null, theme: "mountain" }, photo);
  assert.deepEqual(texts, ["Scenik", "Theme", "Mountain", "Scenik"]);
  texts.length = 0;
  drawJourneyImage(canvas, { source: "manual", score: null }, photo);
  assert.deepEqual(texts, ["Scenik", "Scenik"]);
});

test("synthetic acceptance exports retain a visible label without changing ordinary postcards", () => {
  const ordinary = fixture();
  const data = prepareJourneyImage({
    source: "completed",
    scenicScore: 82,
    navigationSeconds: 120,
  });
  drawJourneyImage(ordinary.canvas, data, { width: 1080, height: 1920 } as HTMLImageElement);
  assert.ok(!ordinary.texts.some((text) => text.includes("SYNTHETIC")));
  const synthetic = fixture();
  drawJourneyImage(
    synthetic.canvas,
    prepareJourneyImage({ source: "completed", scenicScore: 82, synthetic: true }),
    { width: 1080, height: 1920 } as HTMLImageElement,
  );
  assert.ok(synthetic.texts.includes("SYNTHETIC TEST — NOT A REAL JOURNEY"));
});
