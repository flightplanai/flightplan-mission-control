"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Measure Mission Control chrome above and below the chat root so the two-pane
 * chat workspace fills the viewport without pushing the composer below the fold.
 * Scroll-invariant: computed from document-space offsets.
 */
export function useChatViewportHeight<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setElement(node), []);

  useEffect(() => {
    if (!element) return;
    const update = () => {
      const main = element.closest("main");
      const chrome = main?.parentElement ?? null;
      const header = chrome?.querySelector("header") ?? null;
      const footer = chrome?.querySelector("footer") ?? null;
      const scrollY = window.scrollY || 0;
      const headerHeight = header ? header.getBoundingClientRect().height : 64;
      const footerHeight = footer ? footer.getBoundingClientRect().height : 0;
      const mainDocTop = main
        ? main.getBoundingClientRect().top + scrollY
        : element.getBoundingClientRect().top + scrollY;
      const elementDocTop = element.getBoundingClientRect().top + scrollY;
      // mainDocTop includes main's top padding (main's own top border box).
      const styles = main ? getComputedStyle(main) : null;
      const mainBottomPad = styles ? parseFloat(styles.paddingBottom) || 0 : 24;
      const offset =
        headerHeight + Math.max(0, elementDocTop - mainDocTop) + mainBottomPad + footerHeight + 8;
      element.style.setProperty("--mc-chat-offset", `${Math.round(offset)}px`);
    };
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(element);
    if (element.parentElement) observer?.observe(element.parentElement);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [element]);

  return ref;
}
