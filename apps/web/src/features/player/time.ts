/** A player time as `0:12` or `1:04:09`, rounded down to the second like every player. */
export function formatPlayerTime(ms: number): string {
  const total = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** The scrubber's spoken value: `0:12 of 0:58`. */
export function playerValueText(ms: number, durationMs: number): string {
  return `${formatPlayerTime(ms)} of ${formatPlayerTime(durationMs)}`;
}

/** The speeds the transport offers. */
export const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

/** Moves a video one frame back or forward, pausing it first. */
export function stepFrame(video: HTMLVideoElement, direction: -1 | 1, fps: number) {
  video.pause();
  const next = video.currentTime + direction / fps;
  const end = Number.isFinite(video.duration) ? video.duration : next;
  video.currentTime = Math.min(Math.max(0, next), end);
}
