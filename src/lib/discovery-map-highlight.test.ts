import { test } from "node:test";
import assert from "node:assert/strict";
import { highlightDiscovery } from "./discovery-map-highlight";

test("highlight uses the existing map, labels the place and cleans up only its marker", () => {
  const calls: unknown[] = [];
  const map = { panTo: (p: unknown) => calls.push(p), setZoom: (z: number) => calls.push(z) };
  let markerOptions: Record<string, unknown> = {};
  const clear = highlightDiscovery(
    map,
    (options) => {
      markerOptions = options;
      return { setMap: (value) => calls.push(value) };
    },
    { lat: 50, lng: -4, name: "River Park" },
    false,
    false,
  );
  assert.equal(markerOptions.map, map);
  assert.equal(markerOptions.title, "River Park");
  assert.equal(markerOptions.label, "★");
  assert.deepEqual(calls, [{ lat: 50, lng: -4 }, 16]);
  clear?.();
  assert.equal(calls.at(-1), null);
});

test("navigation, offline and invalid locations never move the camera or make a marker", () => {
  const forbidden = () => {
    throw new Error("Unexpected map operation");
  };
  const map = { panTo: forbidden, setZoom: forbidden };
  const place = { lat: 50, lng: -4, name: "River Park" };
  assert.equal(highlightDiscovery(map, forbidden, place, true, false), undefined);
  assert.equal(highlightDiscovery(map, forbidden, place, false, true), undefined);
  assert.equal(highlightDiscovery(map, forbidden, { ...place, lat: NaN }, false, false), undefined);
  assert.equal(highlightDiscovery(map, forbidden, { ...place, lng: 181 }, false, false), undefined);
  assert.equal(highlightDiscovery(map, forbidden, null, false, false), undefined);
});
