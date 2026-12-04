import { StudioRunSkillResultSchema } from "@loomcast/contracts";
import type { JobTypeHooks } from "../hooks";
import { createStudioRunHooks, type ToolRunHooksDeps } from "./tool-run";

/**
 * `studio.run_skill` side effects on its skill run (spec 3d): the run follows its job as a tool
 * run does. A lost lease fails it (the registry's policy): a session may have written half a
 * script. What it wrote arrived during the run through `studio.add_artifact`.
 */
export function createStudioRunSkillHooks(deps: ToolRunHooksDeps): JobTypeHooks {
  return createStudioRunHooks(deps, { result: StudioRunSkillResultSchema });
}
