import {
  type PostIntel,
  PostIntelSchema,
  parseResearchProfile,
  RESEARCH_FRAME_LIMITS,
  researchExternalIdFromUrl,
  researchProfileUrl,
  type StudioRunWarning,
} from "@loomcast/contracts";
import {
  assets,
  type ResearchAccountRow,
  researchAccounts,
  researchPostIntel,
  researchVideos,
  type StudioRunRow,
  studioArtifacts,
  studioSources,
} from "@loomcast/db";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { Transaction } from "../../lib/db";
import { HttpError } from "../../lib/errors";
import { researchLimits } from "./budget";
import type { ResearchContext } from "./context";
import { framesBytes } from "./frames";
import { storeIntel } from "./intel";
import type { PagesService } from "./pages";
import type { PostsService } from "./posts";
import { recomputeAccounts, upsertVideos } from "./store";

/** The artifact role of an analysis's research intel (`cm analyze --intel`). */
export const ANALYSIS_INTEL_ROLE = "analysis.intel";
/** The artifact role of an analysis's keyframe sprite. */
export const ANALYSIS_KEYFRAMES_ROLE = "analysis.keyframes";

export type AnalysisIngest = { videoId: string } | { warning: StudioRunWarning };

export interface StudioResearch {
  /**
   * Stores the research intel of a succeeded analysis (`cm.analyze`) or eye review run (spec
   * 12b, "Studio"), in the transaction that ended it: the post is created or found by its
   * platform id, its page created as a `suggested` page when the workspace does not have it, and
   * the intel written with `studio_run_id` set; the run's keyframe sprite becomes the post's
   * sprite (the same stored object) while the frames budget allows. An intel that does not parse,
   * or names no page, answers a run warning (`intel_invalid`) and writes nothing; the run still
   * succeeds.
   */
  ingestAnalysis(tx: Transaction, run: StudioRunRow, intelText: string): Promise<AnalysisIngest>;
  /**
   * `ingestAnalysis` with the run's own `analysis.intel` artifact; null when the run has none
   * (an older `cm`, or a run that asked for no intel).
   */
  ingestRun(tx: Transaction, run: StudioRunRow): Promise<AnalysisIngest | null>;
}

const invalid = (message: string): AnalysisIngest => ({
  warning: { code: "intel_invalid", message: message.slice(0, 300) },
});

/** Whether a run's outputs are an analysis whose intel research keeps. */
export function isAnalysisRun(run: Pick<StudioRunRow, "kind" | "tool">): boolean {
  return run.kind === "review" || (run.kind === "tool" && run.tool === "cm.analyze");
}

function parseIntelText(text: string): PostIntel | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "The analysis's intel is not JSON, so it was not stored as research.";
  }
  const parsed = PostIntelSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue === undefined ? "" : ` at ${issue.path.join(".") || "the top"}`;
    return `The analysis's intel does not match PostIntel v1${path}, so it was not stored as research.`;
  }
  return parsed.data;
}

