import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setTimeout> | undefined;

function notify() {
  now = Date.now();
  for (const listener of listeners) listener();
}

/** Ticks just after each minute starts, so a clock never shows the previous minute. */
function arm() {
  timer = setTimeout(
    () => {
      notify();
      arm();
    },
    MINUTE_MS - (Date.now() % MINUTE_MS) + 5,
  );
}

/** A tab in the background may sleep through ticks; catch up when it is shown again. */
function onVisible() {
  if (document.visibilityState !== "visible") return;
  if (timer !== undefined) clearTimeout(timer);
  notify();
  arm();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (timer === undefined) {
    now = Date.now();
    arm();
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

/**
 * The current time, refreshed as each minute starts. For clocks: `useNow` ticks every 30 seconds,
 * which is fine for "3 min ago" but can leave a clock half a minute behind.
 */
export function useMinute(): number {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}
