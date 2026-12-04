/**
 * One video plays at a time across the app: the player that starts claims playback and the one
 * that played before is paused.
 */
let current: HTMLMediaElement | null = null;

/** Call when `element` starts playing. Pauses the element that was playing before it. */
export function claimPlayback(element: HTMLMediaElement) {
  if (current && current !== element && !current.paused) current.pause();
  current = element;
}

/** Call when `element` goes away, so it is not paused (or kept) after it unmounts. */
export function releasePlayback(element: HTMLMediaElement) {
  if (current === element) current = null;
}

/** The element that last claimed playback, for tests. */
export function currentPlayback(): HTMLMediaElement | null {
  return current;
}
