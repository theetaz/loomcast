import { type RefObject, useEffect, useState } from "react";

/**
 * The element's width in CSS pixels, kept current with a `ResizeObserver`. Before the first
 * measurement, or where `ResizeObserver` is missing, it is the window's width.
 */
export function useElementWidth(ref: RefObject<Element | null>): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 0 : window.innerWidth));

  useEffect(() => {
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
