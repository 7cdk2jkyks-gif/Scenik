import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  drawJourneyImage,
  prepareJourneyImage,
  journeyImageFile,
  supportsImageShare,
} from "./journey-image";

function encode(points: Array<[number, number]>) {
  let last = [0, 0];
  let encoded = "";
  for (const point of points) {
    const current = point.map((n) => Math.round(n * 1e5));
    for (let i = 0; i < 2; i++) {
      let value = current[i] - last[i];
      value = value < 0 ? ~(value << 1) : value << 1;
      while (value >= 0x20) {
        encoded += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
        value >>= 5;
      }
      encoded += String.fromCharCode(value + 63);
    }
    last = current;
  }
  return encoded;
}
const route = (points: Array<[number, number]>) => ({
  encodedPolyline: encode(points),
  distanceMeters: 2226.4,
  durationSeconds: 600,
  scenicScore: 72,
});
const input = route(Array.from({ length: 21 }, (_, i) => [51 + i * 0.001, -1]));

test("loaded geometry removes at least 500 metres at each end and exports no private metadata", () => {
  const data = prepareJourneyImage({
    ...input,
    title: "PRIVATE ADDRESS",
    discoveries: [{ name: "PRIVATE PLACE" }],
  } as typeof input);
  assert.equal(data.segments.length, 10);
  assert.ok(data.segments.flat().every((p) => Math.abs(p.x) <= 0.5 && Math.abs(p.y) <= 0.5));
  assert.deepEqual(Object.keys(data).sort(), [
    "distanceLabel",
    "durationLabel",
    "score",
    "segments",
  ]);
  assert.ok(!JSON.stringify(data).includes("PRIVATE"));
  assert.equal(
    input.encodedPolyline,
    encode(Array.from({ length: 21 }, (_, i) => [51 + i * 0.001, -1])),
  );
});

test("short, missing and malformed geometry is hidden rather than fabricated", () => {
  for (const encodedPolyline of [
    "",
    "_",
    "\\",
    encode([
      [51, -1],
      [51.001, -1],
      [51.002, -1],
    ]),
  ]) {
    assert.deepEqual(prepareJourneyImage({ ...input, encodedPolyline }).segments, []);
  }
});

test("a middle segment crossing the start privacy zone is omitted, without joining across the gap", () => {
  const data = prepareJourneyImage(
    route([
      [0, 0],
      [0, 0.012],
      [0, 0.02],
      [0, -0.02],
      [0.02, -0.02],
      [0.03, -0.02],
      [0.05, -0.02],
    ]),
  );
  // The long .02 -> -.02 crossing is removed even though it is away from the route's ends.
  assert.equal(data.segments.length, 3);
  assert.ok(!data.segments.some(([a, b]) => a.y === b.y && Math.abs(a.x - b.x) > 0.3));
});

test("invalid metrics are omitted", () => {
  const data = prepareJourneyImage({
    ...input,
    distanceMeters: NaN,
    durationSeconds: -1,
    scenicScore: 101,
  });
  assert.equal(data.distanceLabel, null);
  assert.equal(data.durationLabel, null);
  assert.equal(data.score, null);
});

test("both canvas formats are 1080x1920 and label estimates, with no visited claims", () => {
  for (const format of ["route", "postcard"] as const) {
    const texts: string[] = [];
    const ctx = new Proxy(
      { fillText: (text: string) => texts.push(text) },
      {
        get(target, key) {
          return key in target ? target[key as keyof typeof target] : () => {};
        },
        set() {
          return true;
        },
      },
    );
    const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
    drawJourneyImage(canvas, prepareJourneyImage(input), format);
    assert.equal(canvas.width, 1080);
    assert.equal(canvas.height, 1920);
    assert.ok(texts.includes("Route estimates · not measured travel"));
    assert.ok(texts.includes("Route data: Google Maps"));
    assert.ok(!texts.some((t) => /visited|PRIVATE ADDRESS|PRIVATE PLACE|discovered/.test(t)));
    if (format === "route")
      assert.ok(texts.includes("Route illustration, not a recorded driving track"));
  }
});

test("PNG export produces a generic file and handles canvas failure visibly", async () => {
  const canvas = {
    toBlob: (cb: BlobCallback, type: string) => {
      assert.equal(type, "image/png");
      cb(new Blob(["pixels"], { type }));
    },
  } as HTMLCanvasElement;
  const file = await journeyImageFile(canvas, "route");
  assert.equal(file.type, "image/png");
  assert.equal(file.name, "scenik-route.png");
  await assert.rejects(
    journeyImageFile({ toBlob: (cb: BlobCallback) => cb(null) } as HTMLCanvasElement, "postcard"),
    /Couldn't create/,
  );
});

test("native file sharing is enabled only when the exact PNG can be shared", () => {
  const file = new File(["pixels"], "scenik-route.png", { type: "image/png" });
  assert.equal(supportsImageShare(file, {} as Navigator), false);
  assert.equal(supportsImageShare(file, { share: async () => {}, canShare: () => false }), false);
  assert.equal(
    supportsImageShare(file, {
      share: async () => {},
      canShare: () => {
        throw new Error("unsupported");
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
