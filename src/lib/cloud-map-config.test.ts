import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const map = read("../components/ScenicMap.tsx");
const options = map.slice(map.indexOf("new g.maps.Map("), map.indexOf("mapRef.current = map"));

test("shared vector map uses the Scenik cloud Map ID without legacy inline styles", () => {
  expect(options).toContain('mapId: "c56890f211e11a3c8a731e1a"');
  expect(options).toContain('renderingType: "VECTOR"');
  expect(options).not.toMatch(/\bstyles\s*:/);
  expect(options).not.toContain("stylers");
});

test("cloud style preserves camera interaction and existing route/location rendering", () => {
  expect(options).toContain('gestureHandling: "greedy"');
  expect(options).toContain("headingInteractionEnabled: true");
  expect(options).toContain("zoom: navModeRef.current ? 17 : 8");
  expect(map).toContain("new g.maps.Polyline");
  expect(map).toContain("startNavigationLocation");
  expect(map).toContain("recordMarkerDiagnostic");
  expect(map).toContain("loadGoogleMaps()");
});

test("journey preview, community and active navigation share the styled map", () => {
  expect(read("../routes/_authenticated/plan.tsx")).toContain("<ScenicMap");
  expect(read("../routes/_authenticated/plan.tsx")).toContain("<ActiveNavigationMap");
  expect(read("../routes/community.$id.tsx")).toContain("<ScenicMap");
  expect(read("../components/ActiveNavigationMap.tsx")).toContain(
    "<ScenicMap {...mapProps} navMode showUserLocation",
  );
});
