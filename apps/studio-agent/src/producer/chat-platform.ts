import {
  type StudioPlan,
  StudioPlanOutputSchema,
  type StudioRecordRunInputSchema,
  StudioRecordRunOutputSchema,
  type StudioRun,
  type StudioUpdatePlanStepInputSchema,
} from "@loomcast/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { z } from "zod";
import { AGENT_VERSION } from "../agent-info";
import type { McpCredentials } from "../handlers";

export type RecordRunInput = z.input<typeof StudioRecordRunInputSchema>;
export type UpdatePlanStepInput = z.input<typeof StudioUpdatePlanStepInputSchema>;

/**
 * What the `delegate` tool tells the platform about the steps it runs, with the chat turn's own
 * job token: the run of each step, the plan step's status, and whether the owner asked to stop it.
 * Workers never see this client or its token.
 */
export interface ChatPlatform {
  recordRun(input: RecordRunInput): Promise<StudioRun>;
  updatePlanStep(input: UpdatePlanStepInput): Promise<StudioPlan | null>;
  getPlan(studioProjectId: string): Promise<StudioPlan | null>;
  close(): Promise<void>;
}

/** Opens the platform for one chat turn. */
export type ChatPlatformConnector = (credentials: McpCredentials) => Promise<ChatPlatform>;

const CALL_TIMEOUT_MS = 30_000;

/** The platform's MCP server over streamable HTTP, with the turn's job token. */
export const mcpChatPlatform: ChatPlatformConnector = async (credentials) => {
  const client = new Client({ name: "loomcast-studio-agent-delegate", version: AGENT_VERSION });
  await client.connect(
    new StreamableHTTPClientTransport(credentials.url, {
      requestInit: { headers: { Authorization: `Bearer ${credentials.token}` } },
    }),
    { timeout: CALL_TIMEOUT_MS },
  );
  const invoke = async <S extends z.ZodType>(
    name: string,
    args: object,
    schema: S,
  ): Promise<z.output<S>> => {
    const result = (await client.callTool(
      { name, arguments: args as Record<string, unknown> },
      undefined,
      { timeout: CALL_TIMEOUT_MS },
    )) as { isError?: boolean; structuredContent?: unknown; content?: unknown };
    if (result.isError === true) {
      const text = Array.isArray(result.content)
        ? String((result.content[0] as { text?: unknown } | undefined)?.text ?? "")
        : "";
      throw new Error(`${name} failed: ${text.slice(0, 300)}`);
    }
    return schema.parse(result.structuredContent);
  };
  return {
    recordRun: async (input) =>
      (await invoke("studio.record_run", input, StudioRecordRunOutputSchema)).run,
    updatePlanStep: async (input) =>
      (await invoke("studio.update_plan_step", input, StudioPlanOutputSchema)).plan,
    getPlan: async (studioProjectId) =>
      (await invoke("studio.get_plan", { studioProjectId }, StudioPlanOutputSchema)).plan,
    close: () => client.close(),
  };
};
