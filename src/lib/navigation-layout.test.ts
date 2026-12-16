import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { mock } from "bun:test";

// Exercise slot ownership and the existing End/dismiss handlers without a portal or providers.
test("map-first dialog keeps an accessible title, safe areas and explicit End", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mock.module("@/components/ui/dialog", () => ({
    Dialog: (props: object) => React.createElement("dialog-root", props),
    DialogContent: (props: object) => React.createElement("dialog-content", props),
    DialogTitle: (props: object) => React.createElement("h2", props),
  }));
  let ended = 0;
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  try {
    const { ActiveNavigationDialog } = await import("../components/ActiveNavigationDialog");
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(ActiveNavigationDialog, {
          open: true,
          title: "Long accessible journey title",
          onEnd: () => ended++,
          guidance: React.createElement("p", null, "At the roundabout take the third exit"),
          information: React.createElement(
            "details",
            null,
            React.createElement("summary", null, "Discovery"),
            "Contextual detail",
          ),
          children: React.createElement("div", { "data-map": true }),
        }),
      );
    });
    const root = renderer!.root;
    assert.equal(
      root.findByType("h2").children.join(""),
      "Navigate: Long accessible journey title",
    );
    const content = root.findByType("dialog-content" as React.ElementType);
    assert.equal(content.props.showCloseButton, false);
    assert.equal(content.props.style.padding, 0);
    const surface = root.findByProps({ className: "active-navigation-surface" });
    assert.equal(surface.findByProps({ "data-map": true }).parent, surface);
    const button = root.findByProps({ "aria-label": "End navigation" });
    assert.match(button.props.className, /min-h-11 min-w-11/);
    await act(async () => button.props.onClick());
    assert.equal(ended, 1);
    root.findByType("dialog-root" as React.ElementType).props.onOpenChange(false);
    assert.equal(ended, 2);
    assert.equal(root.findByType("details").props.open, undefined);
  } finally {
    await act(async () => renderer?.unmount());
    mock.restore();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  }
});

test("navigation overlays reserve the lower map and flow without fixed pixel heights", () => {
  const css = readFileSync("src/styles.css", "utf8").split(
    "/* Scoped to the full-screen navigation dialog;",
  )[1];
  assert.ok(css);
  assert.match(css, /max-block-size: 45%/);
  assert.match(css, /overflow-y: auto/);
  assert.match(css, /inset-inline-end: calc\(env\(safe-area-inset-right\) \+ 6rem\)/);
  assert.match(css, /inset-block-end: calc\(env\(safe-area-inset-bottom\) \+ 3rem\)/);
  assert.match(css, /orientation: landscape/);
  assert.match(css, /inline-size: min\(45%, 28rem\)/);
  assert.doesNotMatch(css, /(?:height|block-size):\s*\d+px|touch-action|position:\s*fixed/);
  const plan = readFileSync("src/routes/_authenticated/plan.tsx", "utf8")
    .split("<ActiveNavigationDialog")[1]
    .split("</ActiveNavigationDialog>")[0];
  assert.match(plan, /<NavigationDiscovery/);
  assert.match(plan, /aria-label="Traffic overlay"/);
  assert.match(plan, /aria-pressed=\{showTraffic\}/);
  assert.match(plan, /Traffic \{showTraffic \? "ON" : "OFF"\}/);
  assert.match(plan, /border-primary bg-primary text-primary-foreground/);
  assert.match(
    css.split(".active-navigation-end {")[1].split("}")[0],
    /safe-area-inset-right\) \+ 1rem/,
  );
  assert.match(plan, /footer=\{/);
  assert.doesNotMatch(plan, /absolute bottom-4|absolute left-4/);
  assert.match(plan, /minimumFixTimestamp=\{minimumFixTimestamp\}/);
  assert.match(plan, /onOffRoute=\{onOffRoute\}/);
});
