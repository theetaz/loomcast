import { useEffect, useState, useSyncExternalStore } from "react";

/** A stretch of the video being played on its own. */
export interface PlaybackRange {
  startMs: number;
  endMs: number;
  loop: boolean;
}

type TimeListener = (ms: number) => void;

/** A range ends this close to its end time even when the last check lands a hair early. */
const EPSILON_MS = 0.5;

/**
 * Drives one video element: the time (published once per presented frame while playing), range
 * playback, and seeking. A range plays `[startMs, endMs)` and pauses on its last frame, or seeks
 * back to its start when it loops. `timeupdate` alone is too coarse (about four times a second),
 * so playback is watched with `requestVideoFrameCallback`, else `requestAnimationFrame`. A seek
 * outside the range, or `clearRange()`, ends it.
 */
export class PlaybackEngine {
  private video: HTMLVideoElement | null = null;
  private range: PlaybackRange | null = null;
  private wholeLoop = false;
  private readonly timeListeners = new Set<TimeListener>();
  private readonly stateListeners = new Set<() => void>();
  private frameHandle: { kind: "video" | "animation" | "timeout"; id: number } | null = null;
  private fallbackDurationMs = 0;
  /** One frame, in milliseconds. */
  frameMs = 1000 / 30;

  setFps(fps: number) {
    if (fps > 0 && Number.isFinite(fps)) this.frameMs = 1000 / fps;
  }

  /** The length to use until the element knows its own (`durationchange`). */
  setFallbackDuration(ms: number | null | undefined) {
    this.fallbackDurationMs = ms && ms > 0 ? ms : 0;
  }

