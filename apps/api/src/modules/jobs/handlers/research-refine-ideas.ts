import type { ResearchCore } from "../../research/core";
import type { JobTypeHooks } from "../hooks";

/**
 * `research.refine_ideas` side effects, through the research core's ideas: a success replaces the
 * run's ideas with the refined ones (each scored again from its evidence); a failure or cancel
 * ends the run with the rules' ideas. Both apply only while the job is still the run's refinement.
 */
export function createResearchRefineIdeasHooks(deps: {
  research?: (() => ResearchCore) | undefined;
}): JobTypeHooks {
  return {
    async onSucceeded(tx, job, result) {
      await deps.research?.().ideas.applyRefinement(tx, job, result);
    },
    async onStatusChanged(job) {
      await deps.research?.().ideas.refinementEnded(job);
    },
  };
}
