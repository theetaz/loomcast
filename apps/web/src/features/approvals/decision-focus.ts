import type { ApprovalItem, ContentItem } from "@loomcast/contracts";
import { type RefObject, useEffect, useRef } from "react";
import { ROW_LINK } from "./cells";

/** Marks the empty state's action, where focus goes when the last video is decided. */
export const EMPTY_ACTION = "[data-empty-action]";

const inDialog = (element: Element) =>
  element.closest("[role=dialog], [role=alertdialog]") !== null;

/**
 * Where focus goes after a decision from the list: the title link of the row now at the decided
 * row's index, else the last row, else the empty state's action. A decision taken from a dialog
 * places it when the dialog closes; one taken from the row places it once the row has gone (the
 * focused button went with it). Focus the user moved elsewhere in the meantime stays there.
 */
export function useDecisionFocus(
  sectionRef: RefObject<HTMLElement | null>,
  items: readonly ApprovalItem[],
) {
  const target = useRef<{ itemId: string; index: number } | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const place = (): boolean => {
    const section = sectionRef.current;
    const goal = target.current;
    if (!section || !goal) return false;
    const links = Array.from(section.querySelectorAll<HTMLElement>(ROW_LINK));
    const next =
      links[Math.min(goal.index, links.length - 1)] ??
      section.querySelector<HTMLElement>(EMPTY_ACTION);
    if (!next) return false;
    target.current = null;
    next.focus();
    return true;
  };

  useEffect(() => {
    const goal = target.current;
    if (!goal || items.some((entry) => entry.item.id === goal.itemId)) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) {
      // A dialog places focus when it closes; anywhere else, the user has moved on.
      if (!inDialog(active)) target.current = null;
      return;
    }
    place();
  });

  return {
    /** A decision on `item` is being sent: remember its row's index. */
    begin(item: ContentItem) {
      const index = itemsRef.current.findIndex((entry) => entry.item.id === item.id);
      if (index >= 0) target.current = { itemId: item.id, index };
    },
    /** The decision failed: the row stays, and so does focus. */
    fail(item: ContentItem) {
      if (target.current?.itemId === item.id) target.current = null;
    },
    /** A dialog about `item` closed without a trigger to go back to. */
    afterDialog(item: ContentItem, decided: boolean, event: Event) {
      event.preventDefault();
      if (decided) {
        // Not placed yet when the page is being read again: the effect does it then.
        place();
        return;
      }
      const row = sectionRef.current?.querySelector(`[data-item-id="${item.id}"]`);
      (
        row?.querySelector<HTMLElement>("[data-review-menu-trigger]") ??
        row?.querySelector<HTMLElement>(ROW_LINK)
      )?.focus();
    },
  };
}
