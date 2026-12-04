// Its own module, so tests can poll faster without waiting on real seconds.

/** How often an active scan is read again, besides the live events that keep it current. */
export const SCAN_POLL_MS = 5_000;
