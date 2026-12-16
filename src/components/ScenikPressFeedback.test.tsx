import { afterAll, expect, test } from "bun:test";
import TestRenderer, { act } from "react-test-renderer";
import { ScenikPressFeedback } from "./ScenikPressFeedback";
const old = Object.fromEntries(
  ["document", "window", "Element", "IS_REACT_ACT_ENVIRONMENT"].map((k) => [
    k,
    Object.getOwnPropertyDescriptor(globalThis, k),
  ]),
);
const events = new Map<string, (e: unknown) => void>();
const options: unknown[] = [];
class Control {
  pressed = false;
  blocked = false;
  disabled = false;
  closest(selector: string) {
    return selector.startsWith("button") ? this : this.blocked ? this : null;
  }
  matches() {
    return this.disabled;
  }
  querySelector() {
    return null;
  }
  setAttribute() {
    this.pressed = true;
  }
  removeAttribute() {
    this.pressed = false;
  }
}
const doc = {
  addEventListener(n: string, f: (e: unknown) => void, o: unknown) {
    events.set(n, f);
    if (n.startsWith("pointer")) options.push(o);
  },
  removeEventListener(n: string) {
    events.delete(n);
  },
};
Object.assign(globalThis, {
  document: doc,
  window: { addEventListener() {}, removeEventListener() {} },
  Element: Control,
  IS_REACT_ACT_ENVIRONMENT: true,
});
afterAll(() => {
  for (const [k, d] of Object.entries(old)) {
    if (d) Object.defineProperty(globalThis, k, d);
    else Reflect.deleteProperty(globalThis, k);
  }
});
test("press state begins before click and clears for scrolling/cancel; disabled and gesture surfaces opt out", async () => {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<ScenikPressFeedback />);
  });
  const control = new Control();
  const event = {
    target: control,
    isPrimary: true,
    button: 0,
    pointerId: 1,
    clientX: 20,
    clientY: 20,
  };
  events.get("pointerdown")!(event);
  expect(control.pressed).toBe(true);
  events.get("pointermove")!({ ...event, clientY: 40 });
  expect(control.pressed).toBe(false);
  events.get("pointerdown")!(event);
  events.get("pointercancel")!(event);
  expect(control.pressed).toBe(false);
  control.disabled = true;
  events.get("pointerdown")!(event);
  expect(control.pressed).toBe(false);
  control.disabled = false;
  control.blocked = true;
  events.get("pointerdown")!(event);
  expect(control.pressed).toBe(false);
  control.blocked = false;
  events.get("pointerdown")!(event);
  events.get("pointerup")!(event);
  expect(control.pressed).toBe(false);
  expect(options.every((o) => (o as { passive: boolean }).passive)).toBe(true);
  events.get("pointerdown")!(event);
  await act(async () => r.unmount());
  expect(control.pressed).toBe(false);
  expect(events.size).toBe(0);
});
