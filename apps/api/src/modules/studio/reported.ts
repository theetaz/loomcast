import {
  completeSteps,
  type ProgressStep,
  SkillNameSchema,
  type StudioStage,
} from "@loomcast/contracts";
import { contentProgress } from "@loomcast/db";
import { inArray } from "drizzle-orm";
import type { Executor } from "../../lib/db";

/** Each item's reported steps (every step, the missing ones pending), for items with a report. */
export async function reportedSteps(
  executor: Executor,
  itemIds: readonly string[],
): Promise<Map<string, ProgressStep[]>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor
    .select({ itemId: contentProgress.itemId, steps: contentProgress.steps })
    .from(contentProgress)
    .where(inArray(contentProgress.itemId, [...itemIds]));
  return new Map(rows.map((row) => [row.itemId, completeSteps(row.steps)]));
}

/**
 * A project's stages as shown. Without a report they are the project's own (`manual`). With a
 * report for the primary item each stage takes the report's status, tool, note, error and times
 * (`reported`), and keeps the skill the project assigned, else the one the report named.
 */
export function mergeReported(
  stored: readonly StudioStage[],
  steps: readonly ProgressStep[] | undefined,
): StudioStage[] {
  if (steps === undefined) {
    return stored.map((stage) => ({ ...stage, statusSource: "manual" }));
  }
  const byKey = new Map(steps.map((step) => [step.key, step]));
  return stored.map((stage) => {
    const step = byKey.get(stage.key);
    if (step === undefined) return { ...stage, statusSource: "manual" };
    const reportedSkill =
      step.skill !== null && SkillNameSchema.safeParse(step.skill).success
        ? { name: step.skill, version: null }
        : null;
    return {
      key: stage.key,
      status: step.status,
      skill: stage.skill ?? reportedSkill,
      tool: step.tool,
      note: step.note ?? stage.note,
      error: step.error,
      statusSource: "reported",
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
    };
  });
}
