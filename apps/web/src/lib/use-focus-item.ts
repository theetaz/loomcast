import { IdSchema } from "@loomcast/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef } from "react";

/** How long a focused row or card stays marked. */
export const FOCUS_MARK_MS = 2_500;

/**
 * `focus` in a list's address: the item to point out when the list opens (the toast after a
 * request for changes links to it). A bad value is dropped.
 */
export const focusParam = IdSchema.optional().catch(undefined);

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/**
 * Points out the item `id` inside `containerRef` once the list is `ready`: scrolls its
 * `[data-item-id]` element into view, marks it `data-focused="true"` for a moment (rows and cards
 * style that as a ring) and takes `focus` out of the address. When the item is not on the page
 * (another page of the table), nothing happens.
 */
export function useFocusItem(
  containerRef: RefObject<HTMLElement | null>,
  id: string | undefined,
  ready: boolean,
) {
  const navigate = useNavigate();
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (id === undefined || !ready) return;
    const element = containerRef.current?.querySelector<HTMLElement>(`[data-item-id="${id}"]`);
    if (!element) return;
    element.scrollIntoView?.({
      block: "nearest",
      inline: "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    element.dataset.focused = "true";
    // Not tied to this effect: removing the param below re-runs it, and the mark must stay.
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      delete element.dataset.focused;
    }, FOCUS_MARK_MS);
    timers.current.add(timer);
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, focus: undefined }),
      replace: true,
      state: true,
    });
  }, [containerRef, id, ready, navigate]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);
}
