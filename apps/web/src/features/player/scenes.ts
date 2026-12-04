import type { ContentVersion } from "@loomcast/contracts";
import { parseCardId, timeSegments } from "@/features/content-item/timing";

/** A stretch of the video that plays on its own: a storyboard frame, or a script segment. */
export interface Scene {
  id: string;
  index: number;
  startMs: number;
  endMs: number;
  /** What is said or shown: the segment's text, else the card's purpose. */
  text: string | null;
  source: "storyboard" | "script";
  /** False when the times are estimated from word counts. */
  measured: boolean;
}

/** Storyboard frames when there is a storyboard; else the script's timed segments; else []. */
export function scenesOf(
  version: Pick<ContentVersion, "storyboard" | "script">,
  speed = 1,
): Scene[] {
  const segments = version.script?.segments ?? [];
  if (version.storyboard && version.storyboard.frames.length > 0) {
    const text = new Map(segments.map((segment) => [segment.id, segment.text]));
    return version.storyboard.frames.map((frame, index) => ({
      id: frame.id,
      index,
      startMs: frame.startMs,
      endMs: frame.endMs,
      text: text.get(frame.segmentId) ?? parseCardId(frame.cardId).purpose,
      source: "storyboard",
      measured: true,
    }));
  }
  return timeSegments(segments, speed).map(({ segment, startMs, endMs, measured }, index) => ({
    id: segment.id,
    index,
    startMs,
    endMs,
    text: segment.text,
    source: "script",
    measured,
  }));
}

/** The scene playing at `ms` (`startMs <= ms < endMs`, by binary search), or -1. */
export function sceneAt(scenes: readonly Pick<Scene, "startMs" | "endMs">[], ms: number): number {
  let low = 0;
  let high = scenes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const scene = scenes[middle] as Pick<Scene, "startMs" | "endMs">;
    if (ms < scene.startMs) high = middle - 1;
    else if (ms >= scene.endMs) low = middle + 1;
    else return middle;
  }
  return -1;
}
