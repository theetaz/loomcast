import type { ResearchLandscape, ResearchSearchHit } from "@loomcast/contracts";
import { researchAccounts } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { Executor } from "../../lib/db";
import { transaction } from "../../lib/db";
import { type ResearchSearchOptions, searchResearchPosts } from "../kb/research-search";
import { createResearchContext, isId, type ResearchCoreDeps } from "./context";
import { createFramesService, type FramesService, type UsageService } from "./frames";
import { createIngestService, type IngestService } from "./ingest";
import { createKnowledgeService, type KnowledgeService } from "./knowledge";
import { researchLandscape } from "./landscape";
import { type ListingOrigin, parseListing, type StoredListing, storeListing } from "./listing";
import { createNicheService, type NicheService } from "./niche";
import { listInstagramOfficially, type OfficialListing } from "./official";
import { createPagesService, type PagesHooks, type PagesService } from "./pages";
import { createPostsService, type PostsService } from "./posts";
import { createProjectService, type ProjectService } from "./project";
import { createRefreshService, type RefreshService } from "./refresh";
import { recomputeWorkspace } from "./relevance";
import { createScansService, type ScansService } from "./scans";
import { createStudioResearch, type StudioResearch } from "./studio";
import { createTasksService, type TasksService } from "./tasks";
import { type Thinned, thinResearch } from "./thinning";

/**
 * Research (phase 3): pages, posts, tasks, scans, intel and frames, for the REST routes, the MCP
 * tools and the job hooks. See `docs/research.md`.
 */
export interface ResearchCore {
  niche: NicheService;
  pages: PagesService;
  posts: PostsService &
    ProjectService &
    KnowledgeService & {
      extract: TasksService["extract"];
      /**
       * Research posts by caption, hook and transcript, for `kb.search` with
       * `include: ["research"]`; one workspace, or every workspace without `workspaceId`.
       */
      search(input: ResearchSearchOptions): Promise<ResearchSearchHit[]>;
    };
  tasks: TasksService;
  /** What research jobs send back, for the job token of the task's own job. */
  ingest: IngestService & FramesService;
  /** Budgets, settings and the frames store. */
  usage: UsageService;
  scans: ScansService;
  /**
   * `research.landscape`: the map of the workspace's followed pages, "Study first" and "This
   * week". `projectId` (relevance to a project) waits for phase 4 and is ignored.
   */
  landscape(workspaceId: string, query?: { projectId?: string }): Promise<ResearchLandscape | null>;
  /** Studio analyses stored as research (the `tool.run` and `studio.review` hooks). */
  studio: StudioResearch;
  /** The scheduled refresh (`research.refresh`) and the extraction policies after a listing. */
  refresh: Pick<RefreshService, "sweep" | "picks">;
  listings: {
    /**
     * Validates and stores one listing of a page (400 for an invalid listing), in `executor` or
     * a transaction of its own. Null for no page. Research jobs reach it through
     * `ingest.listing`; the official Instagram path calls it directly.
     */
    store(
      pageId: string,
      listing: unknown,
      origin: ListingOrigin,
      executor?: Executor,
    ): Promise<StoredListing | null>;
    /**
     * Lists an Instagram page on the server through Business Discovery, or answers why not
     * (`fallback`), in which case the page is listed by a studio Mac. Null for no page.
     */
    official(pageId: string): Promise<OfficialListing | null>;
  };
  /**
   * `research.recompute`: every page's medians, outlier scores, cadence, rates and relevance in
   * the workspace; publishes `research.page.updated` for each. Answers the pages recomputed.
   */
  recompute(workspaceId: string): Promise<number>;
  /**
   * `research.thin_snapshots` (weekly): thins old post snapshots and deletes research tasks that
   * ended more than 90 days ago. Answers what it removed.
   */
  thin(): Promise<Thinned>;
  /** Resolves when no server-side work started after a commit (official listings) runs. */
  idle(): Promise<void>;
}

export function createResearchCore(deps: ResearchCoreDeps): ResearchCore {
  const ctx = createResearchContext(deps);
  const niche = createNicheService(ctx);
  const pageHooks: PagesHooks = {};
  const pages = createPagesService(ctx, pageHooks);
  const tasks = createTasksService(ctx, pages);
  pageHooks.onActivated = (tx, rows, actor) =>
    tasks.queueFirstListings(tx, rows, actor.kind === "system" ? null : actor.userId);
  pageHooks.onRemoving = (page) => tasks.cancelForPage(page.id);
  const posts = {
    ...createPostsService(ctx),
    extract: tasks.extract,
    ...createProjectService(ctx),
    ...createKnowledgeService(ctx),
    async search(input: ResearchSearchOptions) {
      if (input.workspaceId !== undefined && !isId(input.workspaceId)) return [];
      return searchResearchPosts(ctx.db, input);
    },
  };
  const ingestService = createIngestService(ctx, pages, posts);
  const { usage, ...frames } = createFramesService(ctx, ingestService, tasks, posts);
  const ingest = Object.assign(ingestService, frames);
  const scans = createScansService(ctx, pages, posts, tasks);
  tasks.onEnded = async (tx, task) => {
    if (task.scanId !== null) await scans.advance(tx, task.scanId);
  };
  const studio = createStudioResearch(ctx, pages, posts);
  const refresh = createRefreshService(ctx, scans, tasks);
  scans.refreshPicks = refresh.picks;
  ingestService.afterListing = refresh.afterListing;
  tasks.onListed = refresh.afterListing;
  const listings: ResearchCore["listings"] = {
    async store(pageId, value, origin, executor) {
      const listing = parseListing(value);
      const run = async (tx: Executor) => {
        const page = await pages.row(pageId, tx);
        if (page === null) return null;
        const stored = await storeListing(ctx, tx, page, listing, origin);
        await pages.announce(tx, [page.id]);
        await ctx.scheduleRecompute(tx, page.workspaceId);
        return stored;
      };
      return executor === undefined ? transaction(ctx.db, run) : run(executor);
    },
    async official(pageId) {
      const page = await pages.row(pageId);
      if (page === null) return null;
      const outcome = await listInstagramOfficially(ctx, page);
      if (outcome.kind === "listed") {
        await transaction(ctx.db, async (tx) => {
          await pages.announce(tx, [page.id]);
          await ctx.scheduleRecompute(tx, page.workspaceId);
        });
      }
      return outcome;
    },
  };
  async function recompute(workspaceId: string) {
    return transaction(ctx.db, async (tx) => {
      if ((await ctx.workspace(tx, workspaceId)) === null) return 0;
      const count = await recomputeWorkspace(tx, workspaceId, ctx.clock.now());
      const ids = await tx
        .select({ id: researchAccounts.id })
        .from(researchAccounts)
        .where(eq(researchAccounts.workspaceId, workspaceId));
      await pages.announce(
        tx,
        ids.map((row) => row.id),
      );
      return count;
    });
  }
  return {
    niche,
    pages,
    posts,
    tasks,
    ingest,
    usage,
    scans,
    landscape: (workspaceId) => researchLandscape(ctx, workspaceId),
    studio,
    refresh,
    listings,
    recompute,
    thin: () => transaction(ctx.db, (tx) => thinResearch(tx, ctx.clock.now())),
    idle: () => ctx.idle(),
  };
}
