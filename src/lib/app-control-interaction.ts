/** Suppress only app-control context menus, never editable, map or external content. */
export function isInternalAppControl(target: Element, origin: string): boolean {
  if (
    target.closest(
      'input,textarea,[contenteditable]:not([contenteditable="false"]),.gm-style,[role="slider"],[data-scenik-selectable]',
    )
  )
    return false;
  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  if (anchor) {
    if (
      anchor.target === "_blank" ||
      anchor.hasAttribute("download") ||
      anchor.rel.split(/\s+/).includes("external")
    )
      return false;
    try {
      return new URL(anchor.href, origin).origin === origin;
    } catch {
      return false;
    }
  }
  return Boolean(
    target.closest(
      'button,[role="button"],[role^="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"],summary',
    ),
  );
}

/** TanStack starts a new browser entry at index zero, so direct arrivals stay in Scenik. */
export function hasAppBackEntry(index: unknown) {
  return typeof index === "number" && Number.isInteger(index) && index > 0;
}
