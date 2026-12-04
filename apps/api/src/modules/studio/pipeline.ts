import type { SetStudioPipelineRequest, StudioProject, StudioStage } from "@loomcast/contracts";
import { studioProjects } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { type Executor, transaction } from "../../lib/db";
import { conflict } from "../../lib/errors";
import type { StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { linkedItemIds } from "./mappers";
import { projectNotFound, writableProject } from "./projects";
import { reportedSteps } from "./reported";

export interface PipelineService {
  /**
   * Changes some stages: status, skill and note. Setting the status of a stage whose status is
   * reported is a 409 (`reported_stage`); its skill and note can still change.
   */
  set(id: string, input: SetStudioPipelineRequest, actor: StudioActor): Promise<StudioProject>;
}

export function createPipelineService(
  ctx: StudioContext,
  getProject: (id: string, executor: Executor) => Promise<StudioProject | null>,
): PipelineService {
  return {
    async set(id, input, _actor) {
      return transaction(ctx.db, async (tx) => {
        const row = await writableProject(tx, id);
        const primary = (await linkedItemIds(tx, [id])).get(id)?.[0];
        const report =
          primary === undefined ? undefined : (await reportedSteps(tx, [primary])).get(primary);
        const now = ctx.clock.now().toISOString();
        const updates = new Map(input.stages.map((stage) => [stage.key, stage]));
        const pipeline = row.pipeline.map((stage): StudioStage => {
          const update = updates.get(stage.key);
          if (update === undefined) return stage;
          if (update.status !== undefined && report !== undefined) {
            throw conflict("The stage's status comes from the item's progress report.", {
              reason: "reported_stage",
              stage: stage.key,
            });
          }
          const next: StudioStage = { ...stage, statusSource: "manual" };
          if (update.skill !== undefined) next.skill = update.skill;
          if (update.note !== undefined) next.note = update.note || null;
          if (update.status !== undefined && update.status !== stage.status) {
            next.status = update.status;
            if (update.status === "pending") {
              next.startedAt = null;
              next.finishedAt = null;
              next.error = null;
            } else if (update.status === "active") {
              next.startedAt = stage.startedAt ?? now;
              next.finishedAt = null;
            } else {
              next.startedAt = stage.startedAt ?? now;
              next.finishedAt = now;
            }
            if (update.status !== "failed") next.error = null;
          }
          return next;
        });
        await tx.update(studioProjects).set({ pipeline }).where(eq(studioProjects.id, id));
        await ctx.changes.project(tx, id);
        const project = await getProject(id, tx);
        if (project === null) throw projectNotFound();
        return project;
      });
    },
  };
}
