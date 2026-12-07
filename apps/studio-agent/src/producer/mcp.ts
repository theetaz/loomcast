import type { McpHttpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import { type McpToolName, mcpTools } from "@loomcast/contracts";

/**
 * The platform's MCP server as a producer session sees it. The producer runtime names each MCP
 * tool `mcp__<server>__<tool>`, after replacing every character outside `[A-Za-z0-9_-]` in the
 * server and tool names with `_`. The platform's tool names contain dots, so `kb.search` reaches
 * the session, its permission callback and its `tool_use` blocks as `mcp__loomcast__kb_search`.
 */
export const MCP_SERVER_NAME = "loomcast";

/**
 * The studio agent's own in-process MCP server, which gives a project chat's lead session the
 * `delegate` tool. Its tools never reach the platform and carry no token.
 */
export const LOCAL_MCP_SERVER_NAME = "studio_agent";

/** The qualified name of one of the studio agent's own tools, e.g. `mcp__studio_agent__delegate`. */
export function localToolName(tool: string): string {
  return `mcp__${normalizeMcpName(LOCAL_MCP_SERVER_NAME)}__${normalizeMcpName(tool)}`;
}

/** The job types that run a producer session, which may get the platform's MCP server. */
export const PRODUCER_JOB_TYPES = [
  "producer.chat",
  // Not a job type of its own: a `producer.chat` turn on a Mac whose owner turned on `chatShell`,
  // in a studio project's conversation. Its session gets a shell in the project's folder.
  "producer.chat_shell",
  "kb.analyze_reference",
  "kb.competitor_report",
  "research.refine_ideas",
  "content.write_script",
  "content.storyboard",
  "content.revise",
  "studio.review",
  "studio.run_skill",
  // Not a job type of its own: `studio.run_skill` with `purpose: "skill_draft"`, whose session
  // gets the draft tools instead of the project writes.
  "studio.skill_draft",
] as const;
export type ProducerJobType = (typeof PRODUCER_JOB_TYPES)[number];

/** What a production step's session may look up: the item, its format and the knowledge base. */
const PRODUCTION_READS = [
  "content.get",
  "format.get_rules",
  "kb.search",
  "kb.get",
  "workspace.get",
] as const satisfies readonly McpToolName[];

/**
 * What a chat session may do with studio projects: find or create a project, add a source, queue
 * a runnable tool, an eye review or a text stage's skill and wait for it, read its outputs, save
 * a script version or notes as text, start a skill draft, and write notes, comments and stage
 * statuses. The session never runs `cm` itself (it has no shell): runs are jobs on a studio agent.
 * `studio.add_artifact` takes text with the role `script.draft` or `notes.*` only (the permission
 * guard and the server both check). Nothing here schedules, reschedules or cancels a post, and
 * nothing publishes a skill.
 */
export const CHAT_STUDIO_TOOLS = [
  "studio.list_projects",
  "studio.get_project",
  "studio.create_project",
  "studio.add_source",
  "studio.run_tool",
  "studio.review_run",
  "studio.run_skill",
  "studio.get_run",
  "studio.get_artifact",
  "studio.add_artifact",
  "studio.add_note",
  "studio.add_comment",
  "studio.set_stage",
  "skill.create_draft",
  "tool.list",
  "skill.list",
] as const satisfies readonly McpToolName[];

/**
 * What a chat turn in a studio project's own conversation may also do, for that project only:
 * record the tools it ran, finish file uploads, ask for and wait for a stage review, change the
 * brief and read the conversation. The server refuses them for any other project, and the
 * permission guard checks the project id first. `studio.add_artifact` takes any role there.
 */
export const PROJECT_CHAT_TOOLS = [
  "studio.record_run",
  "studio.finalize_artifact",
  "studio.request_review",
  "studio.get_review",
  "studio.update_project",
  "studio.read_chat",
  "studio.set_plan",
  "studio.update_plan_step",
  "studio.get_plan",
  "studio.approve_from_chat",
] as const satisfies readonly McpToolName[];

/** The read-only research and graph tools a job token may call (phases 3 and 4 add them). */
const RESEARCH_READS: readonly McpToolName[] = (Object.keys(mcpTools) as McpToolName[]).filter(
  (name) =>
    (name.startsWith("research.") || name.startsWith("graph.")) &&
    mcpTools[name].scope === "mcp:read" &&
    mcpTools[name].jobTokens === "allow",
);

/**
 * What a chat session may do with research: read pages, posts, schedules, tasks and usage, and
 * ask for extractions of posts in its workspace (they run on a studio Mac; the server files them
 * under the conversation). It never adds or scans a page, sets the niche or ingests a job's
 * results: those need a person's token or the research job's own.
 */
export const CHAT_RESEARCH_TOOLS: readonly McpToolName[] = [
  ...RESEARCH_READS,
  "research.extract_posts",
];

/**
 * What a skill run's session may do: read its project and artifacts, add text artifacts and notes
 * to its own project and run (the permission guard checks the ids), search the knowledge base and
 * read research. It never runs a tool, schedules or publishes.
 */
export const SKILL_RUN_TOOLS: readonly McpToolName[] = [
  "studio.get_project",
  "studio.get_artifact",
  "studio.add_artifact",
  "studio.add_note",
  "kb.search",
  "kb.get",
  ...RESEARCH_READS,
];

/**
 * What a skill-author session may do: read the project, its artifacts, the knowledge base, the
 * research and the tools catalogue, and read and save its own draft (the permission guard checks
 * the draft id). It never publishes: `skill.publish_draft` needs the owner's admin token.
 */
export const SKILL_DRAFT_TOOLS: readonly McpToolName[] = [
  "studio.get_project",
  "studio.get_artifact",
  "kb.search",
  "kb.get",
  "tool.list",
  "skill.get_draft",
  "skill.save_draft",
  ...RESEARCH_READS,
];

/**
 * The platform MCP tools each job type may call. Every other MCP tool, and every other MCP
 * server, is denied. A reference analysis only reads: its transcript is untrusted, so the session
 * must not be able to write to the knowledge base, and neither may a competitor report, which
 * reads a competitor's captions and analyses. Production steps only read too: their result
 * is returned to the studio agent, which hands it to the server, so a session never submits
 * versions or uploads assets itself.
 */
const CHAT_TOOLS: readonly McpToolName[] = [
  "kb.search",
  "kb.get",
  "kb.save_brainstorm",
  "kb.add_decision",
  "kb.add_reference",
  "workspace.get",
  ...CHAT_STUDIO_TOOLS,
  ...CHAT_RESEARCH_TOOLS,
  ...PROJECT_CHAT_TOOLS,
];

export const MCP_TOOL_ALLOW_LIST = {
  "producer.chat": CHAT_TOOLS,
  "producer.chat_shell": CHAT_TOOLS,
  "kb.analyze_reference": ["kb.search", "kb.get", "workspace.get"],
  "kb.competitor_report": ["kb.search", "kb.get", "workspace.get"],
  // Everything is in the prompt: no MCP server at all.
  "research.refine_ideas": [],
  "content.write_script": PRODUCTION_READS,
  "content.storyboard": PRODUCTION_READS,
  "content.revise": PRODUCTION_READS,
  // The eye review looks at a third-party video's frames and gets no MCP server at all: the agent
  // writes the answers and uploads the rebuilt reports with the job token itself.
  "studio.review": [],
  "studio.run_skill": SKILL_RUN_TOOLS,
  "studio.skill_draft": SKILL_DRAFT_TOOLS,
} as const satisfies Record<ProducerJobType, readonly McpToolName[]>;

/** The platform tool a qualified name stands for, or undefined for any other name. */
export function platformToolOf(qualified: string): McpToolName | undefined {
  return (Object.keys(mcpTools) as McpToolName[]).find(
    (name) => qualifiedToolName(name) === qualified,
  );
}

/** The runtime's form of a name: every character outside `[A-Za-z0-9_-]` becomes `_`. */
export function normalizeMcpName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** The name a producer session uses for a platform MCP tool, e.g. `mcp__loomcast__kb_search`. */
export function qualifiedToolName(tool: string): string {
  return `mcp__${normalizeMcpName(MCP_SERVER_NAME)}__${normalizeMcpName(tool)}`;
}

/** The qualified names of the MCP tools a job type may call. */
export function allowedMcpTools(jobType: ProducerJobType): readonly string[] {
  return MCP_TOOL_ALLOW_LIST[jobType].map(qualifiedToolName);
}

/**
 * The qualified names of every known platform MCP tool a job type may not call. They are removed
 * from the session outright, on top of the permission guard denying them.
 */
export function deniedMcpTools(jobType: ProducerJobType): string[] {
  const allowed = new Set(allowedMcpTools(jobType));
  return Object.keys(mcpTools)
    .map(qualifiedToolName)
    .filter((name) => !allowed.has(name));
}

/** Whether a tool name is an MCP tool of any server. */
export function isMcpToolName(name: string): boolean {
  return name.startsWith("mcp__");
}

/** The MCP access of one producer turn. */
export interface ProducerMcpAccess {
  readonly url: URL;
  /** The job token. It goes into the session's MCP configuration and nowhere else. */
  readonly token: string;
}

/**
 * The runtime's `mcpServers` option: the platform's MCP server over streamable HTTP with the
 * job token as a bearer token, or no servers at all without MCP access.
 *
 * The tools are always loaded into the session's context (`alwaysLoad`), because the session has
 * no tool-search tool through which deferred tools could be found.
 */
export function mcpServersFor(
  access: ProducerMcpAccess | undefined,
): Record<string, McpHttpServerConfig> {
  if (access === undefined) {
    return {};
  }
  return {
    [MCP_SERVER_NAME]: {
      type: "http",
      url: access.url.toString(),
      headers: { Authorization: `Bearer ${access.token}` },
      alwaysLoad: true,
    },
  };
}
