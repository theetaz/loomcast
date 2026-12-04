import { createResearchContext, type ResearchCoreDeps } from "./context";
import { createNicheService, type NicheService } from "./niche";

/**
 * Research (phase 3): pages, posts, tasks, scans, intel and frames, for the REST routes, the MCP
 * tools and the job hooks. See `docs/research.md`.
 */
export interface ResearchCore {
  niche: NicheService;
}

export function createResearchCore(deps: ResearchCoreDeps): ResearchCore {
  const ctx = createResearchContext(deps);
  const niche = createNicheService(ctx);
  return { niche };
}
