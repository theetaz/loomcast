/**
 * Cuts a stretch out of a rendered video in the browser, with mediabunny (WebCodecs). The API has
 * no ffmpeg and the studio agent works through a queue, while the browser already has the file.
 * mediabunny loads on the first cut, so it is not in the page's bundle.
 */

/** This browser can't cut the file: no WebCodecs, or nothing it can write. */
export class ClipUnsupportedError extends Error {
  constructor(message = "This browser can't cut clips.") {
    super(message);
    this.name = "ClipUnsupportedError";
  }
}

/** The cut was cancelled. */
export class ClipCancelledError extends Error {
  constructor() {
    super("The clip was cancelled.");
    this.name = "ClipCancelledError";
  }
}

/** Whether this browser has WebCodecs at all; without them nothing can be cut. */
export function clipsSupported(): boolean {
  return typeof globalThis.VideoDecoder !== "undefined";
}

/** Files larger than this are not cut here. */
export const CLIP_MAX_BYTES = 400 * 1000 * 1000;

export interface ClipResult {
  blob: Blob;
  /** The times actually cut: wider than asked when the picture could only be copied. */
  startMs: number;
  endMs: number;
}

/**
 * Cuts `[startMs, endMs)` out of `blob` as an MP4. A frame-exact cut re-encodes the picture, which
 * needs an H.264 encoder; without one the packets are copied from the keyframe before the start,
 * and the widened times are returned. Throws `ClipUnsupportedError` when neither works.
 */
export async function exportClip(options: {
  blob: Blob;
  startMs: number;
  endMs: number;
  onProgress?(fraction: number): void;
  signal?: AbortSignal;
}): Promise<ClipResult> {
  const { blob, startMs, endMs, onProgress, signal } = options;
  if (signal?.aborted) throw new ClipCancelledError();
  if (!clipsSupported()) throw new ClipUnsupportedError();

  const mb = await import("mediabunny");
  const exact = await mb.canEncode("avc").catch(() => false);
  const start = startMs / 1000;
  const end = endMs / 1000;

  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target });

  let cutStart = start;
  if (!exact) {
    // Copying can only start on a keyframe: find the one the copy will start from.
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new ClipUnsupportedError("The file has no picture to cut.");
    const key = await new mb.EncodedPacketSink(video).getKeyPacket(start);
    cutStart = Math.min(start, key?.timestamp ?? 0);
  }

  const conversion = await mb.Conversion.init({
    input,
    output,
    trim: { start, end },
    showWarnings: false,
    ...(exact
      ? { video: { forceTranscode: true } }
      : { copy: { mode: "forced" as const, boundaryPolicy: "expand" as const } }),
  });
  if (!conversion.isValid) throw new ClipUnsupportedError();

  const abort = () => void conversion.cancel();
  signal?.addEventListener("abort", abort, { once: true });
  if (onProgress) conversion.onProgress = (fraction) => onProgress(fraction);
  try {
    await conversion.execute();
  } catch (error) {
    if (signal?.aborted) throw new ClipCancelledError();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
  if (signal?.aborted) throw new ClipCancelledError();
  const buffer = target.buffer;
  if (!buffer) throw new ClipUnsupportedError();
  return {
    blob: new Blob([buffer], { type: "video/mp4" }),
    startMs: Math.round(cutStart * 1000),
    endMs,
  };
}

/** `toast-lands-v2-scene-03-7.9s-12.4s.mp4`. */
export function clipFilename(
  title: string,
  versionNo: number,
  sceneIndex: number,
  startMs: number,
  endMs: number,
): string {
  const slug =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "video";
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  const scene = String(sceneIndex + 1).padStart(2, "0");
  return `${slug}-v${versionNo}-scene-${scene}-${seconds(startMs)}-${seconds(endMs)}.mp4`;
}

/** The last file fetched for cutting, so a second clip of the same video does not download it again. */
let cached: { assetId: string; blob: Blob } | null = null;

/**
 * The file behind `url`, from the one-entry cache when it is the same asset. Refuses files over
 * `CLIP_MAX_BYTES`. `onProgress` gets the share downloaded when the size is known.
 */
export async function fetchForClip(
  assetId: string,
  url: string,
  options: { onProgress?(fraction: number): void; signal?: AbortSignal } = {},
): Promise<Blob> {
  if (cached?.assetId === assetId) return cached.blob;
  const response = await fetch(url, { signal: options.signal });
  if (!response.ok) throw new Error(`The file couldn't be downloaded (${response.status}).`);
  const total = Number(response.headers.get("content-length")) || 0;
  if (total > CLIP_MAX_BYTES) throw new ClipTooLargeError();
  let blob: Blob;
  if (response.body && total > 0 && options.onProgress) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (received > CLIP_MAX_BYTES) throw new ClipTooLargeError();
      options.onProgress(received / total);
    }
    blob = new Blob(chunks as BlobPart[], {
      type: response.headers.get("content-type") ?? "video/mp4",
    });
  } else {
    blob = await response.blob();
  }
  if (blob.size > CLIP_MAX_BYTES) throw new ClipTooLargeError();
  cached = { assetId, blob };
  return blob;
}

/** The file is over `CLIP_MAX_BYTES`. */
export class ClipTooLargeError extends Error {
  constructor() {
    super("This file is too large to cut here. Download the full video.");
    this.name = "ClipTooLargeError";
  }
}

/** Forgets the cached file, for tests. */
export function clearClipCache() {
  cached = null;
}
