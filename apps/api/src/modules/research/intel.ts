import {
  type PostIntel,
  type PostIntelFrame,
  PostIntelSchema,
  type PostIntelShot,
  type StoredPostIntel,
} from "@loomcast/contracts";
import {
  type ResearchFrameRow,
  type ResearchPostIntelRow,
  type ResearchPostShotRow,
  type ResearchVideoRow,
  researchFrames,
  researchPostIntel,
  researchPostShots,
  researchVideos,
} from "@loomcast/db";
import { asc, eq } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { conflict, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";

// `PostIntel` v1 in and out of its rows: hashes travel as 16 hex digits and are stored as signed
// 64-bit integers, the style vector as 48 little-endian float32 values (192 bytes) and a frame's
// 3 × 3 text layout as nine bytes (share × 255).

/** 16 hex digits as the signed 64-bit integer Postgres stores. */
export function hashToBigint(hex: string): bigint {
  return BigInt.asIntN(64, BigInt(`0x${hex}`));
}

/** A stored signed 64-bit hash as 16 lowercase hex digits. */
export function bigintToHash(value: bigint): string {
  return BigInt.asUintN(64, value).toString(16).padStart(16, "0");
}

export function styleVecToBytes(values: readonly number[]): Buffer {
  const buffer = Buffer.alloc(values.length * 4);
  for (const [i, value] of values.entries()) buffer.writeFloatLE(value, i * 4);
  return buffer;
}

export function bytesToStyleVec(buffer: Buffer): number[] {
  const values: number[] = [];
  for (let i = 0; i + 4 <= buffer.length; i += 4) {
    values.push(Math.round(buffer.readFloatLE(i) * 10_000) / 10_000);
  }
  return values;
}

export function layoutToBytes(shares: readonly number[]): Buffer {
  return Buffer.from(shares.map((share) => Math.round(Math.min(1, Math.max(0, share)) * 255)));
}

export function bytesToLayout(buffer: Buffer): number[] {
  return [...buffer].map((byte) => Math.round((byte / 255) * 1_000) / 1_000);
}

/** Validates an intel as the server stores it: 400 `validation_failed` with paths otherwise. */
export function parseIntel(value: unknown): PostIntel {
  const parsed = PostIntelSchema.safeParse(value);
  if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
  return parsed.data;
}

export interface IntelOrigin {
  deviceId?: string | null;
  studioRunId?: string | null;
  now: Date;
}

/**
 * Stores one post's intel in `executor` (a transaction): the intel row, the post's shots and
 * frames replaced whole, the post `done` with its hook and length filled in when unknown. The same
 * intel version from the same `cm` again is a no-op (`written: false`). 409 `wrong_post` when the
 * intel describes another post.
 */
export async function storeIntel(
  executor: Executor,
  post: ResearchVideoRow,
  intel: PostIntel,
  origin: IntelOrigin,
): Promise<{ written: boolean }> {
  if (
    intel.source.platform !== post.platform ||
    (intel.source.externalId !== null && intel.source.externalId !== post.externalId)
  ) {
    throw conflict("The intel describes another post.", { reason: "wrong_post" });
  }
  const [existing] = await executor
    .select({
      intelVersion: researchPostIntel.intelVersion,
      cmVersion: researchPostIntel.cmVersion,
    })
    .from(researchPostIntel)
    .where(eq(researchPostIntel.videoId, post.id))
    .for("update");
  if (
    existing !== undefined &&
    existing.intelVersion === intel.intelVersion &&
    existing.cmVersion === intel.cmVersion
  ) {
    return { written: false };
  }
  const values = {
    workspaceId: post.workspaceId,
    intelVersion: intel.intelVersion,
    depth: intel.depth,
    reviewed: intel.reviewed,
    durationS: intel.durationS,
    aspect: intel.aspect,
    language: intel.language,
    transcript: intel.transcript,
    lines: intel.lines,
    hook: intel.hook,
    beats: intel.beats,
    pacing: intel.pacing,
    textStyle: intel.textStyle,
    captions: intel.captions,
    voice: intel.voice,
    music: intel.music,
    sfx: intel.sfx,
    madeWith: intel.madeWith,
    palette: intel.palette,
    cta: intel.cta,
    summary: intel.summary,
    takeaways: intel.takeaways,
    engagement: intel.engagement,
    warnings: intel.warnings,
    hookPhash: intel.hookPhash === null ? null : hashToBigint(intel.hookPhash),
    styleVec: intel.styleVec === null ? null : styleVecToBytes(intel.styleVec),
    spriteLayout: intel.spriteLayout,
    cmVersion: intel.cmVersion,
    deviceId: origin.deviceId ?? null,
    studioRunId: origin.studioRunId ?? null,
    updatedAt: origin.now,
  };
  await executor
    .insert(researchPostIntel)
    .values({ videoId: post.id, ...values })
    .onConflictDoUpdate({ target: researchPostIntel.videoId, set: values });
  await executor.delete(researchPostShots).where(eq(researchPostShots.videoId, post.id));
  await executor.delete(researchFrames).where(eq(researchFrames.videoId, post.id));
  if (intel.shots.length > 0) {
    await executor.insert(researchPostShots).values(
      intel.shots.map((shot) => ({
        videoId: post.id,
        idx: shot.idx,
        startS: shot.startS,
        endS: shot.endS,
        madeWith: shot.madeWith,
        route: shot.route,
        role: shot.role,
        shows: shot.shows,
        camera: shot.camera,
        transition: shot.transition,
        onScreenText: shot.onScreenText,
        confidence: shot.confidence,
      })),
    );
  }
  if (intel.frames.length > 0) {
    await executor.insert(researchFrames).values(
      intel.frames.map((frame) => ({
        videoId: post.id,
        workspaceId: post.workspaceId,
        idx: frame.idx,
        shotIdx: frame.shotIdx,
        tS: frame.tS,
        role: frame.role,
        phash: hashToBigint(frame.phash),
        dhash: hashToBigint(frame.dhash),
        palette: frame.palette,
        textDensity: frame.textDensity,
        layout: layoutToBytes(frame.layout),
        textSource: frame.textSource,
      })),
    );
  }
  await executor
    .update(researchVideos)
    .set({
      extractStatus: "done",
      extractError: null,
      hook: post.hook ?? intel.hook?.words.slice(0, 500) ?? null,
      durationS: post.durationS ?? intel.durationS,
      checkedAt: origin.now,
    })
    .where(eq(researchVideos.id, post.id));
  return { written: true };
}

export function toPostIntelShot(row: ResearchPostShotRow): PostIntelShot {
  return {
    idx: row.idx,
    startS: row.startS,
    endS: row.endS,
    madeWith: row.madeWith,
    route: row.route,
    role: row.role,
    shows: row.shows,
    camera: row.camera,
    transition: row.transition,
    onScreenText: row.onScreenText,
    confidence: row.confidence,
  };
}

export function toPostIntelFrame(row: ResearchFrameRow): PostIntelFrame {
  return {
    idx: row.idx,
    shotIdx: row.shotIdx,
    tS: row.tS,
    role: row.role,
    phash: bigintToHash(row.phash),
    dhash: bigintToHash(row.dhash),
    palette: row.palette as PostIntelFrame["palette"],
    textDensity: row.textDensity ?? 0,
    layout: row.layout === null ? Array(9).fill(0) : bytesToLayout(row.layout),
    textSource: row.textSource === "ocr" ? "ocr" : "heuristic",
  };
}

/** The stored intel of a post (without shots and frames), with the post's identity as its source. */
export function toStoredIntel(
  row: ResearchPostIntelRow,
  post: ResearchVideoRow,
  handle: string,
): StoredPostIntel {
  return {
    intelVersion: 1,
    depth: row.depth,
    reviewed: row.reviewed,
    source: { platform: post.platform, url: post.url ?? "", externalId: post.externalId, handle },
    durationS: row.durationS ?? 0,
    aspect: row.aspect,
    language: row.language,
    transcript: row.transcript,
    lines: row.lines as StoredPostIntel["lines"],
    hook: row.hook as StoredPostIntel["hook"],
    beats: row.beats as StoredPostIntel["beats"],
    pacing: (row.pacing ?? {
      shots: 0,
      avgShotS: null,
      cutsPerMinute: null,
      wordsPerMinute: null,
      speechShare: null,
    }) as StoredPostIntel["pacing"],
    textStyle: row.textStyle as StoredPostIntel["textStyle"],
    captions: row.captions as StoredPostIntel["captions"],
    voice: row.voice as StoredPostIntel["voice"],
    music: row.music as StoredPostIntel["music"],
    sfx: row.sfx as StoredPostIntel["sfx"],
    madeWith: row.madeWith,
    palette: row.palette as StoredPostIntel["palette"],
    cta: row.cta as StoredPostIntel["cta"],
    summary: row.summary,
    takeaways: row.takeaways,
    engagement: row.engagement as StoredPostIntel["engagement"],
    hookPhash: row.hookPhash === null ? null : bigintToHash(row.hookPhash),
    styleVec: row.styleVec === null ? null : bytesToStyleVec(row.styleVec),
    spriteLayout: row.spriteLayout,
    cmVersion: row.cmVersion ?? "unknown",
    warnings: row.warnings,
    extractedAt: row.updatedAt.toISOString(),
    studioRunId: row.studioRunId,
  };
}

/** The intel, shots and frames of a post, or nulls and empty lists. */
export async function loadIntel(executor: Executor, post: ResearchVideoRow, handle: string) {
  const [[intel], shots, frames] = await Promise.all([
    executor.select().from(researchPostIntel).where(eq(researchPostIntel.videoId, post.id)),
    executor
      .select()
      .from(researchPostShots)
      .where(eq(researchPostShots.videoId, post.id))
      .orderBy(asc(researchPostShots.idx)),
    executor
      .select()
      .from(researchFrames)
      .where(eq(researchFrames.videoId, post.id))
      .orderBy(asc(researchFrames.idx)),
  ]);
  return {
    row: intel ?? null,
    intel: intel === undefined ? null : toStoredIntel(intel, post, handle),
    shots: shots.map(toPostIntelShot),
    frames: frames.map(toPostIntelFrame),
  };
}
