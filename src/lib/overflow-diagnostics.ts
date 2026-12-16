/** Local opt-in diagnostics only. Never collect text, input values, URLs or account data. */
export function overflowDiagnosticsEnabled(search: string, stored: string | null) {
  return new URLSearchParams(search).get("scenikOverflow") === "1" || stored === "1";
}
export function horizontalExcess(left: number, right: number, viewportLeft: number, width: number) {
  return {
    left: Math.max(0, viewportLeft - left),
    right: Math.max(0, right - viewportLeft - width),
  };
}
export function collectHorizontalOverflow(doc: Document = document, win: Window = window) {
  const viewport = win.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const width = viewport?.width ?? win.innerWidth;
  const elements = Array.from(doc.querySelectorAll<HTMLElement>("body *"));
  const offenders = elements.flatMap((element, index) => {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return [];
    const style = win.getComputedStyle?.(element);
    const excess = horizontalExcess(box.left, box.right, left, width);
    if (excess.left <= 1 && excess.right <= 1) return [];
    // Keep intentional surfaces visible in the report, explicitly identified.
    const intentional = element.closest('.gm-style, [role="slider"]') ? "map/slider" : null;
    let clippedBy: string | null = null;
    for (
      let parent = element.parentElement;
      parent && parent !== doc.body;
      parent = parent.parentElement
    ) {
      if (/(hidden|clip|auto|scroll)/.test(win.getComputedStyle(parent).overflowX)) {
        clippedBy = parent.tagName.toLowerCase();
        break;
      }
    }
    return [
      {
        index,
        tag: element.tagName.toLowerCase(),
        classes: typeof element.className === "string" ? element.className : "svg",
        left: box.left,
        right: box.right,
        width: box.width,
        excess,
        position: style?.position ?? "unknown",
        transform: style?.transform ?? "unknown",
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        intentional,
        clippedBy,
      },
    ];
  });
  const metrics = (element: HTMLElement) => {
    const style = win.getComputedStyle?.(element);
    return {
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollLeft: element.scrollLeft,
      boxLeft: element.getBoundingClientRect?.().left,
      overflowX: style?.overflowX,
      overscrollBehaviorX: style?.overscrollBehaviorX,
      touchAction: style?.touchAction,
      position: style?.position,
      transform: style?.transform,
    };
  };
  const cap = (win as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return {
    documentClientWidth: doc.documentElement.clientWidth,
    root: metrics(doc.documentElement),
    body: metrics(doc.body),
    app: doc.getElementById("scenik-app-viewport")
      ? metrics(doc.getElementById("scenik-app-viewport")!)
      : null,
    scrollX: win.scrollX,
    runtime: {
      platform: cap?.getPlatform?.() ?? "web",
      nativeBounceSetting: "not exposed to JavaScript",
    },
    viewport: { width, left, scale: viewport?.scale ?? 1 },
    documentWidth: doc.documentElement.scrollWidth,
    bodyWidth: doc.body.scrollWidth,
    offenders,
  };
}

/** Inspect `window.__scenikOverflow.latest` or call `.measure()` from Web Inspector.
 * Enable with ?scenikOverflow=1 or sessionStorage['scenik:overflow-diagnostics']='1'.
 * No UI, network calls, gesture cancellation, layout changes, or persisted reports.
 */
export function startOverflowDiagnostics(win: Window = window, doc: Document = document) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const api = {
    latest: collectHorizontalOverflow(doc, win),
    samples: [] as ReturnType<typeof collectHorizontalOverflow>[],
    measure() {
      api.latest = collectHorizontalOverflow(doc, win);
      api.samples.push(api.latest);
      if (api.samples.length > 20) api.samples.shift();
      console.debug("[Scenik overflow]", api.latest);
      return api.latest;
    },
    stop() {
      if (timer) clearTimeout(timer);
      observer.disconnect();
      win.removeEventListener("pointermove", schedule);
      win.removeEventListener("pointerup", schedule);
      win.removeEventListener("resize", schedule);
      win.removeEventListener("scroll", schedule, true);
      win.visualViewport?.removeEventListener("resize", schedule);
      win.visualViewport?.removeEventListener("scroll", schedule);
      if (win.__scenikOverflow === api) delete win.__scenikOverflow;
    },
  };
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      api.measure();
    }, 80);
  }
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "open"],
  });
  win.addEventListener("pointermove", schedule, { passive: true });
  win.addEventListener("pointerup", schedule, { passive: true });
  win.addEventListener("resize", schedule, { passive: true });
  win.addEventListener("scroll", schedule, { passive: true, capture: true });
  win.visualViewport?.addEventListener("resize", schedule, { passive: true });
  win.visualViewport?.addEventListener("scroll", schedule, { passive: true });
  win.__scenikOverflow = api;
  api.measure();
  return api.stop;
}
declare global {
  interface Window {
    __scenikOverflow?: {
      latest: ReturnType<typeof collectHorizontalOverflow>;
      samples: ReturnType<typeof collectHorizontalOverflow>[];
      measure(): ReturnType<typeof collectHorizontalOverflow>;
      stop(): void;
    };
  }
}
