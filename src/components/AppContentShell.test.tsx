import { test, expect } from "bun:test";
import { hasAppBackEntry } from "@/lib/app-control-interaction";
import { AppPageHeader } from "./AppPageHeader";
import { Children, isValidElement, type ReactElement } from "react";
test("content Back uses only an existing app history entry; direct arrivals use safe fallback", () => {
  for (const index of [undefined, null, 0, -1, "2", NaN])
    expect(hasAppBackEntry(index)).toBe(false);
  expect(hasAppBackEntry(1)).toBe(true);
});
test("shared header supports an accessible Back button and non-navigation branding", () => {
  let clicks = 0;
  const header = AppPageHeader({
    onBack: () => {
      clicks++;
    },
  });
  const [back, brand] = Children.toArray(header.props.children.props.children).filter(
    isValidElement,
  ) as ReactElement<{ onClick: () => void; "data-scenik-press": string; to?: string }>[];
  expect(back.type).toBe("button");
  back.props.onClick();
  expect(clicks).toBe(1);
  expect(back.props["data-scenik-press"]).toBe("secondary");
  expect(brand.props.to).toBeUndefined();
});
