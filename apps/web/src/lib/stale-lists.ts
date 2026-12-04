import { useSyncExternalStore } from "react";

/** What changed in a list since its page was read: items added, or other changes. */
export interface StaleList {
  created: number;
  changed: boolean;
}

const stale = new Map<string, StaleList>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/**
 * Notes that the list `key` (its filters, not its page) has new or changed items that the page on
 * screen does not show. Paged tables never move rows under the reader; they offer a refresh.
 */
export function markListStale(key: string, change: "created" | "changed") {
  const current = stale.get(key) ?? { created: 0, changed: false };
  stale.set(
    key,
    change === "created"
      ? { ...current, created: current.created + 1 }
      : { ...current, changed: true },
  );
  emit();
}

/** Forgets the changes of `key`, once its page has been read again. */
export function clearListStale(key: string) {
  if (stale.delete(key)) emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The changes waiting for the list `key`, or null when its page is current. */
export function useStaleList(key: string): StaleList | null {
  return useSyncExternalStore(
    subscribe,
    () => stale.get(key) ?? null,
    () => null,
  );
}

/** "3 new" when only items were added, "List changed" otherwise. */
export function staleListLabel(list: StaleList): string {
  return list.changed || list.created === 0 ? "List changed" : `${list.created} new`;
}
