import { describe, expect, test } from "bun:test";
import { applyDynamicTypeCategory, dynamicTypeScale } from "./dynamic-type";

describe("native iOS Dynamic Type mapping", () => {
  test("preserves the current design at the default category", () => {
    expect(dynamicTypeScale("UICTContentSizeCategoryL")).toEqual({
      bodyPercent: 100,
      displayPercent: 100,
      compactPercent: 100,
    });
  });

  test("provides meaningful bounded accessibility scaling", () => {
    expect(dynamicTypeScale("UICTContentSizeCategoryAccessibilityL")).toEqual({
      bodyPercent: 148,
      displayPercent: 128,
      compactPercent: 117,
    });
    expect(dynamicTypeScale("UICTContentSizeCategoryAccessibilityXXXL")).toEqual({
      bodyPercent: 184,
      displayPercent: 149,
      compactPercent: 129,
    });
  });

  test("falls back safely for absent or invalid native values", () => {
    expect(dynamicTypeScale(undefined).bodyPercent).toBe(100);
    expect(dynamicTypeScale("hostile").bodyPercent).toBe(100);
  });

  test("applies separate body, display and compact CSS values", () => {
    const values = new Map<string, string>();
    const root = {
      dataset: {} as DOMStringMap,
      style: { setProperty: (name: string, value: string) => values.set(name, value) },
    } as unknown as HTMLElement;
    applyDynamicTypeCategory("UICTContentSizeCategoryAccessibilityXXL", root);
    expect(root.dataset.scenikDynamicType).toBe("true");
    expect(values.get("--scenik-body-text-adjust")).toBe("172%");
    expect(values.get("--scenik-display-text-adjust")).toBe("142%");
    expect(values.get("--scenik-compact-text-adjust")).toBe("125%");
    expect(values.get("--scenik-input-text-adjust")).toBe("172%");
  });

  test("small native text preserves the address-input focus threshold without disabling larger text", () => {
    const values = new Map<string, string>();
    const root = {
      dataset: {} as DOMStringMap,
      style: { setProperty: (name: string, value: string) => values.set(name, value) },
    } as unknown as HTMLElement;
    for (const [category, body, input] of [
      ["UICTContentSizeCategoryXS", 92, 100],
      ["UICTContentSizeCategoryS", 95, 100],
      ["UICTContentSizeCategoryM", 98, 100],
      ["UICTContentSizeCategoryL", 100, 100],
      ["UICTContentSizeCategoryAccessibilityL", 148, 148],
    ] as const) {
      applyDynamicTypeCategory(category, root);
      expect(values.get("--scenik-body-text-adjust")).toBe(`${body}%`);
      expect(values.get("--scenik-input-text-adjust")).toBe(`${input}%`);
    }
  });

  test("keeps browser zoom available and exposes plan selection semantics", async () => {
    const root = await Bun.file(new URL("../routes/__root.tsx", import.meta.url)).text();
    const pricing = await Bun.file(new URL("../routes/pricing.tsx", import.meta.url)).text();
    expect(root).toContain("width=device-width, initial-scale=1, viewport-fit=cover");
    expect(root).not.toMatch(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1/i);
    expect(pricing).toContain("<PlanChoices");
    const choices = await Bun.file(
      new URL("../components/subscription/PlanChoices.tsx", import.meta.url),
    ).text();
    expect(choices).toContain("<fieldset");
    expect(choices).toContain("Choose billing period");
    expect(choices).toContain('type="radio"');
    expect(choices).toContain("checked={selected === plan}");
  });

  test("native publication is bounded and avoids scalar-unsafe JSON serialization", async () => {
    const appDelegate = await Bun.file(
      new URL("../../ios/App/App/AppDelegate.swift", import.meta.url),
    ).text();
    expect(appDelegate).toContain("JSONEncoder().encode(category)");
    expect(appDelegate).not.toContain("JSONSerialization.data(withJSONObject: category)");
    expect(appDelegate).toContain("guard remainingRetries > 0 else { return }");
    expect(appDelegate).toContain("bridgeController.bridge?.webView");
    expect(appDelegate).not.toMatch(/fatalError|as!|try!/);
  });
});
