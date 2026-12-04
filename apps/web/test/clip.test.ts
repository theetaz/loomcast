import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  canEncode: true,
  isValid: true,
  keyTimestamp: 7.5,
  init: [] as Record<string, unknown>[],
  cancelled: 0,
  progress: [0.25, 0.5, 1],
  /** Resolves `execute`; tests that abort hold it open. */
  hold: null as Promise<void> | null,
}));

vi.mock("mediabunny", () => {
  class Input {
    constructor(readonly options: unknown) {}
    async getPrimaryVideoTrack() {
      return { kind: "video" };
    }
  }
  class Output {
    constructor(readonly options: unknown) {}
  }
  class BufferTarget {
    buffer: ArrayBuffer | null = new ArrayBuffer(16);
  }
  class BlobSource {
    constructor(readonly blob: Blob) {}
  }
  class Mp4OutputFormat {}
  class EncodedPacketSink {
    async getKeyPacket(timestamp: number) {
      return { timestamp: Math.min(timestamp, state.keyTimestamp) };
    }
  }
  class Conversion {
    onProgress?: (fraction: number) => void;
    isValid = state.isValid;
    static async init(options: Record<string, unknown>) {
      state.init.push(options);
      return new Conversion();
    }
    async execute() {
      for (const fraction of state.progress) this.onProgress?.(fraction);
      if (state.hold) await state.hold;
      if (this.cancelledAt) throw new Error("ConversionCanceledError");
    }
    cancelledAt = 0;
    async cancel() {
      state.cancelled += 1;
      this.cancelledAt = Date.now();
    }
  }
  return {
    ALL_FORMATS: [],
    BlobSource,
    BufferTarget,
    Conversion,
    EncodedPacketSink,
    Input,
    Mp4OutputFormat,
    Output,
    canEncode: async () => state.canEncode,
  };
});

const {
  ClipCancelledError,
  ClipTooLargeError,
  ClipUnsupportedError,
  clearClipCache,
  clipFilename,
  exportClip,
  fetchForClip,
} = await import("@/features/player/clip");

const blob = new Blob([new Uint8Array(32)], { type: "video/mp4" });

beforeEach(() => {
  Object.assign(state, {
    canEncode: true,
    isValid: true,
    keyTimestamp: 7.5,
    init: [],
    cancelled: 0,
    progress: [0.25, 0.5, 1],
    hold: null,
  });
  vi.stubGlobal("VideoDecoder", class {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearClipCache();
});

describe("exportClip", () => {
  it("re-encodes the picture for a frame-exact cut, with the trim in seconds", async () => {
    const progress: number[] = [];
    const clip = await exportClip({
      blob,
      startMs: 7900,
      endMs: 12_400,
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(state.init[0]).toMatchObject({
      trim: { start: 7.9, end: 12.4 },
      video: { forceTranscode: true },
    });
    expect(progress).toEqual([0.25, 0.5, 1]);
    expect(clip).toMatchObject({ startMs: 7900, endMs: 12_400 });
    expect(clip.blob.type).toBe("video/mp4");
  });

  it("copies from the keyframe before the start without an encoder, and says so", async () => {
    state.canEncode = false;
    const clip = await exportClip({ blob, startMs: 7900, endMs: 12_400 });
    expect(state.init[0]).toMatchObject({
      trim: { start: 7.9, end: 12.4 },
      copy: { mode: "forced", boundaryPolicy: "expand" },
    });
    expect(clip.startMs).toBe(7500);
    expect(clip.endMs).toBe(12_400);
  });

  it("refuses when the conversion can't run, or without WebCodecs", async () => {
    state.isValid = false;
    await expect(exportClip({ blob, startMs: 0, endMs: 1000 })).rejects.toBeInstanceOf(
      ClipUnsupportedError,
    );
    vi.stubGlobal("VideoDecoder", undefined);
    await expect(exportClip({ blob, startMs: 0, endMs: 1000 })).rejects.toBeInstanceOf(
      ClipUnsupportedError,
    );
  });

  it("cancels the conversion when aborted", async () => {
    let release = () => {};
    state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const running = exportClip({
      blob,
      startMs: 0,
      endMs: 1000,
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    const settled = expect(running).rejects.toBeInstanceOf(ClipCancelledError);
    release();
    await settled;
    expect(state.cancelled).toBe(1);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      exportClip({ blob, startMs: 0, endMs: 1000, signal: aborted.signal }),
    ).rejects.toBeInstanceOf(ClipCancelledError);
  });
});

describe("clip files", () => {
  it("names the file after the video, version, scene and times", () => {
    expect(clipFilename("Toast really does land butter-side down!", 2, 2, 7900, 12_400)).toBe(
      "toast-really-does-land-butter-side-down-v2-scene-03-7.9s-12.4s.mp4",
    );
    expect(clipFilename("Café crème", 1, 0, 0, 3000)).toBe("cafe-creme-v1-scene-01-0.0s-3.0s.mp4");
    expect(clipFilename("???", 1, 9, 0, 3000)).toBe("video-v1-scene-10-0.0s-3.0s.mp4");
  });

  it("downloads a video once for several clips and refuses one that is too large", async () => {
    const fetches = vi.fn(async () => new Response(blob, { headers: { "content-length": "32" } }));
    vi.stubGlobal("fetch", fetches);
    await fetchForClip("a", "https://media.test/a.mp4");
    await fetchForClip("a", "https://media.test/a.mp4");
    expect(fetches).toHaveBeenCalledTimes(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(blob, { headers: { "content-length": String(500 * 1000 * 1000) } }),
      ),
    );
    await expect(fetchForClip("b", "https://media.test/b.mp4")).rejects.toBeInstanceOf(
      ClipTooLargeError,
    );
  });
});
