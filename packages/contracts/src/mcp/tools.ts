import { adminTools } from "./admin-tools";
import { analyticsTools } from "./analytics-tools";
import { calendarTools } from "./calendar-tools";
import { catalogTools } from "./catalog-tools";
import type { McpToolContract } from "./contract";
import { kbTools } from "./kb-tools";
import { ownerTools } from "./owner-tools";
import { pipelineTools } from "./pipeline-tools";
import { postTools } from "./post-tools";
import { progressTools } from "./progress-tools";
import { researchTools } from "./research-tools";
import { studioTools } from "./studio-tools";
import { workspaceTools } from "./workspace-tools";

/** Every MCP tool the server registers, by name. */
export const mcpTools = {
  ...workspaceTools,
  ...kbTools,
  ...adminTools,
  ...pipelineTools,
  ...calendarTools,
  ...ownerTools,
  ...postTools,
  ...progressTools,
  ...researchTools,
  ...analyticsTools,
  ...studioTools,
  ...catalogTools,
} as const satisfies Record<string, McpToolContract>;

export type McpTools = typeof mcpTools;
export type McpToolName = keyof McpTools;
