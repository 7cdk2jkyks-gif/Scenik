import { expect, test } from "bun:test";
import { isInternalAppControl } from "./app-control-interaction";
const origin = "https://www.goscenik.com";
function target({
  editable = false,
  href,
  external = false,
  control = false,
}: {
  editable?: boolean;
  href?: string;
  external?: boolean;
  control?: boolean;
}) {
  return {
    closest: (selector: string) =>
      selector.startsWith("input")
        ? editable
          ? {}
          : null
        : selector === "a[href]"
          ? href
            ? { href, target: external ? "_blank" : "", rel: "", hasAttribute: () => false }
            : null
          : control
            ? {}
            : null,
  } as unknown as Element;
}
test("long press suppresses only internal app controls, preserving editable prose and external links", () => {
  expect(isInternalAppControl(target({ href: "/plan" }), origin)).toBe(true);
  expect(isInternalAppControl(target({ href: origin + "/help" }), origin)).toBe(true);
  expect(isInternalAppControl(target({ control: true }), origin)).toBe(true);
  for (const t of [
    target({ editable: true, control: true }),
    target({ href: "https://apple.com" }),
    target({ href: "mailto:support@goscenik.com" }),
    target({ href: "/help", external: true }),
    target({}),
  ])
    expect(isInternalAppControl(t, origin)).toBe(false);
});
