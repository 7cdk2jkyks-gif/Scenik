import { expect, test } from "bun:test";
import {
  collectHorizontalOverflow,
  overflowDiagnosticsEnabled,
  horizontalExcess,
} from "./overflow-diagnostics";
test("diagnostics require an explicit opt-in and account for visual viewport offsets", () => {
  expect(overflowDiagnosticsEnabled("", null)).toBe(false);
  expect(overflowDiagnosticsEnabled("?scenikOverflow=0", null)).toBe(false);
  expect(overflowDiagnosticsEnabled("?scenikOverflow=1", null)).toBe(true);
  expect(overflowDiagnosticsEnabled("", "1")).toBe(true);
  expect(horizontalExcess(10, 410, 10, 393)).toEqual({ left: 0, right: 7 });
  expect(horizontalExcess(-3, 390, 0, 393)).toEqual({ left: 3, right: 0 });
});
test("report finds overflowing boxes, distinguishes map internals, and omits customer content", () => {
  const node = (left: number, right: number, map = false) => ({
    tagName: "DIV",
    className: "layout",
    getBoundingClientRect: () => ({ left, right, width: right - left, height: 40 }),
    closest: () => (map ? {} : null),
    parentElement: null,
    textContent: "private origin",
    value: "private value",
  });
  const doc = {
    getElementById: () => ({ scrollWidth: 415, clientWidth: 393, scrollLeft: 7 }),
    querySelectorAll: () => [node(0, 393), node(0, 410), node(-25, 500, true)],
    documentElement: { scrollWidth: 410, clientWidth: 393, scrollLeft: 3 },
    body: { scrollWidth: 410, clientWidth: 393, scrollLeft: 2 },
  } as unknown as Document;
  const win = {
    innerWidth: 393,
    scrollX: 3,
    getComputedStyle: () => ({ position: "fixed", transform: "none" }),
    visualViewport: { offsetLeft: 0, width: 393, scale: 1 },
  } as unknown as Window;
  const report = collectHorizontalOverflow(doc, win);
  expect(report.offenders).toHaveLength(2);
  expect(report.offenders[0].excess.right).toBe(17);
  expect(report.offenders[1].intentional).toBe("map/slider");
  expect(JSON.stringify(report)).not.toContain("private");
  expect(report.documentWidth).toBe(410);
  expect(report.documentClientWidth).toBe(393);
  expect(report.root.scrollLeft).toBe(3);
  expect(report.body.scrollLeft).toBe(2);
  expect(report.app?.scrollLeft).toBe(7);
  expect(report.offenders[0].position).toBe("fixed");
  expect(report.runtime.nativeBounceSetting).toBe("not exposed to JavaScript");
});
