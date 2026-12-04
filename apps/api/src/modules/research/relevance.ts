import {
  type PostFormat,
  type ResearchPostKind,
  type ResearchRelevanceParts,
  researchRelevance,
  type WorkspaceNiche,
} from "@loomcast/contracts";
import {
  contentItems,
  contentVersions,
  type ResearchAccountRow,
  researchAccounts,
  researchVideos,
} from "@loomcast/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { NO_RELEVANCE_PARTS } from "./mappers";
import { loadNiche } from "./niche";
import { recomputePageRates } from "./schedule";
import { recomputeAccounts } from "./store";

// Relevance of a page to the workspace's niche (spec 5g), 0 to 1:
//
//   0.4 topics + 0.2 keywords + 0.2 formats + 0.2 judged, missing parts re-weighted.
//
// `topics` and `judged` need labelling sessions (phase 4) and stay null, except a `judged` the
// owner pinned by hand, which recomputing keeps.

/** Captions a page's keywords part reads, newest first. */
const KEYWORD_CAPTIONS = 50;

/** How each format we publish compares with a research post's kind. */
const KIND_OF_FORMAT: Readonly<Record<PostFormat, ResearchPostKind | null>> = {
  reel: "reel",
  video: "video",
  image: "image",
  carousel: "carousel",
  story: null,
  text: "text",
};

/**
 * Reels, shorts and videos are one format for this comparison: platforms name the same vertical
 * video differently (TikTok lists every post as a video).
 */
function formatKey(kind: string): string {
  return kind === "reel" || kind === "short" ? "video" : kind;
}

/** Shares per key that sum to 1, or an empty map. */
function shares(counts: ReadonlyMap<string, number>): Map<string, number> {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const result = new Map<string, number>();
  if (total === 0) return result;
  for (const [key, n] of counts) result.set(key, n / total);
  return result;
}

/** Overlap of two share distributions: the sum of the smaller share of each key, 0 to 1. */
export function shareOverlap(
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>,
): number | null {
  if (a.size === 0 || b.size === 0) return null;
  let overlap = 0;
  for (const [key, share] of a) overlap += Math.min(share, b.get(key) ?? 0);
  return Math.round(overlap * 1_000) / 1_000;
}

/** The formats the workspace publishes: the newest version's format of each live item. */
async function ownFormats(executor: Executor, workspaceId: string): Promise<Map<string, number>> {
  const rows = await executor
    .selectDistinctOn([contentVersions.itemId], { format: contentVersions.format })
    .from(contentVersions)
    .innerJoin(contentItems, eq(contentItems.id, contentVersions.itemId))
    .where(and(eq(contentItems.workspaceId, workspaceId), isNull(contentItems.archivedAt)))
    .orderBy(contentVersions.itemId, desc(contentVersions.createdAt));
  const counts = new Map<string, number>();
  for (const { format } of rows) {
    const kind = KIND_OF_FORMAT[format];
    if (kind !== null) counts.set(formatKey(kind), (counts.get(formatKey(kind)) ?? 0) + 1);
  }
  return shares(counts);
}

/** A page's formats: the kinds of its posts. */
async function pageFormats(executor: Executor, accountId: string): Promise<Map<string, number>> {
  const rows = await executor
    .select({ kind: researchVideos.kind, total: sql<number>`count(*)`.mapWith(Number) })
    .from(researchVideos)
    .where(and(eq(researchVideos.accountId, accountId), sql`${researchVideos.kind} is not null`))
    .groupBy(researchVideos.kind);
  const counts = new Map<string, number>();
  for (const { kind, total } of rows) {
    if (kind !== null) counts.set(formatKey(kind), (counts.get(formatKey(kind)) ?? 0) + total);
  }
  return shares(counts);
}

/**
 * The keywords part: the share of the niche's keywords found (full text, English stemming) in
 * the page's bio and its newest 50 captions. Null without keywords or without any text.
 */
async function keywordsPart(
  executor: Executor,
  page: ResearchAccountRow,
  keywords: readonly string[],
): Promise<number | null> {
  if (keywords.length === 0) return null;
  const captions = await executor
    .select({ caption: researchVideos.caption })
    .from(researchVideos)
    .where(and(eq(researchVideos.accountId, page.id), sql`${researchVideos.caption} is not null`))
    .orderBy(desc(sql`coalesce(${researchVideos.postedAt}, ${researchVideos.firstSeenAt})`))
    .limit(KEYWORD_CAPTIONS);
  const text = [page.bio ?? "", ...captions.map((row) => row.caption ?? "")].join("\n").trim();
  if (text === "") return null;
  const result = await executor.execute<{ found: number }>(sql`
    select count(*)::int as found
    from unnest(${sql.param([...keywords])}::text[]) as keyword
    where to_tsvector('english', ${text}) @@ plainto_tsquery('english', keyword)
  `);
  const found = result.rows[0]?.found ?? 0;
  return Math.round((found / keywords.length) * 1_000) / 1_000;
}

/** The relevance parts of one page against `niche` and the formats we publish. */
export async function relevanceParts(
  executor: Executor,
  page: ResearchAccountRow,
  niche: WorkspaceNiche,
  ours: ReadonlyMap<string, number>,
): Promise<ResearchRelevanceParts> {
  const stored = page.relevanceParts ?? NO_RELEVANCE_PARTS;
  return {
    topics: null,
    keywords: await keywordsPart(executor, page, niche.keywords),
    formats: shareOverlap(await pageFormats(executor, page.id), ours),
    judged: page.relevancePinned ? stored.judged : null,
    reason: page.relevancePinned ? stored.reason : null,
  };
}

/**
 * `research.recompute` of one workspace: every page's medians and outlier scores, cadence and
 * rates, and relevance parts with their weighted sum.
 */
export async function recomputeWorkspace(
  executor: Executor,
  workspaceId: string,
  now: Date,
): Promise<number> {
  const pages = await executor
    .select()
    .from(researchAccounts)
    .where(eq(researchAccounts.workspaceId, workspaceId));
  if (pages.length === 0) return 0;
  await recomputeAccounts(
    executor,
    pages.map((page) => page.id),
  );
  const niche = await loadNiche(executor, workspaceId);
  const ours = await ownFormats(executor, workspaceId);
  for (const page of pages) {
    await recomputePageRates(executor, page.id, now);
    const parts = await relevanceParts(executor, page, niche, ours);
    await executor
      .update(researchAccounts)
      .set({ relevanceParts: parts, relevance: researchRelevance(parts) })
      .where(eq(researchAccounts.id, page.id));
  }
  return pages.length;
}
