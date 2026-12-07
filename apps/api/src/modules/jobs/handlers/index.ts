import type { Database } from "@loomcast/db";
import type { CapacityReader, Presence } from "../../../deps";
import type { EventBus, Unsubscribe } from "../../../lib/bus";
import type { Clock } from "../../../lib/clock";
import type { Logger } from "../../../lib/logger";
import type { AssetsService } from "../../assets/service";
import { createProductionJobHooks } from "../../production/hooks";
import type { ResearchCore } from "../../research/core";
import type { JobHooks } from "../hooks";
import { createKbAnalyzeReferenceHooks } from "./kb-analyze-reference";
import { createKbCompetitorReportHooks } from "./kb-competitor-report";
import { createProducerChatHooks } from "./producer-chat";
import { createResearchRefineIdeasHooks } from "./research-refine-ideas";
import { createResearchRunHooks } from "./research-run";
import { createStudioReviewHooks } from "./studio-review";
import { createStudioRunSkillHooks } from "./studio-run-skill";
import { createToolRunHooks } from "./tool-run";

export { createKbAnalyzeReferenceHooks } from "./kb-analyze-reference";
export { COMPETITOR_REPORT_TAG, createKbCompetitorReportHooks } from "./kb-competitor-report";
export { createProducerChatHooks } from "./producer-chat";
export { createResearchRunHooks } from "./research-run";
export { createStudioReviewHooks } from "./studio-review";
export { createStudioRunSkillHooks } from "./studio-run-skill";
export { createStudioRunHooks, createToolRunHooks } from "./tool-run";

export interface JobHandlerDeps {
  db: Database;
  bus: EventBus;
  /** For the studio service behind `tool.run`, which writes its runs and their events. */
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  /** For the live fields of the runs the studio hooks publish. */
  presence?: Presence;
  capacity?: CapacityReader;
  /** The app's research core, for `research.run`; read when a hook runs. */
  research?: () => ResearchCore;
}

/**
 * The job-type hook registry: one entry per job type with side effects. `createApp` passes it to
 * every job lifecycle through `ModuleDeps.hooks`; a new job type adds its handler file here.
 */
export function createJobHooks(deps: JobHandlerDeps): JobHooks {
  return {
    "producer.chat": createProducerChatHooks(deps),
    "kb.analyze_reference": createKbAnalyzeReferenceHooks(deps),
    "kb.competitor_report": createKbCompetitorReportHooks(deps),
    // content.write_script, content.storyboard, content.voice, content.render, content.revise
    ...createProductionJobHooks(deps),
    "tool.run": createToolRunHooks(deps),
    "studio.review": createStudioReviewHooks(deps),
    "studio.run_skill": createStudioRunSkillHooks(deps),
    "research.run": createResearchRunHooks(deps),
    "research.refine_ideas": createResearchRefineIdeasHooks(deps),
    // skills.sync has no server-side side effects: the studio agent only pulls published skills.
  };
}

/**
 * Runs each type's `onStatusChanged` hook for every `job.updated` event, that is after a status
 * change committed. Returns the unsubscribe function. A failing hook is logged by the bus.
 */
export function subscribeJobStatusHooks(bus: EventBus, hooks: JobHooks): Unsubscribe {
  return bus.subscribe("job.updated", async (event) => {
    const { job } = event.payload;
    await hooks[job.type]?.onStatusChanged?.(job);
  });
}
