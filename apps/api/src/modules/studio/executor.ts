import type { ModuleDeps } from "../../deps";
import type { RunExecutor } from "./runs";

/**
 * What executes the runs Loomcast starts. Workstream B replaces this with the `tool.run` job queue
 * (`modules/studio/executor.ts` is theirs); until then runs stay `queued`, which is also what a
 * run shows while no studio agent is online.
 */
export function createRunExecutor(_deps: ModuleDeps): RunExecutor {
  return {
    async enqueue() {
      return { jobId: null };
    },
    async cancel() {},
  };
}
