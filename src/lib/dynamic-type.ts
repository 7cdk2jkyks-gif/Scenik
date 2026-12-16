export const IOS_CONTENT_SIZE_CATEGORIES = [
  "UICTContentSizeCategoryXS",
  "UICTContentSizeCategoryS",
  "UICTContentSizeCategoryM",
  "UICTContentSizeCategoryL",
  "UICTContentSizeCategoryXL",
  "UICTContentSizeCategoryXXL",
  "UICTContentSizeCategoryXXXL",
  "UICTContentSizeCategoryAccessibilityM",
  "UICTContentSizeCategoryAccessibilityL",
  "UICTContentSizeCategoryAccessibilityXL",
  "UICTContentSizeCategoryAccessibilityXXL",
  "UICTContentSizeCategoryAccessibilityXXXL",
] as const;

export type IOSContentSizeCategory = (typeof IOS_CONTENT_SIZE_CATEGORIES)[number];

export type DynamicTypeScale = {
  bodyPercent: number;
  displayPercent: number;
  compactPercent: number;
};

const BODY_PERCENT: Record<IOSContentSizeCategory, number> = {
  UICTContentSizeCategoryXS: 92,
  UICTContentSizeCategoryS: 95,
  UICTContentSizeCategoryM: 98,
  UICTContentSizeCategoryL: 100,
  UICTContentSizeCategoryXL: 108,
  UICTContentSizeCategoryXXL: 116,
  UICTContentSizeCategoryXXXL: 124,
  UICTContentSizeCategoryAccessibilityM: 136,
  UICTContentSizeCategoryAccessibilityL: 148,
  UICTContentSizeCategoryAccessibilityXL: 160,
  UICTContentSizeCategoryAccessibilityXXL: 172,
  UICTContentSizeCategoryAccessibilityXXXL: 184,
};

export function dynamicTypeScale(value: unknown): DynamicTypeScale {
  const bodyPercent =
    typeof value === "string" && value in BODY_PERCENT
      ? BODY_PERCENT[value as IOSContentSizeCategory]
      : 100;
  return {
    bodyPercent,
    displayPercent: Math.round(100 + (bodyPercent - 100) * 0.58),
    compactPercent: Math.round(100 + (bodyPercent - 100) * 0.35),
  };
}

declare global {
  interface Window {
    __scenikContentSizeCategory?: string;
  }
}

export function applyDynamicTypeCategory(
  value: unknown,
  root: HTMLElement = document.documentElement,
): DynamicTypeScale {
  const scale = dynamicTypeScale(value);
  root.dataset.scenikDynamicType = "true";
  root.style.setProperty("--scenik-body-text-adjust", `${scale.bodyPercent}%`);
  // Smaller body text must not pull address inputs below WebKit's focus-zoom
  // threshold. Larger accessibility categories still scale these controls.
  root.style.setProperty("--scenik-input-text-adjust", `${Math.max(100, scale.bodyPercent)}%`);
  root.style.setProperty("--scenik-display-text-adjust", `${scale.displayPercent}%`);
  root.style.setProperty("--scenik-compact-text-adjust", `${scale.compactPercent}%`);
  return scale;
}

export function installNativeDynamicTypeListener(target: Window = window): () => void {
  const update = (event: Event) => {
    const category = (event as CustomEvent<{ category?: unknown }>).detail?.category;
    applyDynamicTypeCategory(category);
  };
  target.addEventListener("scenik:content-size-category", update);
  if (target.__scenikContentSizeCategory) {
    applyDynamicTypeCategory(target.__scenikContentSizeCategory);
  }
  return () => target.removeEventListener("scenik:content-size-category", update);
}
