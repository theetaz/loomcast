import { StudioRunSkillResultSchema } from "@loomcast/contracts";
import { studioRuns } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { type Transaction, transaction } from "../../../lib/db";
import { createSkillDraftsService } from "../../skill-drafts/service";
import { createStudioService } from "../../studio/service";
import type { JobTypeHooks } from "../hooks";
import { createStudioRunHooks, type ToolRunHooksDeps } from "./tool-run";

/**
 * `studio.run_skill` side effects on its skill run (spec 3d, 3g): the run follows its job as a
 * tool run does. A lost lease fails it (the registry's policy): a session may have written half a
 * script. What it wrote arrived during the run through `studio.add_artifact` or
 * `skill.save_draft`. When an author run ends, its draft becomes `ready` (it succeeded) or
 * `failed` (it failed or was cancelled).
 */
export function createStudioRunSkillHooks(deps: ToolRunHooksDeps): JobTypeHooks {
  const base = createStudioRunHooks(deps, { result: StudioRunSkillResultSchema });
  const drafts = createSkillDraftsService({ ...deps, runs: createStudioService(deps).runs });

  /** Settles the draft of the job's run, once the run has ended. */
  async function settle(tx: Transaction, jobId: string): Promise<void> {
    const [run] = await tx.select().from(studioRuns).where(eq(studioRuns.jobId, jobId));
    if (run !== undefined) await drafts.runEnded(tx, run);
  }

  return {
    ...base,
    async onSucceeded(tx, job, result) {
      await base.onSucceeded?.(tx, job, result);
      await settle(tx, job.id);
    },
    async onStatusChanged(job) {
      await base.onStatusChanged?.(job);
      if (job.status === "failed" || job.status === "cancelled") {
        await transaction(deps.db, (tx) => settle(tx, job.id));
      }
    },
  };
}