export function createStudioResearch(
  ctx: ResearchContext,
  pages: Pick<PagesService, "announce">,
  posts: Pick<PostsService, "announce">,
): StudioResearch {
  const { clock } = ctx;

  /** The workspace's page of the intel's post, created as a suggestion when unknown. */
  async function pageFor(
    tx: Transaction,
    workspaceId: string,
    intel: PostIntel,
  ): Promise<ResearchAccountRow | null> {
    const { platform } = intel.source;
    const handle =
      intel.source.handle?.replace(/^@/, "").toLowerCase() ??
      parseResearchProfile(intel.source.url, platform)?.handle ??
      null;
    if (handle === null || handle === "") return null;
    const [existing] = await tx
      .select()
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          eq(researchAccounts.platform, platform),
          eq(researchAccounts.handle, handle),
        ),
      );
    if (existing !== undefined) return existing;
    const [created] = await tx
      .insert(researchAccounts)
      .values({
        workspaceId,
        platform,
        handle,
        profileUrl: researchProfileUrl(platform, handle),
        source: "discovered",
        status: "suggested",
        refreshCadence: "weekly",
        extractPolicy: "breakouts",
        nextRefreshAt: null,
        updatedAt: clock.now(),
      })
      .onConflictDoNothing()
      .returning();
    if (created !== undefined) return created;
    // Created at the same time by another analysis.
    const [raced] = await tx
      .select()
      .from(researchAccounts)
      .where(
        and(
          eq(researchAccounts.workspaceId, workspaceId),
          eq(researchAccounts.platform, platform),
          eq(researchAccounts.handle, handle),
        ),
      );
    return raced ?? null;
  }

  /** The run's keyframe sprite as a research frame on the same stored object, within budget. */
  async function attachSprite(
    tx: Transaction,
    run: StudioRunRow,
    workspaceId: string,
    videoId: string,
  ) {
    const [sprite] = await tx
      .select({ asset: assets })
      .from(studioArtifacts)
      .innerJoin(assets, eq(assets.id, studioArtifacts.assetId))
      .where(
        and(eq(studioArtifacts.runId, run.id), eq(studioArtifacts.role, ANALYSIS_KEYFRAMES_ROLE)),
      )
      .orderBy(asc(studioArtifacts.position))
      .limit(1);
    const stored = sprite?.asset;
    if (
      stored === undefined ||
      stored.status !== "ready" ||
      stored.mime !== "image/webp" ||
      stored.bytes > RESEARCH_FRAME_LIMITS.spriteBytes
    ) {
      return;
    }
    // The same sprite already kept as a frame (an analysis and its review) is shared, not added.
    const [same] = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(
          eq(assets.workspaceId, workspaceId),
          eq(assets.kind, "research_frame"),
          eq(assets.sha256, stored.sha256),
          isNull(assets.itemId),
          ne(assets.status, "failed"),
        ),
      )
      .limit(1);
    if (same !== undefined) {
      await tx
        .update(researchPostIntel)
        .set({ spriteAssetId: same.id })
        .where(eq(researchPostIntel.videoId, videoId));
      return;
    }
    const limits = await researchLimits(tx, workspaceId);
    if ((await framesBytes(tx, workspaceId)) + stored.bytes > limits.framesBytes) return;
    const [frame] = await tx
      .insert(assets)
      .values({
        workspaceId,
        kind: "research_frame",
        status: "ready",
        bucket: stored.bucket,
        storageKey: stored.storageKey,
        filename: "keyframes.webp",
        mime: stored.mime,
        bytes: stored.bytes,
        sha256: stored.sha256,
        width: stored.width,
        height: stored.height,
        meta: stored.meta,
        createdByUser: stored.createdByUser,
        finalizedAt: clock.now(),
      })
      .returning({ id: assets.id });
    if (frame === undefined) return;
    await tx
      .update(researchPostIntel)
      .set({ spriteAssetId: frame.id })
      .where(eq(researchPostIntel.videoId, videoId));
  }

  async function ingestAnalysis(
    tx: Transaction,
    run: StudioRunRow,
    intelText: string,
  ): Promise<AnalysisIngest> {
    const intel = parseIntelText(intelText);
    if (typeof intel === "string") return invalid(intel);
    const { workspaceId } = run;
    const { platform, url } = intel.source;
    const externalId = intel.source.externalId ?? researchExternalIdFromUrl(platform, url);
    if (externalId === null) {
      return invalid("The analysis's intel names no post id, so it was not stored as research.");
    }
    const page = await pageFor(tx, workspaceId, intel);
    if (page === null) {
      return invalid("The analysis's intel names no page, so it was not stored as research.");
    }
    const engagement = intel.engagement;
    const [stored] = await upsertVideos(tx, page, [
      {
        externalId,
        source: "agent",
        url,
        durationS: intel.durationS,
        views: engagement?.views ?? undefined,
        likes: engagement?.likes ?? undefined,
        comments: engagement?.comments ?? undefined,
        shares: engagement?.shares ?? undefined,
        saves: engagement?.saves ?? undefined,
      },
    ]);
    if (stored === undefined) return invalid("The analysis's post could not be stored.");
    await recomputeAccounts(tx, [page.id]);
    const [post] = await tx
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.id, stored.id))
      .for("update");
    if (post === undefined) return invalid("The analysis's post could not be stored.");
    let written: boolean;
    try {
      ({ written } = await storeIntel(tx, post, intel, {
        deviceId: run.deviceId,
        studioRunId: run.id,
        now: clock.now(),
      }));
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) return invalid(error.message);
      throw error;
    }
    if (written) await attachSprite(tx, run, workspaceId, post.id);
    // The project's source now points at the research post it analysed.
    if (run.sourceId !== null) {
      await tx
        .update(studioSources)
        .set({ researchVideoId: post.id })
        .where(and(eq(studioSources.id, run.sourceId), isNull(studioSources.researchVideoId)));
    }
    await posts.announce(tx, [post.id]);
    await pages.announce(tx, [page.id]);
    if (written) {
      ctx.publish(tx, {
        type: "research.intel.changed",
        payload: { workspaceId, videoId: post.id },
      });
    }
    await ctx.scheduleRecompute(tx, workspaceId);
    return { videoId: post.id };
  }

  return {
    ingestAnalysis,

    async ingestRun(tx, run) {
      if (!isAnalysisRun(run)) return null;
      const [artifact] = await tx
        .select({ text: studioArtifacts.text })
        .from(studioArtifacts)
        .where(
          and(eq(studioArtifacts.runId, run.id), eq(studioArtifacts.role, ANALYSIS_INTEL_ROLE)),
        )
        .orderBy(asc(studioArtifacts.position))
        .limit(1);
      if (artifact?.text == null) return null;
      return ingestAnalysis(tx, run, artifact.text);
    },
  };
}
