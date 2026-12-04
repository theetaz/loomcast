import { useEffect, useMemo } from "react";

/**
 * How many rows a list had when it last loaded, per browser, so its placeholder can draw that
 * many instead of a guess. A list whose length the placeholder already matches loads without
 * moving what comes after it. Values are capped: a placeholder never needs to be very long.
 */
const PREFIX = "loomcast.count.";
const MAX_COUNT = 20;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Storage can throw when cookies are blocked.
    return null;
  }
}

/** The remembered length of `key`'s list, or `fallback` on a first visit. */
export function readCount(key: string, fallback: number): number {
  try {
    const stored = Number.parseInt(storage()?.getItem(PREFIX + key) ?? "", 10);
    return Number.isInteger(stored) && stored >= 0 ? Math.min(stored, MAX_COUNT) : fallback;
  } catch {
    return fallback;
  }
}

/** Remembers the length of `key`'s list. */
export function writeCount(key: string, count: number) {
  try {
    storage()?.setItem(PREFIX + key, String(Math.min(Math.max(0, Math.trunc(count)), MAX_COUNT)));
  } catch {
    // Storage can be full or blocked; the next visit falls back to the default.
  }
}

/**
 * How many placeholder rows to draw for `key`'s list: its length last time, or `fallback`. Pass
 * the list's length once it has loaded (`undefined` before) to remember it for the next visit.
 */
export function useRememberedCount(key: string, count: number | undefined, fallback: number) {
  const remembered = useMemo(() => readCount(key, fallback), [key, fallback]);
  useEffect(() => {
    if (count !== undefined) writeCount(key, count);
  }, [key, count]);
  return remembered;
}
