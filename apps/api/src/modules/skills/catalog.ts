import {
  type ItemPreview,
  type PipelineState,
  type PostFormat,
  type ProgressStep,
  type SkillCatalogEntry,
  type SkillDeclaredSampleItem,
  type SkillSampleItem,
  type SkillSampleStrip,
  type SkillSamples,
  skillOutputFormat,
} from "@loomcast/contracts";
import {
  contentItems,
  contentProgress,
  contentVersions,
  type Database,
  skills,
  skillVersions,
  workspaces,
} from "@loomcast/db";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { itemPreviewSql } from "../content/mappers";
import { readSkillMeta } from "./mappers";
import type { SkillsService } from "./service";
import { itemSkillUse } from "./usage";

/** Most produced items `skills.samples` answers, newest first. */
export const PRODUCED_SAMPLES_LIMIT = 48;
/** Thumbnails on a skill's card. */
const STRIP_THUMBNAILS = 4;
/** Characters of a declared text sample shown on a card. */
const STRIP_EXCERPT_LENGTH = 400;

/** An item whose reported progress may name skills, with what its card shows. */
interface ProducedRow {
  itemId: string;
  workspaceId: string;
  workspaceSlug: string;
  title: string;
  format: PostFormat;
  itemState: PipelineState;
  preview: ItemPreview | null;
  permalink: string | null;
  views: number | null;
  publishedAt: Date | string | null;
  steps: ProgressStep[];
  reportedAt: Date;
}

/** The newest published post of the item in scope (`content_items`). */
const newestPost = sql`(
  select post.id from scheduled_posts post
  where post.item_id = ${contentItems.id} and post.status = 'published'
  order by post.published_at desc nulls last, post.id
  limit 1
)`;

const producedColumns = {
  itemId: contentProgress.itemId,
  workspaceId: contentProgress.workspaceId,
  workspaceSlug: workspaces.slug,
  title: contentItems.title,
  format: contentVersions.format,
  itemState: contentItems.state,
  preview: itemPreviewSql,
  permalink: sql<string | null>`(select permalink from scheduled_posts where id = ${newestPost})`,
  publishedAt: sql<
    string | null
  >`(select published_at from scheduled_posts where id = ${newestPost})`,
  views: sql<number | null>`(
    select metric.views from post_metrics metric
    where metric.post_id = ${newestPost}
    order by metric.captured_at desc
    limit 1
  )`,
  steps: contentProgress.steps,
  reportedAt: contentProgress.reportedAt,
};

async function producedRows(db: Database, where: SQL | undefined): Promise<ProducedRow[]> {
  const rows = await db
    .select(producedColumns)
    .from(contentProgress)
    .innerJoin(contentItems, eq(contentItems.id, contentProgress.itemId))
    .innerJoin(contentVersions, eq(contentVersions.id, contentItems.currentVersionId))
    .innerJoin(workspaces, eq(workspaces.id, contentProgress.workspaceId))
    .where(where);
  return rows.map((row) => ({ ...row, views: row.views === null ? null : Number(row.views) }));
}

/** A link a card may open: an http(s) URL, else null. */
function linkOrNull(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : null;
  } catch {
    return null;
  }
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** The produced sample of `row` for `skill`, or null when its progress never named the skill. */
function sampleOf(row: ProducedRow, skill: string): SkillSampleItem | null {
  const use = itemSkillUse(row, skill);
  if (use === null) return null;
  return {
    itemId: row.itemId,
    workspaceId: row.workspaceId,
    workspaceSlug: row.workspaceSlug,
    title: row.title,
    format: row.format,
    itemState: row.itemState,
    preview: row.preview,
    permalink: linkOrNull(row.permalink),
    views: row.views,
    publishedAt: toIso(row.publishedAt),
    steps: use.steps,
    lastUsedAt: use.lastUsedAt,
  };
}

function newestFirst(a: SkillSampleItem, b: SkillSampleItem): number {
  return b.lastUsedAt.localeCompare(a.lastUsedAt) || a.itemId.localeCompare(b.itemId);
}

