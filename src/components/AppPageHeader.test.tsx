import { expect, test } from "bun:test";
import { Children, isValidElement, type ReactElement } from "react";
import { AppPageHeader } from "./AppPageHeader";

test("inner navigation uses an explicit app parent, shared press feedback and separate branding", () => {
  for (const backTo of ["/", "/community"] as const) {
    const header = AppPageHeader({ backTo });
    const [back, brand] = Children.toArray(header.props.children.props.children).filter(
      isValidElement,
    ) as ReactElement<{ to?: string; "data-scenik-press"?: string }>[];
    expect(back.props.to).toBe(backTo);
    expect(back.props["data-scenik-press"]).toBe("secondary");
    expect(brand.type).toBe("div");
    expect(brand.props.to).toBeUndefined();
  }
});
