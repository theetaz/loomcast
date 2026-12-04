import { StudioReviewResultSchema } from "@loomcast/contracts";
import type { JobTypeHooks } from "../hooks";
import { createStudioRunHooks, type ToolRunHooksDeps } from "./tool-run";

/**
 * `studio.review` side effects on its review run (spec 3c): the run follows its job as a tool run
 * does, and fails or is retried by its error kind (`item_busy` and `network` retry once;
 * `analysis_missing` never). On success its data (`reviewed: true`, shots, changed shots, what each
 * shot was made with) is stored and merged into the source's facts, so the source reads as checked
 * by eye; the rebuilt reports were uploaded as the run's artifacts.
 */
export function createStudioReviewHooks(deps: ToolRunHooksDeps): JobTypeHooks {
  return createStudioRunHooks(deps, { result: StudioReviewResultSchema });
}
