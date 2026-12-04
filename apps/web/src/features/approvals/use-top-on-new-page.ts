import { type RefObject, useEffect, useRef } from "react";

/**
 * Once a new page shows, the list starts at its top when the reader had scrolled past it, as the
 * library's table does.
 */
export function useTopOnNewPage(
  sectionRef: RefObject<HTMLElement | null>,
  shownPage: number | undefined,
) {
  const lastPage = useRef(shownPage);
  useEffect(() => {
    if (shownPage === undefined || shownPage === lastPage.current) return;
    const first = lastPage.current === undefined;
    lastPage.current = shownPage;
    const section = sectionRef.current;
    if (!first && section && section.getBoundingClientRect().top < 0) {
      section.scrollIntoView({ block: "start" });
    }
  }, [sectionRef, shownPage]);
}
