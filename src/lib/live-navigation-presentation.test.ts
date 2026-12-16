import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const read = (file: string) => readFileSync(`${process.cwd()}/${file}`, "utf8");
test("fullscreen navigation has one explicit End control within the safe area", () => {
  const source = read("src/components/ActiveNavigationDialog.tsx");
  expect(source).toContain("showCloseButton={false}");
  expect(source).toContain('aria-label="End navigation"');
  expect(source).toContain("style={{ padding: 0 }}");
  const css = read("src/styles.css");
  expect(css).toContain("inset-block-start: calc(env(safe-area-inset-top) + 0.5rem)");
  expect(css).toContain("inset-inline-end: calc(env(safe-area-inset-right) + 0.5rem)");
  expect(source).not.toContain("!p-0");
  expect(source).toContain("if (!next) onEnd()");
  expect(source).toContain("onClick={onEnd}");
  expect(source).toContain("active:bg-primary/20");
});
test("the actual active map enforces live mode and cannot create a blue navigation marker", () => {
  const active = read("src/components/ActiveNavigationMap.tsx");
  expect(active).toContain("navMode showUserLocation");
  const map = read("src/components/ScenicMap.tsx");
  expect(map.match(/navModeRef.current \? "neutral" : "planning"/g)?.length).toBe(2);
  expect(map).not.toMatch(/(?:myLocationEnabled|isMyLocationEnabled)\s*:\s*true/);
  expect(map).toContain("positionPresenterRef.current?.update(courseFixRef.current)");
});
