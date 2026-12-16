import assert from "node:assert/strict";
import { test } from "node:test";
import { mock } from "bun:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { createGuidanceValidity } from "./navigation-guidance-validity";

test("mounted map clears actual step/progress callbacks for rejection, error, expiry and background", async () => {
  let now = 10000;
  let success!: PositionCallback;
  let failure!: PositionErrorCallback;
  let scheduled: (() => void) | undefined;
  const originalNow = Date.now;
  const saved = new Map(
    ["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.assign(globalThis, {
    window: new EventTarget(),
    document: doc,
    navigator: {},
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  Date.now = () => now;
  mock.module("@/lib/google-maps-loader", () => ({
    loadGoogleMaps: () => {
      throw new Error("Offline fixture must not load Google");
    },
  }));
  mock.module("@/lib/location-authority", () => ({
    getLocationAuthority: async () => ({
      watchPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
        success = ok;
        failure = fail;
        return 1;
      },
      clearWatch: () => {},
      getCurrentPosition: () => {},
    }),
    nativeLocationGranted: async () => true,
  }));
  mock.module("@/lib/navigation-guidance-validity", () => ({
    createGuidanceValidity: (invalidate: () => void) =>
      createGuidanceValidity(invalidate, {
        now: () => now,
        schedule: (callback) => {
          scheduled = callback;
          return 1 as unknown as ReturnType<typeof setTimeout>;
        },
        clear: () => {
          scheduled = undefined;
        },
      }),
  }));
  let step: unknown = null;
  let progress: unknown = null;
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  const fix = (accuracy = 5, timestamp = now, lng = 0.0001) =>
    ({
      timestamp,
      coords: { latitude: 0, longitude: lng, accuracy, heading: 90, speed: 2 },
    }) as GeolocationPosition;
  try {
    const { ScenicMap } = await import("../components/ScenicMap");
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(ScenicMap, {
          points: [
            { lat: 0, lng: 0, kind: "start" },
            { lat: 0, lng: 0.001, kind: "end" },
          ],
          offline: true,
          navMode: true,
          minimumFixTimestamp: now,
          showUserLocation: true,
          encodedPolyline: "???gE",
          routeDistanceMeters: 111,
          routeDurationSeconds: 60,
          steps: [
            {
              distanceMeters: 55,
              durationSeconds: 10,
              maneuver: "DEPART",
              startLat: 0,
              startLng: 0,
            },
            {
              distanceMeters: 56,
              durationSeconds: 50,
              maneuver: "TURN_LEFT",
              startLat: 0,
              startLng: 0.0005,
            },
          ],
          onStepChange: (next) => {
            step = next;
          },
          onProgress: (next) => {
            progress = next;
          },
        }),
      );
    });
    const accepted = async () => {
      now += 1000;
      await act(async () => success(fix()));
      assert.ok(step);
      assert.ok(progress);
      const eta = (progress as { etaRemainingSeconds: number }).etaRemainingSeconds;
      assert.ok(eta > 57 && eta < 59);
    };
    const cleared = () => {
      assert.equal(step, null);
      assert.equal(progress, null);
    };
    await act(async () => success(fix(5, now - 1)));
    cleared(); // Cached pre-Resume GPS must not publish ETA or guidance.
    await accepted();
    await act(async () => success(fix(75)));
    cleared();
    await accepted();
    await act(async () => success(fix(5, now - 6000)));
    cleared();
    await accepted();
    await act(async () => {
      now += 1000;
      success(fix(5, now, 1));
    });
    cleared();
    await accepted();
    await act(async () => {
      now += 1000;
      const away = fix();
      success({ ...away, coords: { ...away.coords, latitude: 0.0004 } });
    });
    assert.equal((progress as { onRoute: boolean }).onRoute, false);
    assert.equal((progress as { etaRemainingSeconds: number | null }).etaRemainingSeconds, null);
    await accepted();
    await act(async () =>
      failure({ code: 2, POSITION_UNAVAILABLE: 2 } as GeolocationPositionError),
    );
    cleared();
    await accepted();
    await act(async () => {
      now += 5000;
      scheduled?.();
    });
    cleared();
    await accepted();
    await act(async () => {
      renderer!.update(
        React.createElement(ScenicMap, {
          ...(renderer!.root.props as React.ComponentProps<typeof ScenicMap>),
          routeDurationSeconds: 120,
        }),
      );
    });
    now += 1000;
    await act(async () => success(fix()));
    assert.ok((progress as { etaRemainingSeconds: number }).etaRemainingSeconds > 115);
    assert.ok((progress as { etaRemainingSeconds: number }).etaRemainingSeconds < 118);
    await act(async () => {
      doc.visibilityState = "hidden";
      doc.dispatchEvent(new Event("visibilitychange"));
    });
    cleared();
  } finally {
    await act(async () => renderer?.unmount());
    Date.now = originalNow;
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    mock.restore();
  }
});
