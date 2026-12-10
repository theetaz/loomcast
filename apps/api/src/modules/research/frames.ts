import {
  type DropResearchFramesResponse,
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_FRAME_LIMITS,
  type ResearchUsage,
  type UpdateResearchSettingsRequest,
  type UploadInstructions,
} from "@loomcast/contracts";
import {
  assets,
  researchAccounts,
  researchPostIntel,
  researchSettings,
  researchVideos,
} from "@loomcast/db";
import { and, asc, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { type Executor, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import type { AssetActor } from "../assets/service";
import type { StudioActor } from "../studio/actor";
import { localDay, metricsSettings, researchLimits, tasksDue } from "./budget";
import { archivedWorkspace, type ResearchContext } from "./context";
import type { IngestService } from "./ingest";
import { mediaUsage } from "./media";
import type { PostsService } from "./posts";
import type { TasksService } from "./tasks";

// Covers and keyframe sprites of extracted posts (spec 8a, 10a): two small WebP objects per post,
// asset kind `research_frame`, uploaded only by a research job's token. A workspace's frames stay
// within its budget (2 GB by default): past it new sprites are refused and covers still kept, and
// the oldest sprites of posts that are not breakouts can be dropped.

/** The two frames of a post, by the file name each is stored under. */
const FILENAMES = { cover: "cover.webp", sprite: "keyframes.webp" } as const;
export type FrameName = keyof typeof FILENAMES;

/** Where `drop-oldest` stops by default: back under this share of the budget. */
const DROP_TARGET_SHARE = 0.9;

export interface PutFrameInput {
  frame: FrameName;
  mime: "image/webp";
  bytes: number;
  sha256: string;
  width: number;
  height: number;
}

export interface FramesService {
  /** Starts the upload of one frame of the task's post. See `research.put_frames`. */
  putFrame(
    taskId: string,
    input: PutFrameInput,
    actor: StudioActor,
  ): Promise<{ assetId: string; upload: UploadInstructions | null }>;
  /** Verifies uploaded frames and attaches them to the post's intel. See `research.finalize_frames`. */
  finalizeFrames(
    taskId: string,
    assetIds: readonly string[],
    actor: StudioActor,
  ): Promise<{
    frames: { assetId: string; frame: FrameName; status: "pending" | "ready" | "failed" }[];
  }>;
}

export interface UsageService {
  get(workspaceId: string, executor?: Executor): Promise<ResearchUsage | null>;
  /** Research settings: the two daily caps and the numbers refresh. 409 for an archived workspace. */
  update(
    workspaceId: string,
    input: UpdateResearchSettingsRequest,
    actor: StudioActor,
  ): Promise<ResearchUsage | null>;
  /**
   * Drops the oldest sprites of posts that are not breakouts (outlier under 3) until `freeBytes`
   * are freed, by default until the frames are back under 90% of the budget. Covers stay; the
   * dropped objects are deleted by the assets cleanup.
   */
  dropFrames(
    workspaceId: string,
    input: { freeBytes?: number | undefined },
    actor: StudioActor,
  ): Promise<DropResearchFramesResponse | null>;
}

/** Bytes of the frames the workspace's intel rows hold (covers and sprites). */
export async function framesBytes(executor: Executor, workspaceId: string): Promise<number> {
  const [row] = await executor
    .select({ total: sql<number>`coalesce(sum(${assets.bytes}), 0)`.mapWith(Number) })
    .from(researchPostIntel)
    .innerJoin(
      assets,
      or(
        eq(assets.id, researchPostIntel.coverAssetId),
        eq(assets.id, researchPostIntel.spriteAssetId),
      ),
    )
    .where(and(eq(researchPostIntel.workspaceId, workspaceId), eq(assets.status, "ready")));
  return row?.total ?? 0;
}

function assetActor(actor: StudioActor): AssetActor {
  if (actor.kind !== "token")
    throw conflict("Only a research job uploads frames.", { reason: "not_your_task" });
  return { kind: "token", id: actor.tokenId, userId: actor.userId, jobId: actor.jobId ?? null };
}

export function createFramesService(
  ctx: ResearchContext,
  ingest: Pick<IngestService, "ownTask">,
  tasks: Pick<TasksService, "update" | "row">,
  posts: Pick<PostsService, "announce">,
): FramesService & { usage: UsageService } {
  const { db, clock } = ctx;

  async function usage(
    workspaceId: string,
    executor: Executor = db,
  ): Promise<ResearchUsage | null> {
    const workspace = await ctx.workspace(executor, workspaceId);
    if (workspace === null) return null;
    const now = clock.now();
    const day = localDay(now, workspace.timeZone);
    const [limits, listings, extractions, bytes, pages, metrics, media] = await Promise.all([
      researchLimits(executor, workspaceId),
      tasksDue(executor, workspaceId, "list", day.start, day.end),
      tasksDue(executor, workspaceId, "extract", day.start, day.end),
      framesBytes(executor, workspaceId),
      executor
        .select({ total: count() })
        .from(researchAccounts)
        .where(
          and(
            eq(researchAccounts.workspaceId, workspaceId),
            inArray(researchAccounts.status, ["active", "paused"]),
          ),
        ),
      metricsSettings(executor, workspaceId),
      mediaUsage(executor, workspaceId),
    ]);
    return {
      listingsToday: listings,
      extractionsToday: extractions,
      framesBytes: bytes,
      pages: pages[0]?.total ?? 0,
      limits,
      resetsAt: day.end.toISOString(),
      metrics,
      media,
    };
  }

  async function announceUsage(executor: Executor, workspaceId: string) {
    const current = await usage(workspaceId, executor);
    if (current !== null) {
      ctx.publish(executor, {
        type: "research.usage.changed",
        payload: { workspaceId, usage: current },
      });
    }
  }

  return {
    async putFrame(taskId, input, actor) {
      const cap =
        input.frame === "cover"
          ? RESEARCH_FRAME_LIMITS.coverBytes
          : RESEARCH_FRAME_LIMITS.spriteBytes;
      if (input.bytes > cap) {
        throw validationFailed([
          { path: "bytes", message: `A ${input.frame} is at most ${cap} bytes` },
        ]);
      }
      const owner = assetActor(actor);
      const { task, workspaceId } = await transaction(db, async (tx) => {
        const task = await ingest.ownTask(tx, taskId, actor, "extract");
        const [intel] =
          task.videoId === null
            ? []
            : await tx
                .select({ videoId: researchPostIntel.videoId })
                .from(researchPostIntel)
                .where(eq(researchPostIntel.videoId, task.videoId));
        if (intel === undefined) {
          throw conflict("Send the post's intel before its frames.", { reason: "intel_missing" });
        }
        if (input.frame === "sprite") {
          const limits = await researchLimits(tx, task.workspaceId);
          if ((await framesBytes(tx, task.workspaceId)) + input.bytes > limits.framesBytes) {
            await tasks.update(tx, task, {
              warnings: [
                ...task.warnings.filter((w) => w.code !== "sprite_skipped"),
                {
                  code: "sprite_skipped",
                  message: "The workspace's frames budget is used up; the cover was kept.",
                },
              ],
            });
            return { task, workspaceId: null };
          }
        }
        return { task, workspaceId: task.workspaceId };
      });
      if (workspaceId === null) {
        throw conflict("The workspace's frames budget is used up. Covers are still kept.", {
          reason: "frames_budget",
        });
      }
      const created = await ctx.deps.assets.createUpload(
        {
          workspaceId,
          kind: "research_frame",
          filename: FILENAMES[input.frame],
          mime: input.mime,
          bytes: input.bytes,
          sha256: input.sha256,
        },
        { ...owner, jobId: owner.jobId ?? task.jobId },
      );
      return { assetId: created.asset.id, upload: created.upload };
    },

    async finalizeFrames(taskId, assetIds, actor) {
      const owner = assetActor(actor);
      const task = await transaction(db, (tx) => ingest.ownTask(tx, taskId, actor, "extract"));
      const frames: {
        assetId: string;
        frame: FrameName;
        status: "pending" | "ready" | "failed";
      }[] = [];
      for (const assetId of assetIds) {
        const row = await ctx.deps.assets.getRow(assetId);
        if (row === null || row.kind !== "research_frame" || row.workspaceId !== task.workspaceId) {
          throw notFound("No frame upload of this task has that id.");
        }
        const finalized = await ctx.deps.assets.finalize(assetId, {}, owner);
        const frame: FrameName = row.filename === FILENAMES.sprite ? "sprite" : "cover";
        // Frames are never archived; any status but pending or ready reads as failed here.
        const status = finalized?.status;
        frames.push({
          assetId,
          frame,
          status: status === "ready" || status === "pending" ? status : "failed",
        });
      }
      await transaction(db, async (tx) => {
        if (task.videoId === null) return;
        const set: { coverAssetId?: string; spriteAssetId?: string } = {};
        for (const frame of frames) {
          if (frame.status !== "ready") continue;
          if (frame.frame === "cover") set.coverAssetId = frame.assetId;
          else set.spriteAssetId = frame.assetId;
        }
        if (Object.keys(set).length === 0) return;
        await tx
          .update(researchPostIntel)
          .set(set)
          .where(eq(researchPostIntel.videoId, task.videoId));
        await posts.announce(tx, [task.videoId]);
        await announceUsage(tx, task.workspaceId);
      });
      return { frames };
    },

    usage: {
      get: usage,

      async update(workspaceId, input, _actor) {
        return transaction(db, async (tx) => {
          const workspace = await ctx.workspace(tx, workspaceId);
          if (workspace === null) return null;
          if (workspace.archived) throw archivedWorkspace();
          const set = {
            ...(input.listingsPerDay === undefined ? {} : { listingsPerDay: input.listingsPerDay }),
            ...(input.extractionsPerDay === undefined
              ? {}
              : { extractionsPerDay: input.extractionsPerDay }),
            ...(input.metricsRefreshMinutes === undefined
              ? {}
              : { metricsRefreshMinutes: input.metricsRefreshMinutes }),
            ...(input.metricsWindowDays === undefined
              ? {}
              : { metricsWindowDays: input.metricsWindowDays }),
            updatedAt: clock.now(),
          };
          await tx
            .insert(researchSettings)
            .values({ workspaceId, ...set })
            .onConflictDoUpdate({ target: researchSettings.workspaceId, set });
          await announceUsage(tx, workspaceId);
          return usage(workspaceId, tx);
        });
      },

      async dropFrames(workspaceId, input, _actor) {
        return transaction(db, async (tx) => {
          const workspace = await ctx.workspace(tx, workspaceId);
          if (workspace === null) return null;
          const limits = await researchLimits(tx, workspaceId);
          const used = await framesBytes(tx, workspaceId);
          const goal =
            input.freeBytes ??
            Math.max(0, used - Math.floor(limits.framesBytes * DROP_TARGET_SHARE));
          const candidates = await tx
            .select({ videoId: researchPostIntel.videoId, assetId: assets.id, bytes: assets.bytes })
            .from(researchPostIntel)
            .innerJoin(assets, eq(assets.id, researchPostIntel.spriteAssetId))
            .innerJoin(researchVideos, eq(researchVideos.id, researchPostIntel.videoId))
            .where(
              and(
                eq(researchPostIntel.workspaceId, workspaceId),
                isNotNull(researchPostIntel.spriteAssetId),
                sql`coalesce(${researchVideos.outlierScore}, 0) < ${RESEARCH_BREAKOUT_OUTLIER}`,
              ),
            )
            .orderBy(asc(researchPostIntel.updatedAt), asc(researchPostIntel.videoId));
          let freed = 0;
          const dropped: { videoId: string; assetId: string }[] = [];
          for (const candidate of candidates) {
            if (freed >= goal) break;
            freed += candidate.bytes;
            dropped.push(candidate);
          }
          if (dropped.length > 0) {
            await tx
              .update(researchPostIntel)
              .set({ spriteAssetId: null })
              .where(
                inArray(
                  researchPostIntel.videoId,
                  dropped.map((d) => d.videoId),
                ),
              );
            // Failed assets lose their objects in the next assets cleanup.
            await tx
              .update(assets)
              .set({ status: "failed" })
              .where(
                inArray(
                  assets.id,
                  dropped.map((d) => d.assetId),
                ),
              );
            await posts.announce(
              tx,
              dropped.map((d) => d.videoId),
            );
            await announceUsage(tx, workspaceId);
          }
          const after = await usage(workspaceId, tx);
          if (after === null) return null;
          return { droppedSprites: dropped.length, freedBytes: freed, usage: after };
        });
      },
    },
  };
}
