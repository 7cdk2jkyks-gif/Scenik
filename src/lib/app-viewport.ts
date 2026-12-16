/** Restore layout height after editing without fighting pinch zoom or inner gestures. */
export function installAppViewport({ nativeIOS = false }: { nativeIOS?: boolean } = {}) {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const correctOuterPosition = () => {
    if (viewport && viewport.scale !== 1) return;
    if (root.scrollLeft) root.scrollLeft = 0;
    if (document.body.scrollLeft) document.body.scrollLeft = 0;
    // WebKit owns vertical keyboard reveal. Resetting its document scroll here
    // fights that adjustment and can strand the native visual viewport.
    // Only horizontal drift is corrected; the inner scroller retains its state.
  };
  const resize = () => {
    const normalZoom = !viewport || viewport.scale === 1;
    const width = viewport?.width ?? root.clientWidth;
    const editable =
      document.activeElement?.matches(
        'input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),textarea,[contenteditable="true"]',
      ) === true;
    // WKWebView can retain a keyboard-sized visual viewport after blur/navigation.
    // With no editor focused, use the layout viewport instead of persisting it.
    const visualHeight = viewport?.height;
    const layoutHeight = window.innerHeight;
    const height =
      editable &&
      typeof visualHeight === "number" &&
      Number.isFinite(visualHeight) &&
      visualHeight > 0 &&
      visualHeight <= layoutHeight
        ? visualHeight
        : layoutHeight;
    // Ignore transient empty measurements during keyboard transitions.
    if (normalZoom && Number.isFinite(width) && width > 0)
      root.style.setProperty("--app-viewport-width", `${width}px`);
    // Focus zoom can persist after dismissal. Restore the layout height even
    // then, but never resize to a pinch-zoomed visual viewport while editing.
    // WKWebView already pans the document to reveal the editor. Keep the last
    // unfocused shell height on iOS so that pan cannot expose a shortened
    // inner scroller's bottom edge. Blur/viewport events restore it normally.
    if (
      !(nativeIOS && editable) &&
      (normalZoom || !editable) &&
      Number.isFinite(height) &&
      height > 0
    )
      root.style.setProperty("--app-viewport-height", `${height}px`);
    // Safari pans its visual viewport during input reveal. A keyboard-height
    // scroller still anchored at layout Y=0 ends above the keyboard by offsetTop.
    // Move only the web scroller to that visual origin, without changing its
    // scrollTop or making fixed descendants relative to a transformed ancestor.
    // Freeze this compensation during pinch zoom, like the focused height.
    if (!nativeIOS && (normalZoom || !editable)) {
      const offset = viewport?.offsetTop;
      if (
        editable &&
        typeof visualHeight === "number" &&
        Number.isFinite(visualHeight) &&
        visualHeight > 0 &&
        visualHeight <= layoutHeight &&
        typeof offset === "number" &&
        Number.isFinite(offset) &&
        offset > 0
      ) {
        root.style.setProperty("--app-viewport-position", "relative");
        root.style.setProperty("--app-viewport-top", `${offset}px`);
      } else {
        root.style.removeProperty("--app-viewport-position");
        root.style.removeProperty("--app-viewport-top");
      }
    }
    correctOuterPosition();
  };
  const settleTimers = new Set<ReturnType<typeof setTimeout>>();
  const settleFocus = () => {
    for (const timer of settleTimers) clearTimeout(timer);
    settleTimers.clear();
    resize();
    // Focusout precedes activeElement updates; keyboard animations and WebKit
    // viewport delivery can finish after the old single 350ms sample.
    for (const delay of [0, 100, 350, 700]) {
      const timer = setTimeout(() => {
        settleTimers.delete(timer);
        resize();
      }, delay);
      settleTimers.add(timer);
    }
  };
  resize();
  window.addEventListener("resize", settleFocus);
  window.addEventListener("orientationchange", settleFocus);
  window.addEventListener("pageshow", settleFocus);
  window.addEventListener("scenik:foreground", settleFocus);
  window.addEventListener("scenik:viewport-navigation", settleFocus);
  document.addEventListener("visibilitychange", settleFocus);
  viewport?.addEventListener("resize", resize);
  viewport?.addEventListener("scroll", resize);
  document.addEventListener("focusin", settleFocus);
  document.addEventListener("focusout", settleFocus);
  window.addEventListener("scroll", correctOuterPosition, { passive: true });
  return () => {
    window.removeEventListener("resize", settleFocus);
    window.removeEventListener("orientationchange", settleFocus);
    window.removeEventListener("pageshow", settleFocus);
    window.removeEventListener("scenik:foreground", settleFocus);
    window.removeEventListener("scenik:viewport-navigation", settleFocus);
    document.removeEventListener("visibilitychange", settleFocus);
    viewport?.removeEventListener("resize", resize);
    viewport?.removeEventListener("scroll", resize);
    document.removeEventListener("focusin", settleFocus);
    document.removeEventListener("focusout", settleFocus);
    for (const timer of settleTimers) clearTimeout(timer);
    settleTimers.clear();
    window.removeEventListener("scroll", correctOuterPosition);
    root.style.removeProperty("--app-viewport-width");
    root.style.removeProperty("--app-viewport-height");
    root.style.removeProperty("--app-viewport-position");
    root.style.removeProperty("--app-viewport-top");
  };
}
