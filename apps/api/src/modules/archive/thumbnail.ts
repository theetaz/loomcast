import { spawn } from "node:child_process";

// The archive thumbnail: one WebP frame, 480 px on the long edge at quality 70 (about 20 to 40 KB),
// read by ffmpeg straight from a presigned URL, so the video is never downloaded whole. ffmpeg is
// optional: without it the thumbnail is skipped and the archive goes on.

export interface ThumbnailInput {
  /** A URL ffmpeg can read the video from (a presigned GET). */
  url: string;
  durationMs: number | null;
  /** A photo: the frame is the picture itself, with no seek. */
  still?: boolean;
  signal?: AbortSignal;
}

/** Makes a WebP frame; null when no frame could be made (ffmpeg missing or the video unreadable). */
export type ThumbnailMaker = (input: ThumbnailInput) => Promise<ThumbnailResult>;

export type ThumbnailResult =
  | { ok: true; webp: Buffer }
  | { ok: false; reason: "ffmpeg_missing" | "failed" };

/** Longest edge of the thumbnail, in pixels. */
export const THUMBNAIL_EDGE = 480;
const TIMEOUT_MS = 60_000;
const MAX_BYTES = 2 * 1024 * 1024;

/** Where the frame is taken: 1 s in, or the middle of a clip shorter than 2 s. */
export function thumbnailSeekSeconds(durationMs: number | null): number {
  if (durationMs === null || durationMs >= 2_000) {
    return 1;
  }
  return Math.max(0, durationMs / 2000);
}

/** ffmpeg on the PATH (`ffmpeg` in the API image). */
export function ffmpegThumbnailMaker(binary = "ffmpeg"): ThumbnailMaker {
  return ({ url, durationMs, still, signal }) =>
    new Promise((resolve) => {
      const scale = `scale='if(gt(iw,ih),${THUMBNAIL_EDGE},-2)':'if(gt(iw,ih),-2,${THUMBNAIL_EDGE})'`;
      const child = spawn(
        binary,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          ...(still === true ? [] : ["-ss", thumbnailSeekSeconds(durationMs).toFixed(3)]),
          "-i",
          url,
          "-frames:v",
          "1",
          "-vf",
          scale,
          "-c:v",
          "libwebp",
          "-quality",
          "70",
          "-f",
          "webp",
          "pipe:1",
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const finish = (result: ThumbnailResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ ok: false, reason: "failed" });
      }, TIMEOUT_MS);
      const onAbort = () => {
        child.kill("SIGKILL");
        finish({ ok: false, reason: "failed" });
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          child.kill("SIGKILL");
          finish({ ok: false, reason: "failed" });
          return;
        }
        chunks.push(chunk);
      });
      child.on("error", (error: NodeJS.ErrnoException) => {
        finish({ ok: false, reason: error.code === "ENOENT" ? "ffmpeg_missing" : "failed" });
      });
      child.on("close", (code) => {
        const webp = Buffer.concat(chunks);
        finish(
          code === 0 && webp.length > 0 ? { ok: true, webp } : { ok: false, reason: "failed" },
        );
      });
    });
}
