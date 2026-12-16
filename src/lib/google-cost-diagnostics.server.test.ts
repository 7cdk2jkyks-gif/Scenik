import assert from "node:assert/strict";
import { test } from "node:test";
import { recordGoogleSubmission, withGoogleCostAttempt } from "./google-cost-diagnostics.server";
const request = (body = "private coordinates and address", mask = "fields") => ({
  body,
  headers: { "X-Goog-FieldMask": mask },
});
test("counts submissions, exact duplicates and SKU estimates without sensitive output", async () => {
  const lines: string[] = [];
  const value = await withGoogleCostAttempt(
    "scenic-exploration",
    30,
    async () => {
      recordGoogleSubmission("computeRoutes", request());
      recordGoogleSubmission("nearbySearch", request());
      recordGoogleSubmission("nearbySearch", request());
      recordGoogleSubmission("nearbySearch", request("different"));
      recordGoogleSubmission("nearbySearch", request(undefined, "different-mask"));
      return 42;
    },
    (line) => lines.push(line),
  );
  assert.equal(value, 42);
  assert.equal(lines.length, 1);
  const summary = JSON.parse(lines[0]);
  assert.equal(summary.nearbySearchSubmissions, 4);
  assert.equal(summary.nearbySearchExactDuplicates, 1);
  assert.equal(summary.estimatedListPriceMicros, 150000);
  assert.equal(summary.outcome, "succeeded");
  assert.doesNotMatch(
    lines[0],
    /private|coordinates|address|fields|different|secret|digest|geometry/,
  );
});
test("failures and logger errors preserve original rejection; zero submissions stay zero", async () => {
  const error = new Error("sensitive provider error");
  const lines: string[] = [];
  await assert.rejects(
    withGoogleCostAttempt(
      "scenic-exploration",
      80,
      async () => {
        throw error;
      },
      (line) => lines.push(line),
    ),
    (e) => e === error,
  );
  assert.equal(JSON.parse(lines[0]).outcome, "failed");
  assert.equal(JSON.parse(lines[0]).estimatedListPriceMicros, 0);
  assert.doesNotMatch(lines[0], /sensitive/);
  assert.equal(
    await withGoogleCostAttempt(
      "fastest",
      0,
      async () => 1,
      () => {
        throw error;
      },
    ),
    1,
  );
});
test("concurrent attempts and out-of-scope calls remain isolated", async () => {
  const lines: string[] = [];
  recordGoogleSubmission("nearbySearch", request());
  await Promise.all(
    [30, 80].map((n) =>
      withGoogleCostAttempt(
        "scenic-exploration",
        n,
        async () => {
          recordGoogleSubmission("nearbySearch", request());
          await Promise.resolve();
          recordGoogleSubmission("nearbySearch", request());
        },
        (line) => lines.push(line),
      ),
    ),
  );
  for (const line of lines) {
    const s = JSON.parse(line);
    assert.equal(s.nearbySearchSubmissions, 2);
    assert.equal(s.nearbySearchExactDuplicates, 1);
  }
  assert.notEqual(JSON.parse(lines[0]).attemptId, JSON.parse(lines[1]).attemptId);
});
test("unique-key storage is bounded without reducing submission counts", async () => {
  let line = "";
  await withGoogleCostAttempt(
    "scenic-exploration",
    80,
    async () => {
      for (let i = 0; i < 300; i++) recordGoogleSubmission("nearbySearch", request(String(i)));
    },
    (value) => {
      line = value;
    },
  );
  assert.equal(JSON.parse(line).nearbySearchSubmissions, 300);
  assert.equal(JSON.parse(line).truncated, true);
  assert.ok(line.length < 1000);
});
test("actual adapters count dispatched failures, but not empty searches or missing configuration", async () => {
  const maps = await import("./google-maps.server");
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GOOGLE_MAPS_API_KEY;
  const originalInfo = console.info;
  const originalError = console.error;
  let calls = 0;
  const lines: string[] = [];
  try {
    console.info = () => {};
    console.error = () => {};
    globalThis.fetch = Object.assign(
      async () => {
        calls++;
        return new Response("{}", { status: 500 });
      },
      { preconnect: originalFetch.preconnect },
    );
    const input = { center: { lat: 1, lng: 2 }, radiusMeters: 900, includedTypes: ["park"] };
    await withGoogleCostAttempt(
      "scenic-exploration",
      30,
      async () => {
        delete process.env.GOOGLE_MAPS_API_KEY;
        await assert.rejects(maps.searchNearbyScenicPlaces(input));
        await maps.searchNearbyScenicPlaces({ ...input, includedTypes: [] });
        process.env.GOOGLE_MAPS_API_KEY = "fixture-not-a-key";
        await assert.rejects(maps.searchNearbyScenicPlaces(input));
        await assert.rejects(maps.searchNearbyScenicPlaces(input));
        await assert.rejects(
          maps.computeDirections({
            origin: input.center,
            destination: input.center,
            waypoints: [],
          }),
        );
      },
      (line) => lines.push(line),
    );
    const s = JSON.parse(lines[0]);
    assert.equal(calls, 3);
    assert.equal(s.computeRoutesSubmissions, 1);
    assert.equal(s.nearbySearchSubmissions, 2);
    assert.equal(s.nearbySearchExactDuplicates, 1);
  } finally {
    globalThis.fetch = originalFetch;
    console.info = originalInfo;
    console.error = originalError;
    if (originalKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = originalKey;
  }
});

test("partial failed attempts retain spend; late work cannot mutate a closed summary", async () => {
  let release!: () => void;
  let late!: Promise<void>;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const lines: string[] = [];
  await assert.rejects(
    withGoogleCostAttempt(
      "scenic-exploration",
      80,
      async () => {
        recordGoogleSubmission("computeRoutes", request());
        late = gate.then(() => recordGoogleSubmission("nearbySearch", request()));
        throw new Error("failed scenic quality");
      },
      (line) => lines.push(line),
    ),
  );
  release();
  await late;
  assert.equal(lines.length, 1);
  const summary = JSON.parse(lines[0]);
  assert.equal(summary.outcome, "failed");
  assert.equal(summary.estimatedListPriceMicros, 10000);
  assert.equal(summary.nearbySearchSubmissions, 0);
});
