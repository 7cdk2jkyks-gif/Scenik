import { expect, test } from "bun:test";
import { installAppViewport } from "./app-viewport";
test("viewport follows usable dimensions and corrects outer document displacement while preserving internal scrolling", () => {
  const oldWindow = globalThis.window,
    oldDocument = globalThis.document;
  const events = new Map<string, () => void>(),
    values = new Map<string, string>();
  const visualViewport = {
    width: 393,
    height: 852,
    scale: 1,
    addEventListener: (k: string, f: () => void) => events.set(`visual:${k}`, f),
    removeEventListener: (k: string) => events.delete(`visual:${k}`),
  };
  const root = {
    clientWidth: 393,
    scrollLeft: 6,
    scrollTop: 120,
    style: {
      setProperty: (k: string, v: string) => values.set(k, v),
      removeProperty: (k: string) => values.delete(k),
    },
  };
  const body = { scrollLeft: 4, scrollTop: 90 };
  const planner = { scrollTop: 151, scrollHeight: 1901 };
  Object.assign(globalThis, {
    window: {
      visualViewport,
      innerHeight: 852,
      addEventListener: (k: string, f: () => void) => events.set(k, f),
      removeEventListener: (k: string) => events.delete(k),
    },
    document: {
      activeElement: { matches: () => true },
      getElementById: () => planner,
      documentElement: root,
      body,
      addEventListener: (k: string, f: () => void) => events.set(`document:${k}`, f),
      removeEventListener: (k: string) => events.delete(`document:${k}`),
    },
  });
  try {
    const stop = installAppViewport();
    expect(values.get("--app-viewport-width")).toBe("393px");
    expect(root.scrollLeft).toBe(0);
    expect(body.scrollLeft).toBe(0);
    expect(root.scrollTop).toBe(120);
    expect(body.scrollTop).toBe(90);
    root.scrollLeft = 3;
    events.get("scroll")!();
    expect(root.scrollLeft).toBe(0);
    visualViewport.height = 480;
    events.get("resize")!();
    expect(values.get("--app-viewport-height")).toBe("480px");
    // Physical regression: WebKit pans the fixed document during input focus.
    root.scrollTop = 290;
    body.scrollTop = 290;
    visualViewport.height = 377;
    events.get("visual:scroll")!();
    expect(root.scrollTop).toBe(290);
    expect(body.scrollTop).toBe(290);
    expect(values.get("--app-viewport-height")).toBe("377px");
    visualViewport.height = 0;
    events.get("visual:resize")!();
    expect(values.get("--app-viewport-height")).toBe("852px");
    visualViewport.height = -12;
    window.innerHeight = 292;
    events.get("visual:resize")!();
    expect(values.get("--app-viewport-height")).toBe("292px");
    window.innerHeight = 852;
    visualViewport.height = 714;
    events.get("document:focusout")!();
    expect(values.get("--app-viewport-height")).toBe("714px");
    expect(planner.scrollTop).toBe(151);
    expect(planner.scrollHeight).toBe(1901);
    // Navigation after keyboard dismissal must not reuse stale visual height.
    Object.assign(document, { activeElement: { matches: () => false } });
    visualViewport.height = 377;
    events.get("scenik:viewport-navigation")!();
    expect(values.get("--app-viewport-height")).toBe("852px");
    expect(planner.scrollTop).toBe(151);
    events.get("scenik:foreground")!();
    expect(values.get("--app-viewport-height")).toBe("852px");
    // Refocusing still respects the keyboard's smaller usable viewport.
    Object.assign(document, { activeElement: { matches: () => true } });
    events.get("document:focusin")!();
    expect(values.get("--app-viewport-height")).toBe("377px");
    visualViewport.scale = 2;
    visualViewport.width = 196.5;
    root.scrollLeft = 5;
    events.get("resize")!();
    events.get("scroll")!();
    expect(values.get("--app-viewport-width")).toBe("393px");
    expect(root.scrollLeft).toBe(5);
    stop();
    expect(events.size).toBe(0);
    expect(values.size).toBe(0);
  } finally {
    Object.assign(globalThis, { window: oldWindow, document: oldDocument });
  }
});

