import { describe, expect, it } from "vitest";
import { formatClock, formatLength } from "@/features/content-item/timing";
import { sceneAt, scenesOf } from "@/features/player/scenes";
import { mockScript, mockStoryboard } from "@/mocks/artifacts";

describe("scenes", () => {
  it("prefers the storyboard's frames", () => {
    const script = mockScript(4, { timed: true });
    const storyboard = mockStoryboard(script);
    const scenes = scenesOf({ script, storyboard });
    expect(scenes).toHaveLength(storyboard.frames.length);
    expect(scenes[0]).toMatchObject({
      id: storyboard.frames[0]?.id,
      index: 0,
      startMs: storyboard.frames[0]?.startMs,
      endMs: storyboard.frames[0]?.endMs,
      source: "storyboard",
      measured: true,
    });
    const segment = script.segments.find((entry) => entry.id === storyboard.frames[0]?.segmentId);
    expect(scenes[0]?.text).toBe(segment?.text);
  });

  it("falls back to the script's segments, measured or estimated", () => {
    const timed = mockScript(3, { timed: true });
    const measured = scenesOf({ script: timed, storyboard: null });
    expect(measured).toHaveLength(timed.segments.length);
    expect(measured.every((scene) => scene.source === "script")).toBe(true);
    expect(measured.every((scene) => scene.measured)).toBe(true);
    expect(measured[1]?.startMs).toBe(timed.segments[1]?.startMs);

    const estimated = scenesOf({ script: mockScript(3), storyboard: null });
    expect(estimated.every((scene) => !scene.measured)).toBe(true);
    expect(estimated[1]?.startMs).toBe(estimated[0]?.endMs);
  });

  it("has none without a script or storyboard", () => {
    expect(scenesOf({ script: null, storyboard: null })).toEqual([]);
  });

  it("finds the scene under the playhead", () => {
    const scenes = [
      { startMs: 0, endMs: 1000 },
      { startMs: 1000, endMs: 2500 },
      { startMs: 2500, endMs: 4000 },
    ];
    expect(sceneAt(scenes, 0)).toBe(0);
    expect(sceneAt(scenes, 999)).toBe(0);
    expect(sceneAt(scenes, 1000)).toBe(1);
    expect(sceneAt(scenes, 3999)).toBe(2);
    expect(sceneAt(scenes, 4000)).toBe(-1);
    expect(sceneAt(scenes, -1)).toBe(-1);
    expect(sceneAt([], 10)).toBe(-1);
    // A gap between scenes is no scene.
    expect(
      sceneAt(
        [
          { startMs: 0, endMs: 10 },
          { startMs: 20, endMs: 30 },
        ],
        15,
      ),
    ).toBe(-1);
  });

  it("formats the clock and lengths", () => {
    expect(formatClock(7_900)).toBe("0:07.9");
    expect(formatClock(0)).toBe("0:00.0");
    expect(formatClock(64_040)).toBe("1:04.0");
    expect(formatClock(-5)).toBe("0:00.0");
    expect(formatLength(4_500)).toBe("4.5 s");
  });
});
