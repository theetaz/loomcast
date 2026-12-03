import { type RefObject, useEffect, useState } from "react";

/** How far outside the viewport an element counts as about to scroll in. */
const NEAR_VIEWPORT = "200px";

/**
 * Whether `ref` has come near the viewport. It stays true once it has, so a lazily loaded file is
 * not dropped when it scrolls away again. Always true where IntersectionObserver is missing.
 * Watches only while `enabled`.
 */
export function useInView(ref: RefObject<Element | null>, enabled = true): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    const element = ref.current;
    if (!enabled || seen || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: NEAR_VIEWPORT },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, enabled, seen]);

  return seen;
}