for (const nativeIOS of [false, true]) {
  test(`first and second focus preserve ${nativeIOS ? "native iOS pre-keyboard height" : "web keyboard-aware sizing"}`, () => {
    const oldWindow = globalThis.window,
      oldDocument = globalThis.document;
    const events = new Map<string, () => void>();
    const values = new Map<string, string>();
    let editable = false;
    const viewport = {
      width: 402,
      height: 874,
      scale: 1,
      addEventListener: (key: string, fn: () => void) => events.set(`visual:${key}`, fn),
      removeEventListener: (key: string) => events.delete(`visual:${key}`),
    };
    const root = {
      clientWidth: 402,
      scrollLeft: 0,
      scrollTop: 0,
      style: {
        setProperty: (key: string, value: string) => values.set(key, value),
        removeProperty: (key: string) => values.delete(key),
      },
    };
    const body = { scrollLeft: 0, scrollTop: 0 };
    const planner = { scrollTop: 96 };
    Object.assign(globalThis, {
      window: {
        visualViewport: viewport,
        innerHeight: 874,
        addEventListener: (key: string, fn: () => void) => events.set(key, fn),
        removeEventListener: (key: string) => events.delete(key),
      },
      document: {
        activeElement: { matches: () => editable },
        documentElement: root,
        body,
        getElementById: () => planner,
        addEventListener: (key: string, fn: () => void) => events.set(`document:${key}`, fn),
        removeEventListener: (key: string) => events.delete(`document:${key}`),
      },
    });
    let stop: (() => void) | undefined;
    try {
      stop = installAppViewport({ nativeIOS });
      expect(values.get("--app-viewport-height")).toBe("874px");
      editable = true;
      events.get("document:focusin")!();
      viewport.height = 471;
      events.get("visual:resize")!();
      expect(values.get("--app-viewport-height")).toBe(nativeIOS ? "874px" : "471px");

      // Captured focus zoom/pan must not resize width or reset native reveal.
      Object.assign(viewport, { scale: 1.0199004411697388, width: 394.140625, height: 461.796875 });
      window.innerHeight = 665;
      root.scrollLeft = body.scrollLeft = 4;
      root.scrollTop = body.scrollTop = 209;
      events.get("visual:scroll")!();
      expect(values.get("--app-viewport-height")).toBe(nativeIOS ? "874px" : "471px");

      // Window resize and focus-settling callbacks must not shrink the iOS shell.
      events.get("resize")!();
      expect(values.get("--app-viewport-height")).toBe(nativeIOS ? "874px" : "471px");

      // Blur arrives before keyboard animation finishes; the later viewport
      // event must restore height even though the focus zoom remains in effect.
      events.get("document:focusout")!();
      editable = false;
      viewport.height = window.innerHeight = 857;
      root.scrollTop = body.scrollTop = 17;
      events.get("visual:resize")!();
      expect(values.get("--app-viewport-height")).toBe("857px");
      expect(values.get("--app-viewport-width")).toBe("402px");
      expect([root.scrollLeft, body.scrollLeft]).toEqual([4, 4]);
      expect([root.scrollTop, body.scrollTop]).toEqual([17, 17]);
      expect(planner.scrollTop).toBe(96);

      // Second focus has the same native pan/visual viewport as the first, but
      // starts from the restored 857px shell and must retain that full height.
      editable = true;
      events.get("document:focusin")!();
      viewport.height = 461.796875;
      window.innerHeight = 665;
      root.scrollTop = body.scrollTop = 209;
      events.get("visual:resize")!();
      expect(values.get("--app-viewport-height")).toBe("857px");
      expect([root.scrollTop, body.scrollTop]).toEqual([209, 209]);
      expect(planner.scrollTop).toBe(96);
      editable = false;
      viewport.height = window.innerHeight = 857;
      events.get("document:focusout")!();
      expect(values.get("--app-viewport-height")).toBe("857px");

      // Intentional pinch zoom does not shrink the shell to the visual viewport
      // or reset its pan; layout height still comes from innerHeight after blur.
      Object.assign(viewport, { scale: 2, width: 201, height: 428.5 });
      events.get("visual:resize")!();
      events.get("scroll")!();
      expect(values.get("--app-viewport-height")).toBe("857px");
      expect(values.get("--app-viewport-width")).toBe("402px");
      expect(root.scrollLeft).toBe(4);
      expect(viewport.scale).toBe(2);
      editable = true;
      viewport.height = 220;
      events.get("document:focusin")!();
      expect(values.get("--app-viewport-height")).toBe("857px");

      // At normal zoom, keyboard-aware sizing and horizontal protection resume.
      Object.assign(viewport, { scale: 1, width: 402, height: 471 });
      events.get("visual:resize")!();
      expect(values.get("--app-viewport-height")).toBe(nativeIOS ? "857px" : "471px");
      expect([root.scrollLeft, body.scrollLeft]).toEqual([0, 0]);
      expect(planner.scrollTop).toBe(96);
    } finally {
      stop?.();
      Object.assign(globalThis, { window: oldWindow, document: oldDocument });
    }
  });
}

test("outer document avoids a fixed-body keyboard trap while ordinary pages and inner gesture surfaces retain scrolling", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const rootRules = css.slice(css.indexOf("/* The native outer scroll view"));
  expect(rootRules).toContain("position: relative");
  expect(rootRules).not.toContain("position: fixed");
  expect(rootRules).toContain("overflow-y: auto");
  expect(rootRules).toContain("block-size: var(--app-viewport-height, 100dvh)");
  expect(rootRules).toContain("position: var(--app-viewport-position, static)");
  expect(rootRules).toContain("top: var(--app-viewport-top, auto)");
  // A transformed ancestor would change fixed bottom-navigation positioning.
  const scrollerRules = rootRules.split("#scenik-app-viewport {")[1].split("}")[0];
  expect(scrollerRules).not.toContain("transform:");
  expect(rootRules).not.toContain("touch-action");
  const native = readFileSync(
    new URL("../../ios/App/App/AppDelegate.swift", import.meta.url),
    "utf8",
  );
  expect(native).toContain("bouncesHorizontally = false");
  expect(native).not.toContain("scrollView.bounces = false");
});

