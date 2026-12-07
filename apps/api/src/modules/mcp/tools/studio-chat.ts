import {
  type MessageSource,
  messageModel,
  messageSource,
  messageStage,
  STUDIO_CHAT_READ_DEFAULT,
  type StudioChatMessage,
  studioTools,
} from "@loomcast/contracts";
import { type Database, type MessageRow, studioProjects, users } from "@loomcast/db";
import { eq, inArray } from "drizzle-orm";
import type { ProjectConversations } from "../../conversations/project";
import type { ConversationsService } from "../../conversations/service";
import { toMessage } from "../../conversations/service";
import type { JobsService } from "../../jobs/service";
import { toJobSummary } from "../../jobs/service";
import { defineTool, McpToolError, type ToolDefinition } from "./registry";
import { projectChatPower } from "./studio";

export interface StudioChatToolsDeps {
  db: Database;
  conversations: Pick<ConversationsService, "postMessage" | "readTail">;
  projectConversations: Pick<ProjectConversations, "getOrCreate">;
  jobs: Pick<JobsService, "get">;
}

/** Who wrote a message, as `studio.read_chat` names them. */
export const AGENT_AUTHOR = "Studio agent";
export const SYSTEM_AUTHOR = "Loomcast";

/** The messages of a project's Chat in the shape `studio.read_chat` answers them. */
async function chatMessages(
  db: Database,
  rows: readonly MessageRow[],
): Promise<StudioChatMessage[]> {
  const ids = [
    ...new Set(rows.flatMap((row) => (row.authorUserId === null ? [] : [row.authorUserId]))),
  ];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const found = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, ids));
    for (const user of found) names.set(user.id, user.name);
  }
  return rows.map((row) => ({
    id: row.id,
    kind: row.role,
    author:
      row.role === "assistant"
        ? AGENT_AUTHOR
        : row.authorUserId === null
          ? SYSTEM_AUTHOR
          : (names.get(row.authorUserId) ?? "A person"),
    authorUserId: row.authorUserId,
    source: messageSource(row.content),
    text: row.content.text,
    stage: messageStage(row.content),
    model: messageModel(row.content),
    jobId: row.jobId,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** One line per message, for clients that only show text. */
function describeMessage(message: StudioChatMessage): string {
  const from =
    message.source === null
      ? ""
      : ` (${message.source.via === "terminal" ? "Mac terminal" : "MCP"}${
          message.source.client === null ? "" : `, ${message.source.client}`
        })`;
  const stage = message.stage === null ? "" : ` [${message.stage}]`;
  const model = message.model == null ? "" : ` {model: ${message.model}}`;
  return `- ${message.author}${from}${stage}${model} (${message.id}): ${message.text}`;
}

/**
 * `studio.read_chat` and `studio.post_message`: a project's Chat for MCP clients, such as a
 * coding session on the Mac or `studio-agent chat` in a terminal. Posting goes through the same
 * service as the web app, so the web app hears it live and a turn runs exactly as from the web.
 */
export function createStudioChatTools(deps: StudioChatToolsDeps): ToolDefinition[] {
  const { db, conversations, projectConversations, jobs } = deps;

  async function projectWorkspace(id: string): Promise<string | null> {
    const [row] = await db
      .select({ workspaceId: studioProjects.workspaceId })
      .from(studioProjects)
      .where(eq(studioProjects.id, id));
    return row?.workspaceId ?? null;
  }

  async function projectConversationId(id: string): Promise<string | null> {
    const [row] = await db
      .select({ conversationId: studioProjects.conversationId })
      .from(studioProjects)
      .where(eq(studioProjects.id, id));
    return row?.conversationId ?? null;
  }

  const readChat = defineTool(studioTools["studio.read_chat"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      if (ctx.workspaceId === null) {
        throw new McpToolError("not_found", "No studio project has that id.");
      }
      await projectChatPower(db, ctx.caller, input.studioProjectId);
      const conversationId = await projectConversationId(input.studioProjectId);
      if (conversationId === null) {
        return { conversationId: null, messages: [], cursor: null, job: null };
      }
      const rows = await conversations.readTail(conversationId, {
        ...(input.after === undefined ? {} : { after: input.after }),
        limit: input.limit ?? STUDIO_CHAT_READ_DEFAULT,
      });
      const messages = await chatMessages(db, rows ?? []);
      let job = null;
      if (input.jobId !== undefined) {
        const row = await jobs.get(input.jobId);
        job = row !== null && row.conversationId === conversationId ? toJobSummary(row) : null;
      }
      return {
        conversationId,
        messages,
        cursor: messages.at(-1)?.id ?? input.after ?? null,
        job,
      };
    },
    summary: ({ messages, cursor, job }) => {
      const lines = messages.length === 0 ? ["No new messages."] : messages.map(describeMessage);
      if (job !== null) lines.push(`Turn ${job.id} is ${job.status}.`);
      if (cursor !== null) lines.push(`Read what comes next with after: "${cursor}".`);
      return lines.join("\n");
    },
  });

  const postMessage = defineTool(studioTools["studio.post_message"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      if (ctx.workspaceId === null) {
        throw new McpToolError("not_found", "No studio project has that id.");
      }
      const userId = ctx.caller.token.user.id;
      const { conversation } = await projectConversations.getOrCreate(
        input.studioProjectId,
        userId,
      );
      const source: MessageSource = {
        via: input.via ?? "mcp",
        client: input.client ?? ctx.caller.token.name.slice(0, 80),
      };
      const result = await conversations.postMessage({
        conversationId: conversation.id,
        userId,
        text: input.text,
        clientMessageId: input.clientMessageId ?? crypto.randomUUID(),
        ...(input.stage === undefined ? {} : { stage: input.stage }),
        ...(input.model === undefined ? {} : { model: input.model }),
        runAgent: input.runAgent ?? false,
        source,
      });
      return {
        conversationId: conversation.id,
        message: toMessage(result.message),
        job: result.job === null ? null : toJobSummary(result.job),
      };
    },
    summary: ({ conversationId, message, job }) =>
      job === null
        ? `Posted message ${message.id} to conversation ${conversationId}.`
        : `Posted message ${message.id}; the studio agent answers in turn ${job.id} (${job.status}). Follow it with studio.read_chat {after: "${message.id}", jobId: "${job.id}"}.`,
    auditData: ({ conversationId, message, job }) => ({
      conversationId,
      messageId: message.id,
      ...(job === null ? {} : { jobId: job.id }),
    }),
  });

  return [readChat, postMessage];
}
