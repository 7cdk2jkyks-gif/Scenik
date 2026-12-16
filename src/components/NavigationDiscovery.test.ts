import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { NavigationDiscovery } from "./NavigationDiscovery";
import type { RouteProgress } from "./ScenicMap";
const events = [
  {
    fraction: 0.5,
    passMargin: 0.002,
    event: {
      name: "Verified garden",
      category: "Garden",
      description: "Garden along the route",
      atSeconds: 100,
    },
  },
];

test("automatic visual card expires, reopens accessibly and yields to manoeuvres", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  let progress: RouteProgress | null = null;
  let imminent = false;
  const render = () =>
    React.createElement(NavigationDiscovery, {
      events,
      progress,
      elapsedSeconds: 50,
      manoeuvreImminent: imminent,
    });
  try {
    await act(async () => {
      renderer = TestRenderer.create(render());
    });
    const button = () => renderer!.root.findByType("button");
    assert.equal(button().props["aria-expanded"], true);
    await act(async () => t.mock.timers.tick(8001));
    assert.equal(button().props["aria-expanded"], false);
    await act(async () => button().props.onClick());
    assert.equal(button().props["aria-expanded"], true);
    await act(async () => button().props.onClick());
    progress = {
      onRoute: true,
      percent: 40,
      timestamp: Date.now(),
      remainingMeters: 600,
      remainingSeconds: 60,
      distanceFromRouteMeters: 0,
    };
    await act(async () => renderer!.update(render()));
    assert.equal(button().props["aria-expanded"], true);
    imminent = true;
    await act(async () => renderer!.update(render()));
    assert.equal(button().props["aria-expanded"], false);
    imminent = false;
    progress = null;
    await act(async () => renderer!.update(render()));
    assert.equal(button().props["aria-expanded"], false);
    await act(async () =>
      renderer!.update(
        React.createElement(NavigationDiscovery, {
          events: [],
          progress: null,
          elapsedSeconds: 0,
          manoeuvreImminent: false,
        }),
      ),
    );
    assert.equal(renderer!.toJSON(), null);
  } finally {
    await act(async () => renderer?.unmount());
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    t.mock.timers.reset();
  }
});

test("hidden start, approach and next windows wait for safe presentation without replay", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  const routeEvents = [
    events[0],
    {
      ...events[0],
      fraction: 0.9,
      event: { ...events[0].event, name: "Second garden", atSeconds: 200 },
    },
  ];
  let progress: RouteProgress | null = null;
  let imminent = true;
  let elapsed = 0;
  const render = () =>
    React.createElement(NavigationDiscovery, {
      events: routeEvents,
      progress,
      elapsedSeconds: elapsed,
      manoeuvreImminent: imminent,
    });
  const expanded = () => renderer!.root.findByType("button").props["aria-expanded"];
  const fix = (percent: number) => {
    progress = {
      onRoute: true,
      percent,
      timestamp: Date.now(),
      remainingMeters: 1000,
      remainingSeconds: 100,
      distanceFromRouteMeters: 0,
    };
  };
  try {
    await act(async () => {
      renderer = TestRenderer.create(render());
    });
    assert.equal(expanded(), false);
    await act(async () => t.mock.timers.tick(9000));
    imminent = false;
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), true, "first preview survives a hidden startup window");
    await act(async () => t.mock.timers.tick(8001));
    assert.equal(expanded(), false);
    imminent = true;
    elapsed = 50;
    fix(40);
    await act(async () => renderer!.update(render()));
    await act(async () => t.mock.timers.tick(9000));
    imminent = false;
    fix(41);
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), true, "approach appears after turn priority clears");
    await act(async () => t.mock.timers.tick(8001));
    fix(42);
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), false, "shown window does not replay on fresh GPS");
    imminent = true;
    elapsed = 110;
    fix(60);
    await act(async () => renderer!.update(render()));
    await act(async () => t.mock.timers.tick(9000));
    imminent = false;
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), false, "stale GPS cannot reveal a pending next card");
    fix(61);
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), true);
    assert.ok(JSON.stringify(renderer!.toJSON()).includes("Second garden"));
    await act(async () => renderer!.root.findByType("button").props.onClick());
    fix(62);
    await act(async () => renderer!.update(render()));
    assert.equal(expanded(), false, "dismiss stays dismissed");
  } finally {
    await act(async () => renderer?.unmount());
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    t.mock.timers.reset();
  }
});
