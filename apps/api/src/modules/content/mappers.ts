import type {
  ContentItem,
  ContentVersion,
  ContentVersionSummary,
  ItemPreview,
  PostFormat,
  VersionArtifacts,
} from "@loomcast/contracts";
import {
  assets,
  type ContentItemRow,
  type ContentVersionRow,
  contentItems,
  contentVersions,
} from "@loomcast/db";
import { getTableColumns, sql } from "drizzle-orm";

/** An item row with the fields derived from its current version and that version's render. */
export interface ItemRow extends ContentItemRow {
  versionNo: number;
  format: PostFormat;
  posterAssetId: string | null;
  preview: ItemPreview | null;
  durationMs: number | null;
}

/** The current version's first composed photo or video, as `{ assetId, type }`, or null. */
function firstMediaSql(type: "image" | "video") {
  return sql`(
    select jsonb_build_object('assetId', entry ->> 'assetId', 'type', entry ->> 'type')
    from jsonb_array_elements(${contentVersions.media}) with ordinality as listed(entry, position)
    where entry ->> 'type' = ${type}
    order by position
    limit 1
  )`;
}

/**
 * The item's preview (`ItemPreview`): the current version's poster, else its first composed photo,
 * else the newest production preview, else its first composed video, else its render. Composed
 * posts have no poster, so without the fallbacks they show no picture at all. Needs
 * `content_items` and its current `content_versions` in scope.
 */
export const itemPreviewSql = sql<ItemPreview | null>`coalesce(
  case when ${contentVersions.posterAssetId} is not null
    then jsonb_build_object('assetId', ${contentVersions.posterAssetId}, 'type', 'image') end,
  ${firstMediaSql("image")},
  (
    select jsonb_build_object(
      'assetId', preview.id,
      'type', case when preview.mime like 'video/%' then 'video' else 'image' end
    )
    from content_progress progress
    join assets preview on preview.id = progress.preview_asset_id
    where progress.item_id = ${contentItems.id} and preview.status = 'ready'
  ),
  ${firstMediaSql("video")},
  case when ${contentVersions.renderAssetId} is not null
    then jsonb_build_object('assetId', ${contentVersions.renderAssetId}, 'type', 'video') end
)`;

/**
 * Columns of `ItemRow`. Select them from `content_items` joined to its current version and, left
 * joined, the version's render asset (`fromItems`). A composed reel has no render, so its length
 * is its first video's.
 */
export const itemColumns = {
  ...getTableColumns(contentItems),
  versionNo: contentVersions.versionNo,
  format: contentVersions.format,
  posterAssetId: contentVersions.posterAssetId,
  preview: itemPreviewSql,
  durationMs: sql<number | null>`coalesce(${assets.durationMs}, (
    select composed.duration_ms from assets composed
    where composed.id = (${firstMediaSql("video")} ->> 'assetId')::uuid
  ))`,
};

/** A version without its script and storyboard, for timelines. */
export const versionSummaryColumns = {
  id: contentVersions.id,
  itemId: contentVersions.itemId,
  versionNo: contentVersions.versionNo,
  stage: contentVersions.stage,
  parentVersionId: contentVersions.parentVersionId,
  formatVersionId: contentVersions.formatVersionId,
  hasScript: sql<boolean>`${contentVersions.script} is not null`,
  hasStoryboard: sql<boolean>`${contentVersions.storyboard} is not null`,
  format: contentVersions.format,
  media: contentVersions.media,
  voiceAssetId: contentVersions.voiceAssetId,
  renderAssetId: contentVersions.renderAssetId,
  posterAssetId: contentVersions.posterAssetId,
  notes: contentVersions.notes,
  createdVia: contentVersions.createdVia,
  createdByUser: contentVersions.createdByUser,
  jobId: contentVersions.jobId,
  createdAt: contentVersions.createdAt,
};

export type VersionSummaryRow = Omit<ContentVersionRow, "script" | "storyboard" | "caption"> & {
  hasScript: boolean;
  hasStoryboard: boolean;
};

export function toContentItem(row: ItemRow): ContentItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    seriesId: row.seriesId,
    title: row.title,
    pitch: row.pitch,
    topic: row.topic,
    state: row.state,
    currentVersionId: row.currentVersionId,
    versionNo: row.versionNo,
    format: row.format,
    durationMs: row.durationMs,
    posterAssetId: row.posterAssetId,
    preview: row.preview,
    targetAt: row.targetAt?.toISOString() ?? null,
    autopilotTarget: row.autopilotTarget,
    lastError: row.lastError,
    createdVia: row.createdVia,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

export function toContentVersionSummary(row: VersionSummaryRow): ContentVersionSummary {
  return {
    id: row.id,
    itemId: row.itemId,
    versionNo: row.versionNo,
    stage: row.stage,
    parentVersionId: row.parentVersionId,
    formatVersionId: row.formatVersionId,
    hasScript: row.hasScript,
    hasStoryboard: row.hasStoryboard,
    format: row.format,
    media: row.media,
    voiceAssetId: row.voiceAssetId,
    renderAssetId: row.renderAssetId,
    posterAssetId: row.posterAssetId,
    notes: row.notes,
    createdVia: row.createdVia,
    createdByUser: row.createdByUser,
    jobId: row.jobId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toContentVersion(row: ContentVersionRow): ContentVersion {
  return {
    ...toContentVersionSummary({
      ...row,
      hasScript: row.script !== null,
      hasStoryboard: row.storyboard !== null,
    }),
    script: row.script,
    storyboard: row.storyboard,
    caption: row.caption,
  };
}

/** What the state machine needs to know about a stored version. */
export function versionArtifacts(row: ContentVersionRow): VersionArtifacts {
  return {
    script: row.script,
    storyboard: row.storyboard,
    voiceAssetId: row.voiceAssetId,
    renderAssetId: row.renderAssetId,
    format: row.format,
    media: row.media,
  };
}
