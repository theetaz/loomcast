import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * The element's width in CSS pixels, kept current with a `ResizeObserver`. Where
 * `ResizeObserver` is missing, it is the window's width.
 *
 * The first measurement runs in a layout effect, before the browser paints, so the first frame
 * the user sees is already laid out for the element's real width. Measured after paint, a layout
 * chosen from the window's width (wider than the element) would be drawn first and then swapped.
 */
export function useElementWidth(ref: RefObject<Element | null>): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 0 : window.innerWidth));

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof ResizeObserver === "undefined") {
      const onResize = () => setWidth(window.innerWidth);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width || window.innerWidth);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}
