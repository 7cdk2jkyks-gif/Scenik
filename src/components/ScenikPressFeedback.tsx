import { isInternalAppControl } from "@/lib/app-control-interaction";
import { useEffect } from "react";

/** Passive Safari/WKWebView press state. No pointer capture, cancellation or click synthesis. */
export function ScenikPressFeedback() {
  useEffect(() => {
    let pressed: HTMLElement | null = null;
    let pointer: number | null = null;
    let startX = 0;
    let startY = 0;
    const clear = () => {
      pressed?.removeAttribute("data-scenik-pressing");
      pressed = null;
      pointer = null;
    };
    const down = (event: PointerEvent) => {
      clear();
      if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>(
        'button,a[href],[role="button"],[role^="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"],[data-scenik-press]',
      );
      if (
        !control ||
        control.closest(
          '.gm-style,[role="slider"],[data-scenik-press="none"],[aria-disabled="true"],fieldset:disabled',
        ) ||
        control.matches(":disabled,[disabled],[data-disabled]") ||
        control.querySelector('button,[role="button"]')
      )
        return;
      pressed = control;
      pointer = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      control.setAttribute("data-scenik-pressing", "");
    };
    const move = (event: PointerEvent) => {
      if (
        event.pointerId === pointer &&
        Math.hypot(event.clientX - startX, event.clientY - startY) > 8
      )
        clear();
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId === pointer) clear();
    };
    const contextMenu = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        isInternalAppControl(event.target, window.location.origin)
      )
        event.preventDefault();
    };
    document.addEventListener("contextmenu", contextMenu);
    document.addEventListener("pointerdown", down, { capture: true, passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", up, { capture: true, passive: true });
    document.addEventListener("pointercancel", up, { capture: true, passive: true });
    window.addEventListener("blur", clear);
    window.addEventListener("scroll", clear, { capture: true, passive: true });
    return () => {
      clear();
      document.removeEventListener("contextmenu", contextMenu);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      window.removeEventListener("blur", clear);
      window.removeEventListener("scroll", clear, true);
    };
  }, []);
  return null;
}