  attach(video: HTMLVideoElement): () => void {
    this.video = video;
    const onPlay = () => {
      this.startWatching();
      this.emit();
    };
    const onPause = () => {
      this.stopWatching();
      this.emit();
    };
    const onTime = () => {
      this.check();
      this.emit();
    };
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onPause);
    video.addEventListener("seeked", onTime);
    video.addEventListener("timeupdate", onTime);
    if (!video.paused) this.startWatching();
    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onPause);
      video.removeEventListener("seeked", onTime);
      video.removeEventListener("timeupdate", onTime);
      this.stopWatching();
      if (this.video === video) this.video = null;
    };
  }

  currentMs(): number {
    const time = this.video?.currentTime ?? 0;
    return Number.isFinite(time) ? time * 1000 : 0;
  }

  durationMs(): number {
    const duration = this.video?.duration;
    return duration !== undefined && Number.isFinite(duration) && duration > 0
      ? duration * 1000
      : this.fallbackDurationMs;
  }

  isPlaying(): boolean {
    const video = this.video;
    return video !== null && !video.paused && !video.ended;
  }

  play() {
    const video = this.video;
    if (!video) return;
    const range = this.range;
    if (range && this.currentMs() >= this.stopAt(range) - EPSILON_MS) {
      this.setTime(range.startMs);
    }
    void video.play()?.catch(() => {});
  }

  pause() {
    this.video?.pause();
  }

  toggle() {
    if (this.isPlaying()) this.pause();
    else this.play();
  }

  /** Seeks to `ms`. A seek outside the range ends it. */
  seek(ms: number) {
    const range = this.range;
    const target = this.clamp(ms);
    if (range && (target < range.startMs - EPSILON_MS || target >= range.endMs)) {
      this.clearRange();
    }
    this.setTime(target);
    this.emit();
  }

  seekBy(deltaMs: number) {
    this.seek(this.currentMs() + deltaMs);
  }

  /** Pauses and moves one frame back or forward. */
  stepFrame(direction: -1 | 1) {
    this.pause();
    this.seek(this.currentMs() + direction * this.frameMs);
  }

  playRange(startMs: number, endMs: number, options: { loop?: boolean } = {}) {
    const start = this.clamp(startMs);
    const end = Math.max(endMs, start + this.frameMs);
    this.range = { startMs: start, endMs: end, loop: options.loop ?? false };
    this.notifyState();
    this.setTime(start);
    this.emit();
    void this.video?.play()?.catch(() => {});
  }

  clearRange() {
    if (!this.range) return;
    this.range = null;
    this.notifyState();
  }

  getRange(): PlaybackRange | null {
    return this.range;
  }

  /** Whether the range (or, without one, the whole video) loops. */
  looping(): boolean {
    return this.range ? this.range.loop : this.wholeLoop;
  }

  /** Loops the range on or off; without a range, the whole video. */
  setLoop(loop: boolean) {
    if (this.range) {
      this.range = { ...this.range, loop };
    } else {
      this.wholeLoop = loop;
      if (this.video) this.video.loop = loop;
    }
    this.notifyState();
  }

  toggleLoop() {
    this.setLoop(!this.looping());
  }

  /** Listens to the time; it is published once per frame while playing. */
  subscribe(listener: TimeListener): () => void {
    this.timeListeners.add(listener);
    return () => this.timeListeners.delete(listener);
  }

  /** Listens to the range and loop changing. */
  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private stopAt(range: PlaybackRange): number {
    return Math.max(range.startMs, range.endMs - this.frameMs);
  }

  private clamp(ms: number): number {
    const duration = this.durationMs();
    const upper = duration > 0 ? duration : Number.POSITIVE_INFINITY;
    return Math.min(Math.max(0, ms), upper);
  }

  private setTime(ms: number) {
    if (this.video) this.video.currentTime = ms / 1000;
  }

  /** Ends or loops the range once playback reaches its last frame. */
  private check() {
    const range = this.range;
    const video = this.video;
    if (!range || !video || video.paused) return;
    const stopAt = this.stopAt(range);
    if (this.currentMs() < stopAt - EPSILON_MS) return;
    if (range.loop) {
      this.setTime(range.startMs);
    } else {
      video.pause();
      this.setTime(stopAt);
    }
  }

  private emit() {
    const ms = this.currentMs();
    for (const listener of this.timeListeners) listener(ms);
  }

  private notifyState() {
    for (const listener of this.stateListeners) listener();
  }

  private startWatching() {
    if (this.frameHandle) return;
    this.scheduleFrame();
  }

  private stopWatching() {
    const handle = this.frameHandle;
    if (!handle) return;
    this.frameHandle = null;
    if (handle.kind === "video") this.video?.cancelVideoFrameCallback?.(handle.id);
    else if (handle.kind === "animation") cancelAnimationFrame(handle.id);
    else clearTimeout(handle.id);
  }

  private scheduleFrame() {
    const video = this.video;
    if (!video) return;
    const onFrame = () => {
      this.frameHandle = null;
      if (!this.isPlaying()) return;
      this.check();
      this.emit();
      if (this.isPlaying()) this.scheduleFrame();
    };
    if (typeof video.requestVideoFrameCallback === "function") {
      this.frameHandle = { kind: "video", id: video.requestVideoFrameCallback(onFrame) };
    } else if (typeof requestAnimationFrame === "function") {
      this.frameHandle = { kind: "animation", id: requestAnimationFrame(onFrame) };
    } else {
      this.frameHandle = { kind: "timeout", id: window.setTimeout(onFrame, 16) };
    }
  }
}

/** One engine per player, for the life of the component. */
export function useRangePlayback(): PlaybackEngine {
  const [engine] = useState(() => new PlaybackEngine());
  return engine;
}

/**
 * The player's time rounded to `stepMs`, so a component re-renders at most once per step while
 * the video plays.
 */
export function usePlayerTime(engine: PlaybackEngine, stepMs = 50): number {
  return useSyncExternalStore(
    (onChange) => engine.subscribe(onChange),
    () => Math.floor(engine.currentMs() / stepMs) * stepMs,
    () => 0,
  );
}

/** The range being played and whether playback loops. */
export function useRangeState(engine: PlaybackEngine): {
  range: PlaybackRange | null;
  loop: boolean;
} {
  const range = useSyncExternalStore(
    (onChange) => engine.subscribeState(onChange),
    () => engine.getRange(),
    () => null,
  );
  const loop = useSyncExternalStore(
    (onChange) => engine.subscribeState(onChange),
    () => engine.looping(),
    () => false,
  );
  return { range, loop };
}

/** Keeps the engine's frame length and fallback length in step with props. */
export function useEngineSettings(
  engine: PlaybackEngine,
  fps: number,
  fallbackDurationMs: number | null | undefined,
) {
  useEffect(() => engine.setFps(fps), [engine, fps]);
  useEffect(() => engine.setFallbackDuration(fallbackDurationMs), [engine, fallbackDurationMs]);
}