for (const nativeIOS of [false, true]) {
  test(`Safari focus offset ${nativeIOS ? "does not alter native iOS reveal" : "aligns the web scroller with the visual viewport"}`, () => {
    const oldWindow = globalThis.window;
    const oldDocument = globalThis.document;
    const events = new Map<string, () => void>();
    const values = new Map<string, string>();
    let editable = false;
    const viewport = {
      width: 393,
      height: 594,
      scale: 1,
      offsetTop: 0,
      addEventListener: (key: string, fn: () => void) => events.set(`visual:${key}`, fn),
      removeEventListener: (key: string) => events.delete(`visual:${key}`),
    };
    const root = {
      clientWidth: 393,
      scrollLeft: 0,
      scrollTop: 0,
      style: {
        setProperty: (key: string, value: string) => values.set(key, value),
        removeProperty: (key: string) => values.delete(key),
      },
    };
    const body = { scrollLeft: 0, scrollTop: 0 };
    const scroller = { scrollTop: 77 };
    Object.assign(globalThis, {
      window: {
        visualViewport: viewport,
        innerHeight: 594,
        addEventListener: (key: string, fn: () => void) => events.set(key, fn),
        removeEventListener: (key: string) => events.delete(key),
      },
      document: {
        documentElement: root,
        body,
        activeElement: { matches: () => editable },
        getElementById: () => scroller,
        addEventListener: (key: string, fn: () => void) => events.set(`document:${key}`, fn),
        removeEventListener: (key: string) => events.delete(`document:${key}`),
      },
    });
    let stop: (() => void) | undefined;
    try {
      stop = installAppViewport({ nativeIOS });
      for (let focus = 0; focus < 2; focus++) {
        editable = true;
        events.get("document:focusin")!();
        Object.assign(viewport, { height: 377, offsetTop: 119.66 });
        events.get("visual:resize")!();
        events.get("visual:scroll")!();
        expect(values.get("--app-viewport-height")).toBe(nativeIOS ? "594px" : "377px");
        expect(values.get("--app-viewport-position")).toBe(nativeIOS ? undefined : "relative");
        expect(values.get("--app-viewport-top")).toBe(nativeIOS ? undefined : "119.66px");
        // Recorded Safari top was approximately -120px. Applying its exact
        // offset puts the modeled scroller at 0..377 rather than -119.66..257.34.
        if (!nativeIOS) {
          const top = -119.66 + Number.parseFloat(values.get("--app-viewport-top")!);
          expect(top).toBe(0);
          expect(top + Number.parseFloat(values.get("--app-viewport-height")!)).toBe(377);
        }
        expect(scroller.scrollTop).toBe(77);
        Object.assign(viewport, { offsetTop: 90 });
        events.get("visual:scroll")!();
        expect(values.get("--app-viewport-top")).toBe(nativeIOS ? undefined : "90px");
        // Pinch gestures retain their own pan; no horizontal or vertical reset.
        Object.assign(viewport, { scale: 2, offsetTop: 160, height: 180 });
        root.scrollLeft = body.scrollLeft = 4;
        root.scrollTop = body.scrollTop = 120;
        events.get("visual:scroll")!();
        expect(values.get("--app-viewport-top")).toBe(nativeIOS ? undefined : "90px");
        expect([root.scrollLeft, body.scrollLeft, root.scrollTop, body.scrollTop]).toEqual([
          4, 4, 120, 120,
        ]);
        editable = false;
        // Dismissal removes compensation even if zoom/offset values lag behind.
        events.get("document:focusout")!();
        expect(values.get("--app-viewport-top")).toBe(undefined);
        expect(values.get("--app-viewport-position")).toBe(undefined);
        expect(values.get("--app-viewport-height")).toBe("594px");
        Object.assign(viewport, { scale: 1, offsetTop: 0, height: 594 });
        events.get("visual:resize")!();
        expect([root.scrollLeft, body.scrollLeft]).toEqual([0, 0]);
        expect(scroller.scrollTop).toBe(77);
      }
      // Unusable measurements and ordinary viewport scrolling do not offset
      // the app; a navigation/blur resets compensation without scroll writes.
      editable = true;
      for (const offsetTop of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        viewport.offsetTop = offsetTop;
        events.get("visual:scroll")!();
        expect(values.get("--app-viewport-top")).toBe(undefined);
      }
      Object.assign(viewport, { offsetTop: 119.66, height: 0 });
      events.get("visual:resize")!();
      expect(values.get("--app-viewport-top")).toBe(undefined);
      Object.assign(viewport, { offsetTop: 119.66, height: 377 });
      events.get("visual:resize")!();
      editable = false;
      events.get("scenik:viewport-navigation")!();
      expect(values.get("--app-viewport-top")).toBe(undefined);
      stop();
      expect(values.size).toBe(0);
      expect(events.size).toBe(0);
    } finally {
      stop?.();
      Object.assign(globalThis, { window: oldWindow, document: oldDocument });
    }
  });
}
