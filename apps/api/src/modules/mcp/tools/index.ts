import type { ModuleDeps } from "../../../deps";
import { createAnalyticsService } from "../../analytics/service";
import { createPasswordTokensService } from "../../auth/password-tokens";
import { createUsersService } from "../../auth/users";
import { calendarServiceFor } from "../../calendar";
import { listChannels } from "../../channels/mappers";
import { contentServiceFor } from "../../content";
import { createProjectConversations } from "../../conversations/project";
import { createConversationsService } from "../../conversations/service";
import { formatsServiceFor } from "../../formats";
import { progressServiceFor } from "../../progress";
import { researchCoreFor, researchServiceFor } from "../../research";
import { reviewsServiceFor } from "../../reviews";
import { seriesServiceFor } from "../../series";
import { skillDraftsServiceFor } from "../../skill-drafts";
import { skillCatalogServiceFor, skillsServiceFor } from "../../skills";
import { studioServiceFor } from "../../studio";
import { toolCatalogServiceFor } from "../../tools";
import { createWorkspacesService } from "../../workspaces/service";
import { createAdminTools } from "./admin";
import { createAnalyticsTools } from "./analytics";
import { createAssetTools } from "./assets";
import { createCalendarTools } from "./calendar";
import { createCatalogTools } from "./catalog";
import { createKbTools } from "./kb";
import { createOwnerTools } from "./owner";
import { createPipelineTools } from "./pipeline";
import { createPostTools } from "./posts";
import { createProgressTools } from "./progress";
import type { ToolDefinition } from "./registry";
import { createResearchTools } from "./research";
import { type ResearchIntelPort, researchIntelFromCore } from "./research-seam";
import { createSkillDraftTools, type SkillDraftToolsDeps } from "./skill-drafts";
import { createSkillTools } from "./skills";
import { createStudioTools, type StudioToolsDeps } from "./studio";
import { createStudioChatTools } from "./studio-chat";
import { createStudioPlanTools } from "./studio-plan";
import { createWorkspaceTools } from "./workspaces";

export { type AdminToolsDeps, createAdminTools } from "./admin";
export { type AnalyticsToolsDeps, createAnalyticsTools } from "./analytics";
export { type AssetToolsDeps, createAssetTools } from "./assets";
export { type CalendarToolsDeps, createCalendarTools } from "./calendar";
export { type CatalogToolsDeps, createCatalogTools } from "./catalog";
export { createKbTools, type KbToolsDeps, kbEntryUrl, workspaceIdFromCwd } from "./kb";
export { createOwnerTools, type OwnerToolsDeps } from "./owner";
export { createPipelineTools, type PipelineToolsDeps, tokenActor } from "./pipeline";
export { createPostTools, type PostToolsDeps } from "./posts";
export { createProgressTools, type ProgressToolsDeps } from "./progress";
export {
  defineTool,
  McpToolError,
  type ResolveContext,
  registerTools,
  TOOL_CALL_AUDIT_ACTION,
  type ToolCallContext,
  type ToolContext,
  type ToolDefinition,
  type ToolImplementation,
} from "./registry";
export { createResearchTools, type ResearchToolsDeps } from "./research";
export {
  type ResearchCoreForMcp,
  type ResearchFrameUpload,
  type ResearchIntelPort,
  type ResearchTaskRef,
  researchIntelFromCore,
} from "./research-seam";
export { createSkillDraftTools, type SkillDraftToolsDeps } from "./skill-drafts";
export { createSkillTools, type SkillToolsDeps } from "./skills";
export {
  createStudioTools,
  type ProjectChat,
  projectChatOf,
  projectChatPower,
  type RunRequestOrigin,
  type StudioToolsDeps,
} from "./studio";
export { createStudioChatTools, type StudioChatToolsDeps } from "./studio-chat";
export {
  chatApprovalProblem,
  createStudioPlanTools,
  describePlan,
  normalizeQuote,
  type StudioPlanToolsDeps,
} from "./studio-plan";
export { createWorkspaceTools, type WorkspaceToolsDeps, workspaceUrl } from "./workspaces";

/** Services a test puts in place of the app's own. */
export interface McpToolOverrides {
  runs?: StudioToolsDeps["runs"];
  scripts?: StudioToolsDeps["scripts"];
  library?: StudioToolsDeps["library"];
  capacity?: StudioToolsDeps["capacity"];
  skillDrafts?: SkillDraftToolsDeps["drafts"];
  researchIntel?: ResearchIntelPort;
}

/**
 * Every tool served on `/mcp`. A new group of tools lives in its own file under `tools/`, built
 * with `defineTool` from its contract in `@loomcast/contracts`, and is added here.
 */
export function createMcpTools(
  deps: ModuleDeps,
  overrides: McpToolOverrides = {},
): ToolDefinition[] {
  const { db, bus, clock, config, sessions, tokens, kb } = deps;
  const workspaces = createWorkspacesService(deps);
  const passwordTokens = createPasswordTokensService({ db, clock, config });
  const users = createUsersService({ db, bus, clock, sessions, tokens, passwordTokens });
  const content = contentServiceFor(deps);
  const studio = studioServiceFor(deps);
  const researchIntel = overrides.researchIntel ?? researchIntelFromCore(researchCoreFor(deps));
  return [
    ...createWorkspaceTools({ workspaces, appOrigin: config.appOrigin }),
    ...createKbTools({ kb, db, appOrigin: config.appOrigin, research: researchIntel }),
    ...createAdminTools({ users }),
    ...createPipelineTools({
      db,
      content,
      formats: formatsServiceFor(deps),
      series: seriesServiceFor(deps),
    }),
    ...createAssetTools({ assets: deps.assets, content }),
    ...createSkillTools({ skills: skillsServiceFor(deps) }),
    ...createCalendarTools({ db, series: seriesServiceFor(deps) }),
    ...createOwnerTools({
      content,
      reviews: reviewsServiceFor(deps),
      calendar: calendarServiceFor(deps),
      listChannels: (workspaceId) => listChannels(db, config, workspaceId),
    }),
    ...createPostTools({
      db,
      content,
      reviews: reviewsServiceFor(deps),
      calendar: calendarServiceFor(deps),
      assets: deps.assets,
    }),
    ...createProgressTools({ progress: progressServiceFor(deps), workspaces }),
    ...createResearchTools({
      research: researchServiceFor(deps),
      intel: researchIntel,
      db,
      bus,
      workspaces,
    }),
    ...createAnalyticsTools({ analytics: createAnalyticsService(db), workspaces }),
    ...createCatalogTools({
      tools: toolCatalogServiceFor(deps),
      skillCatalog: skillCatalogServiceFor(deps),
      workspaces,
    }),
    ...createStudioTools({
      db,
      studio,
      assets: deps.assets,
      workspaces,
      bus,
      runs: overrides.runs ?? studio.runs,
      scripts: overrides.scripts ?? studio.scripts,
      library: overrides.library ?? studio.library,
      capacity: overrides.capacity ?? deps.capacity,
    }),
    ...createStudioChatTools({
      db,
      conversations: createConversationsService(deps),
      projectConversations: createProjectConversations(deps),
      jobs: deps.jobs,
    }),
    ...createStudioPlanTools({ db, plans: studio.plans, reviews: studio.reviews }),
    ...createSkillDraftTools({
      db,
      workspaces,
      drafts: overrides.skillDrafts ?? skillDraftsServiceFor(deps),
    }),
  ];
}
