import {
  KB_SEARCH_DEFAULT_LIMIT,
  KB_SEARCH_MAX_LIMIT,
  KB_SNIPPET_MATCH_END,
  KB_SNIPPET_MATCH_START,
  type ResearchPlatform,
  type ResearchSearchHit,
} from "@loomcast/contracts";
import { type SQL, sql } from "drizzle-orm";
import type { Executor } from "../../lib/db";

// `kb.search` with `include: ["research"]` (spec 9b, decision 5): research posts are found by
// their caption, hook and transcript beside knowledge entries, without a knowledge entry per post.

export interface ResearchSearchOptions {
  /** One workspace; without it every workspace is searched (an owner's MCP token). */
  workspaceId?: string | undefined;
  /** The query in web-search syntax, as `kb.search` takes it. */
  query: string;
  /** Most hits, 1 to `KB_SEARCH_MAX_LIMIT`; `KB_SEARCH_DEFAULT_LIMIT` by default. */
  limit?: number | undefined;
}

const SNIPPET_MAX_LENGTH = 1_000;
const SNIPPET_FALLBACK_LENGTH = 160;
const TITLE_MAX_LENGTH = 120;

const HEADLINE_OPTIONS = [
  `StartSel=${KB_SNIPPET_MATCH_START}`,
  `StopSel=${KB_SNIPPET_MATCH_END}`,
  "MaxFragments=2",
  "MaxWords=18",
  "MinWords=6",
].join(",");

interface ResearchSearchRow extends Record<string, unknown> {
  videoId: string;
  workspaceId: string;
  platform: ResearchPlatform;
  handle: string;
  caption: string | null;
  hook: string | null;
  snippet: string;
  outlierScore: number | null;
  score: number;
}

/** The web app's address of a research post. */
export function researchPostPath(workspaceId: string, videoId: string): string {
  return `/w/${encodeURIComponent(workspaceId)}/research/posts/${encodeURIComponent(videoId)}`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** "@handle: the hook", else the caption's start, else the post's platform. */
function hitTitle(row: ResearchSearchRow): string {
  const words = oneLine(row.hook ?? "") || oneLine(row.caption ?? "") || `${row.platform} post`;
  const title = `@${row.handle}: ${words}`;
  return title.length > TITLE_MAX_LENGTH ? `${title.slice(0, TITLE_MAX_LENGTH - 1)}…` : title;
}

/**
 * Ranked full-text search over research posts: a post matches when its caption, hook or topic
 * (`research_videos.search`) or its extracted transcript and hook words
 * (`research_post_intel.search`) match `websearch_to_tsquery(query)`. The score is the post's
 * `ts_rank_cd` plus 0.8 × its intel's, ties broken by outlier score. The snippet highlights the
 * match in the caption, hook words and transcript with the knowledge base's marks. All of it is
 * third-party text.
 */
export async function searchResearchPosts(
  executor: Pick<Executor, "execute">,
  options: ResearchSearchOptions,
): Promise<ResearchSearchHit[]> {
  const q = options.query.trim();
  if (q === "") return [];
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? KB_SEARCH_DEFAULT_LIMIT), 1),
    KB_SEARCH_MAX_LIMIT,
  );
  const filters: SQL[] = [sql`(v.search @@ query.wq or i.search @@ query.wq)`];
  if (options.workspaceId !== undefined) {
    filters.push(sql`v.workspace_id = ${options.workspaceId}::uuid`);
  }
  const result = await executor.execute<ResearchSearchRow>(sql`
    with query as (
      select websearch_to_tsquery('english'::regconfig, ${q}) as wq
    ),
    ranked as (
      select
        v.id,
        v.workspace_id,
        v.platform,
        a.handle,
        v.caption,
        coalesce(i.hook->>'words', v.hook) as hook,
        v.outlier_score,
        concat_ws(' … ', v.caption, i.hook->>'words', left(i.transcript, 20000)) as body,
        (
          coalesce(ts_rank_cd(v.search, query.wq, 32), 0)
          + 0.8 * coalesce(ts_rank_cd(i.search, query.wq, 32), 0)
        )::float8 as score
      from research_videos v
      join research_accounts a on a.id = v.account_id
      left join research_post_intel i on i.video_id = v.id,
      query
      where ${sql.join(filters, sql` and `)}
      order by score desc, v.outlier_score desc nulls last, v.id
      limit ${limit}
    )
    select
      ranked.id as "videoId",
      ranked.workspace_id as "workspaceId",
      ranked.platform,
      ranked.handle,
      ranked.caption,
      ranked.hook,
      left(
        coalesce(
          nullif(
            ts_headline(
              'english'::regconfig,
              translate(ranked.body, ${KB_SNIPPET_MATCH_START + KB_SNIPPET_MATCH_END}, ''),
              query.wq,
              ${HEADLINE_OPTIONS}
            ),
            ''
          ),
          left(btrim(regexp_replace(ranked.body, '[[:space:]]+', ' ', 'g')), ${SNIPPET_FALLBACK_LENGTH})
        ),
        ${SNIPPET_MAX_LENGTH}
      ) as snippet,
      ranked.outlier_score as "outlierScore",
      ranked.score
    from ranked, query
    order by ranked.score desc, ranked.outlier_score desc nulls last, ranked.id
  `);
  return result.rows.map((row) => ({
    kind: "research_post" as const,
    videoId: row.videoId,
    workspaceId: row.workspaceId,
    platform: row.platform,
    handle: row.handle,
    title: hitTitle(row),
    snippet: row.snippet ?? "",
    outlierScore:
      row.outlierScore === null ? null : Math.round(Number(row.outlierScore) * 100) / 100,
    path: researchPostPath(row.workspaceId, row.videoId),
    score: Math.max(0, Number(row.score)),
  }));
}
