import {
  DEFAULT_FORMAT_RULES,
  effectivePublishMode,
  type Platform,
  type PostFormat,
  type PostPublishAs,
  type PublishAttempt,
  type PublishMode,
  PublishModeSchema,
  type ScheduledPost,
} from "@loomcast/contracts";
import {
  assets,
  channels,
  contentItems,
  contentVersions,
  formats,
  formatVersions,
  type PublishAttemptRow,
  type ScheduledPostRow,
  scheduledPosts,
  series,
} from "@loomcast/db";
import { eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Executor } from "../../lib/db";
import { itemPreviewSql } from "../content/mappers";
import { facebookStoredVideoFormat } from "./requests/facebook";

// Scheduled posts as the API shows them. Workspace, platform and publish mode come from joins: the
// item's workspace, the channel's platform, and `effectivePublishMode` of the series format and the
// channel. The calendar and the publisher both map posts here. `publishAs` comes from the item's
// current video, so it follows the media as they change: a Facebook Reel the Page Reels limits
// refuse shows, from the moment it is scheduled, that it goes out as a Page video.

function formatModeOf(value: unknown): PublishMode {
  const parsed = PublishModeSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_FORMAT_RULES.publishMode;
}

/** The facts of a version's video the format choice reads; null when it has no video. */
export interface PostVideoFacts {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  bytes: number;
  mime: string;
}

/**
 * The format a post goes out in when it is not its item's, with why: a Facebook Reel whose video
 * the Page Reels limits refuse is published as a Page video (`facebookVideoFormat`, the choice the
 * publisher makes). Null when the post keeps its item's format or the video's length is unknown.
 */
export function publishAsOf(
  platform: Platform,
  format: PostFormat | null,
  video: PostVideoFacts | null,
): PostPublishAs | null {
  if (platform !== "facebook" || format !== "reel" || video === null) {
    return null;
  }
  const choice = facebookStoredVideoFormat("reel", video);
  return choice === null || choice.reason === null
    ? null
    : { format: choice.format, reason: choice.reason };
}

export function toScheduledPost(
  row: ScheduledPostRow,
  joined: {
    workspaceId: string;
    platform: ScheduledPost["platform"];
    requiresApproval: boolean;
    formatMode: unknown;
    item: ScheduledPost["item"];
    publishAs?: PostPublishAs | null;
  },
): ScheduledPost {
  return {
    id: row.id,
    workspaceId: joined.workspaceId,
    itemId: row.itemId,
    versionId: row.versionId,
    channelId: row.channelId,
    seriesId: row.seriesId,
    platform: joined.platform,
    scheduledAt: row.scheduledAt.toISOString(),
    status: row.status,
    dryRun: row.dryRun,
    publishMode: effectivePublishMode(formatModeOf(joined.formatMode), joined.requiresApproval),
    externalId: row.externalId,
    permalink: row.permalink,
    attempts: row.attempts,
    lastError: row.lastError ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    options: row.options,
    publishAs: joined.publishAs ?? null,
    item: joined.item,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The posts with these ids, mapped, in no particular order. Unknown ids are left out. */
export async function loadScheduledPosts(
  executor: Executor,
  ids: readonly string[],
): Promise<ScheduledPost[]> {
  if (ids.length === 0) {
    return [];
  }
  // A `reel` or `video` version's video: its render, else its single uploaded video.
  const video = alias(assets, "post_video");
  const rows = await executor
    .select({
      post: scheduledPosts,
      workspaceId: contentItems.workspaceId,
      title: contentItems.title,
      state: contentItems.state,
      format: contentVersions.format,
      posterAssetId: contentVersions.posterAssetId,
      preview: itemPreviewSql,
      platform: channels.platform,
      requiresApproval: channels.requiresApproval,
      formatMode: sql<unknown>`${formatVersions.rules} -> 'publishMode'`,
      video: {
        durationMs: video.durationMs,
        width: video.width,
        height: video.height,
        bytes: video.bytes,
        mime: video.mime,
      },
    })
    .from(scheduledPosts)
    .innerJoin(contentItems, eq(contentItems.id, scheduledPosts.itemId))
    .innerJoin(contentVersions, eq(contentVersions.id, contentItems.currentVersionId))
    .innerJoin(channels, eq(channels.id, scheduledPosts.channelId))
    .leftJoin(
      video,
      sql`${video.id} = coalesce(${contentVersions.renderAssetId}, (${contentVersions.media} -> 0 ->> 'assetId')::uuid) and ${contentVersions.format} in ('reel', 'video')`,
    )
    .leftJoin(series, eq(series.id, scheduledPosts.seriesId))
    .leftJoin(formats, eq(formats.id, series.formatId))
    .leftJoin(formatVersions, eq(formatVersions.id, formats.currentVersionId))
    .where(inArray(scheduledPosts.id, [...ids]));
  return rows.map((row) =>
    toScheduledPost(row.post, {
      workspaceId: row.workspaceId,
      platform: row.platform,
      requiresApproval: row.requiresApproval,
      formatMode: row.formatMode,
      publishAs: publishAsOf(row.platform, row.format, row.video),
      item: {
        title: row.title,
        state: row.state,
        format: row.format,
        posterAssetId: row.posterAssetId,
        preview: row.preview,
      },
    }),
  );
}

export async function loadScheduledPost(
  executor: Executor,
  id: string,
): Promise<ScheduledPost | null> {
  const [post] = await loadScheduledPosts(executor, [id]);
  return post ?? null;
}

export function toPublishAttempt(row: PublishAttemptRow): PublishAttempt {
  return {
    id: row.id,
    postId: row.postId,
    attempt: row.attempt,
    adapter: row.adapter,
    dryRun: row.dryRun,
    request: row.request ?? null,
    response: row.response ?? null,
    error: row.error ?? null,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
