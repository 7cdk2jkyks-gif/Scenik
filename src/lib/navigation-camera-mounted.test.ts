import assert from "node:assert/strict";
import { test } from "node:test";
import { mock } from "bun:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";

test("accepted on-route camera and marker share one position; rejected fixes move neither; status is outside map", async () => {
  let now = 10000;
  let update!: PositionCallback;
  const centers: object[] = [];
  const positions: object[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const saved = new Map(
    ["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT"].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  const originalNow = Date.now;
  class MapStub {
    setCenter(p: object) {
      centers.push(p);
    }
    setZoom() {}
    getHeading() {
      return 0;
    }
    setHeading() {}
    addListener() {
      return { remove() {} };
    }
  }
  class MarkerStub {
    constructor(options: { zIndex?: number; position: object }) {
      if (options.zIndex === 9999) positions.push(options.position);
    }
    setPosition(p: object) {
      positions.push(p);
    }
    setMap() {}
    setIcon() {}
    setTitle() {}
  }
  class CircleStub {
    setMap() {}
    setCenter() {}
    setRadius() {}
  }
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {
      google: {
        maps: {
          Map: MapStub,
          LatLngBounds: class {
            extend() {}
          },
          geometry: {
            encoding: {
              decodePath: () => [
                { lat: () => 0, lng: () => 0 },
                { lat: () => 0, lng: () => 0.001 },
              ],
            },
          },
          Polyline: class {
            setMap() {}
            setPath() {}
          },
          InfoWindow: class {
            close() {}
          },
          event: { removeListener() {} },
          Marker: MarkerStub,
          Circle: CircleStub,
          SymbolPath: { CIRCLE: 0 },
        },
      },
    }),
    document: doc,
    navigator: {},
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  Date.now = () => now;
  mock.module("@/lib/google-maps-loader", () => ({ loadGoogleMaps: async () => {} }));
  mock.module("@/lib/location-authority", () => ({
    nativeLocationGranted: async () => false,
    getLocationAuthority: async () => ({
      watchPosition: (cb: PositionCallback) => {
        update = cb;
        return 1;
      },
      getCurrentPosition() {},
      clearWatch() {},
    }),
  }));
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  try {
    const { ScenicMap } = await import("../components/ScenicMap");
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(ScenicMap, {
          points: [{ lat: 0, lng: 0.001, kind: "end" }],
          encodedPolyline: "???gE",
          navMode: true,
          showUserLocation: true,
        }),
        { createNodeMock: () => ({}) },
      );
    });
    const fix = (accuracy: number) =>
      ({
        timestamp: now,
        coords: { latitude: 0.00005, longitude: 0.0002, accuracy, heading: 90, speed: 2 },
      }) as GeolocationPosition;
    await act(async () => update(fix(5)));
    assert.ok(centers.length > 0);
    assert.deepEqual(centers.at(-1), positions.at(-1));
    assert.equal((positions.at(-1) as { lat: number }).lat, 0); // On-route snap, not off-road raw latitude.
    const count = centers.length;
    now += 1000;
    await act(async () => update(fix(200)));
    assert.equal(centers.length, count);
    const status = renderer!.root.findByProps({ role: "status" });
    assert.ok(!String(status.parent?.props.className).includes("absolute"));
    assert.ok(!String(status.parent?.props.className).includes("bottom-"));
  } catch (error) {
    if (error instanceof AggregateError)
      throw new Error(error.errors.map((e) => String(e?.stack ?? e)).join("\n"));
    throw error;
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    Date.now = originalNow;
    for (const [k, v] of saved) {
      if (v) Object.defineProperty(globalThis, k, v);
      else Reflect.deleteProperty(globalThis, k);
    }
    mock.restore();
  }
});
