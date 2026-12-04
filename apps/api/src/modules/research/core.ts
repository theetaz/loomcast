import type { Executor } from "../../lib/db";
import { transaction } from "../../lib/db";
import { createResearchContext, type ResearchCoreDeps } from "./context";
import { type ListingOrigin, parseListing, type StoredListing, storeListing } from "./listing";
import { createNicheService, type NicheService } from "./niche";
import { createPagesService, type PagesService } from "./pages";

/**
 * Research (phase 3): pages, posts, tasks, scans, intel and frames, for the REST routes, the MCP
 * tools and the job hooks. See `docs/research.md`.
 */
export interface ResearchCore {
  niche: NicheService;
  pages: PagesService;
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
  };
}

export function createResearchCore(deps: ResearchCoreDeps): ResearchCore {
  const ctx = createResearchContext(deps);
  const niche = createNicheService(ctx);
  const pages = createPagesService(ctx);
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
  };
  return { niche, pages, listings };
}