/** The first `length` characters of a text, cut at a word where it can be. */
function excerpt(text: string, length: number): string {
  const flat = text.trim();
  if (flat.length <= length) return flat;
  const cut = flat.slice(0, length - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > length / 2 ? cut.slice(0, space) : cut}…`;
}

export interface SkillCatalogService {
  /**
   * The Skills catalogue. With a workspace, each skill also carries that workspace's usage (the
   * items whose progress named it) and its sample strip.
   */
  list(workspaceId?: string): Promise<SkillCatalogEntry[]>;
  /**
   * The items a skill produced (every workspace, or one), newest first and capped, and the
   * samples its current manifest declares, with the text of the ones that name a file.
   */
  samples(name: string, workspaceId?: string): Promise<SkillSamples>;
}

export function createSkillCatalogService(deps: {
  db: Database;
  skills: Pick<SkillsService, "list">;
}): SkillCatalogService {
  const { db } = deps;

  /** The text of each skill's first declared sample that is a file, by skill name. */
  async function declaredTexts(): Promise<Map<string, string>> {
    const rows = await db
      .select({ name: skills.name, files: skillVersions.files, meta: skills.meta })
      .from(skills)
      .innerJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId))
      .where(sql`jsonb_array_length(coalesce(${skills.meta} -> 'samples', '[]'::jsonb)) > 0`);
    const texts = new Map<string, string>();
    for (const row of rows) {
      const path = readSkillMeta(row.meta).samples.find(
        (sample) => sample.path !== undefined,
      )?.path;
      const text = row.files.find((file) => file.path === path)?.content;
      if (text !== undefined) texts.set(row.name, text);
    }
    return texts;
  }

  function strip(
    entry: SkillCatalogEntry,
    produced: SkillSampleItem[],
    declaredText: string | null,
  ): SkillSampleStrip {
    const isPost = entry.produces === null || skillOutputFormat(entry.produces.type) !== null;
    const thumbnails = isPost
      ? produced
          .filter((item) => item.preview !== null)
          .slice(0, STRIP_THUMBNAILS)
          .map(({ itemId, title, format, preview }) => ({ itemId, title, format, preview }))
      : [];
    return {
      thumbnails,
      excerpt:
        thumbnails.length === 0 && declaredText !== null
          ? excerpt(declaredText, STRIP_EXCERPT_LENGTH)
          : null,
      producedCount: produced.length,
    };
  }

  return {
    async list(workspaceId) {
      const entries = await deps.skills.list();
      if (workspaceId === undefined) return entries;
      const rows = await producedRows(db, eq(contentProgress.workspaceId, workspaceId));
      const texts = await declaredTexts();
      return entries.map((entry) => {
        const produced = rows.flatMap((row) => sampleOf(row, entry.name) ?? []).sort(newestFirst);
        return {
          ...entry,
          usage: { items: produced.length, lastUsedAt: produced[0]?.lastUsedAt ?? null },
          sampleStrip: strip(entry, produced, texts.get(entry.name) ?? null),
        };
      });
    },

    async samples(name, workspaceId) {
      const conditions: (SQL | undefined)[] = [
        sql`${contentProgress.steps} @> ${JSON.stringify([{ skill: name }])}::jsonb`,
        workspaceId === undefined ? undefined : eq(contentProgress.workspaceId, workspaceId),
      ];
      const rows = await producedRows(db, and(...conditions));
      const produced = rows
        .flatMap((row) => sampleOf(row, name) ?? [])
        .sort(newestFirst)
        .slice(0, PRODUCED_SAMPLES_LIMIT);

      const [skill] = await db
        .select({ meta: skills.meta, files: skillVersions.files })
        .from(skills)
        .innerJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId))
        .where(eq(skills.name, name))
        .limit(1);
      const declared: SkillDeclaredSampleItem[] =
        skill === undefined
          ? []
          : readSkillMeta(skill.meta).samples.map((sample) => ({
              title: sample.title,
              path: sample.path ?? null,
              url: sample.url ?? null,
              text:
                sample.path === undefined
                  ? null
                  : (skill.files.find((file) => file.path === sample.path)?.content ?? null),
            }));
      return { produced, declared };
    },
  };
}
