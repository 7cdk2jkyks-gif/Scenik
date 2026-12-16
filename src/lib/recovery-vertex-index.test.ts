import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecoveryVertexIndex, createRecoveryWorkBudget } from "./recovery-vertex-index";
import { haversineDistanceMeters as distance, type LatLng } from "./scenic-waypoint";

test("indexed support matches exact linear lookup at boundaries, poles and longitude wrap", () => {
  for (const center of [
    { lat: 0, lng: 0 },
    { lat: 51, lng: -4 },
    { lat: 89.9999, lng: 179.9999 },
    { lat: 0, lng: 179.9999 },
  ]) {
    const vertices: LatLng[] = [];
    for (let i = -8; i <= 8; i++)
      for (let j = -8; j <= 8; j++) {
        const lat = Math.min(90, Math.max(-90, center.lat + i * 0.0001));
        const lng = ((center.lng + j * 0.0001 + 540) % 360) - 180;
        vertices.push({ lat, lng });
      }
    vertices.push({ ...center }, { ...center });
    const index = createRecoveryVertexIndex(vertices, createRecoveryWorkBudget());
    assert.ok(index);
    for (const query of [center, ...vertices.filter((_, i) => i % 17 === 0)]) {
      for (const [first, end] of [
        [0, vertices.length],
        [10, 50],
      ]) {
        let expected = { index: -1, metres: Infinity };
        for (let i = first; i < end; i++) {
          const d = distance(query, vertices[i]);
          if (d <= 50 && d < expected.metres) expected = { index: i, metres: d };
        }
        assert.deepEqual(index.nearest(query, first, end), expected);
      }
    }
  }
  const center = { lat: 0, lng: 0 };
  const vertices = [49.999, 50, 50.001].map((m) => ({
    lat: ((m / 6371000) * 180) / Math.PI,
    lng: 0,
  }));
  const index = createRecoveryVertexIndex(vertices, createRecoveryWorkBudget());
  assert.ok(index);
  assert.equal(index.nearest(center, 2)?.index, -1);
  assert.equal(index.nearest(center, 0, 1)?.metres, distance(center, vertices[0]));
});

test("250000 shared work units fail closed during indexing and dense lookup", () => {
  const budget = createRecoveryWorkBudget();
  for (let i = 0; i < 250000; i++) assert.equal(budget.consume(), true);
  assert.equal(budget.consume(), false);
  assert.equal(createRecoveryVertexIndex([{ lat: 0, lng: 0 }], budget), null);
  const dense = createRecoveryVertexIndex(
    Array(249980).fill({ lat: 0, lng: 0 }),
    createRecoveryWorkBudget(),
  );
  assert.ok(dense);
  assert.equal(dense.nearest({ lat: 0, lng: 0 }), null);
});
