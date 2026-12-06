import {
  CHAT_MODEL_BLOCK,
  type ChatModelId,
  type Conversation,
  type CreateConversation,
  type CursorPage,
  DEFAULT_PAGE_LIMIT,
  IdSchema,
  MESSAGE_SOURCE_BLOCK,
  type Message,
  type MessageBlock,
  type MessageSource,
  type PostMessageRequest,
  type ProducerChatPayload,
  type ProgressStepKey,
  STUDIO_STAGE_BLOCK,
} from "@loomcast/contracts";
import {
  type ConversationRow,
  conversations,
  type Database,
  type JobRow,
  type MessageRow,
  messages,
  studioProjects,
  workspaces,
} from "@loomcast/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { afterCommit, type Executor, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import type { JobsService } from "../jobs/service";

export interface ConversationsServiceDeps {
  db: Database;
  bus: EventBus;
  jobs: JobsService;
}

export interface ListMessagesOptions {
  /** `nextCursor` of the previous page. */
  cursor?: string;
  limit?: number;
}

export interface PostMessageInput extends PostMessageRequest {
  conversationId: string;
  userId: string;
  /**
   * Whether the studio agent answers (a `producer.chat` job). The web app always asks for an
   * answer; an MCP client may only record a message. Default true.
   */
  runAgent?: boolean;
  /** Where a message written outside the web app came from; kept as a `message_source` block. */
  source?: MessageSource;
}

export interface PostMessageResult {
  message: MessageRow;
  /** The turn that answers the message; null when `runAgent` was false. */
  job: JobRow | null;
  /** False when `clientMessageId` was posted before and the stored message was returned. */
  created: boolean;
}

export interface ReadTailOptions {
  /** A message id: only the messages after it. Without it, the newest `limit` messages. */
  after?: string;
  limit: number;
}

export interface ConversationsService {
  /** Conversations of a workspace, most recent activity first. Null when the workspace is unknown. */
  list(workspaceId: string): Promise<ConversationRow[] | null>;
  /** Starts a conversation. 404 for an unknown workspace, 409 for an archived one. */
  create(workspaceId: string, input: CreateConversation, userId: string): Promise<ConversationRow>;
  get(id: string, executor?: Executor): Promise<ConversationRow | null>;
  /**
   * One page of messages, oldest first. Pass the returned `nextCursor` to read the following
   * page; on the last page it is null, and its last message id can later be passed as `cursor`
   * to fetch only what arrived since. Null when the conversation is unknown.
   */
  listMessages(
    conversationId: string,
    options?: ListMessagesOptions,
  ): Promise<CursorPage<MessageRow> | null>;
  /**
   * Stores the user's message and enqueues the `producer.chat` job that answers it, in one
   * transaction. The job resumes the conversation's producer session and is pinned to the studio
   * agent that holds it. Publishes `conversation.message.created` once committed. Repeating a
   * `clientMessageId` returns the stored message and its job without enqueuing again.
   */
  postMessage(input: PostMessageInput): Promise<PostMessageResult>;
  /**
   * Messages oldest first: those after `after`, or the newest `limit` without it. Null when the
   * conversation is unknown; a 422 for an `after` that is not a message of it.
   */
  readTail(conversationId: string, options: ReadTailOptions): Promise<MessageRow[] | null>;
}

/**
 * The blocks of a new user message: the stage it is about, the model its turn runs on and where it
 * was written.
 */
function userBlocks(
  stage: ProgressStepKey | undefined,
  source: MessageSource | undefined,
  model?: ChatModelId,
): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  if (stage !== undefined) blocks.push({ type: STUDIO_STAGE_BLOCK, stage });
  if (model !== undefined) blocks.push({ type: CHAT_MODEL_BLOCK, model });
  if (source !== undefined) {
    blocks.push({ type: MESSAGE_SOURCE_BLOCK, via: source.via, client: source.client });
  }
  return blocks;
}

/**
 * What a chat turn in a project's conversation tells the studio agent about the project: its
 * folder and the skill of the stage the person has open, else the project's recipe.
 */
export function studioProjectOfPayload(
  project: {
    title: string;
    localPath: string | null;
    recipe: { name: string } | null;
    pipeline: readonly { key: string; skill?: { name: string } | null }[];
  },
  stage: ProgressStepKey | undefined,
): NonNullable<ProducerChatPayload["studioProject"]> {
  const stageSkill =
    stage === undefined ? null : (project.pipeline.find((row) => row.key === stage)?.skill ?? null);
  return {
    title: project.title,
    localPath: project.localPath,
    skill: stageSkill?.name ?? project.recipe?.name ?? null,
  };
}

export function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    deviceId: row.deviceId,
    contentItemId: row.contentItemId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
  };
}

export function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    authorUserId: row.authorUserId,
    jobId: row.jobId,
    clientMessageId: row.clientMessageId,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

const archivedWorkspace = () =>
  conflict("The workspace is archived. Restore it before adding to it.", { reason: "archived" });

export function createConversationsService(deps: ConversationsServiceDeps): ConversationsService {
  const { db, bus, jobs } = deps;

  async function workspaceStatus(executor: Executor, workspaceId: string) {
    if (!IdSchema.safeParse(workspaceId).success) {
      return null;
    }
    const [row] = await executor
      .select({ status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return row?.status ?? null;
  }

  async function get(id: string, executor: Executor = db) {
    if (!IdSchema.safeParse(id).success) {
      return null;
    }
    const [row] = await executor
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    return row ?? null;
  }

  return {
    async list(workspaceId) {
      if ((await workspaceStatus(db, workspaceId)) === null) {
        return null;
      }
      // Same order as the (workspace_id, last_message_at DESC NULLS LAST) index.
      return db
        .select()
        .from(conversations)
        .where(eq(conversations.workspaceId, workspaceId))
        .orderBy(
          sql`${conversations.lastMessageAt} desc nulls last`,
          desc(conversations.createdAt),
          desc(conversations.id),
        );
    },

    async create(workspaceId, input, userId) {
      const status = await workspaceStatus(db, workspaceId);
      if (status === null) {
        throw notFound("Workspace not found.");
      }
      if (status === "archived") {
        throw archivedWorkspace();
      }
      const [row] = await db
        .insert(conversations)
        .values({ workspaceId, title: input.title ?? null, createdBy: userId })
        .returning();
      if (row === undefined) {
        throw new Error("conversation was not inserted");
      }
      return row;
    },

    get,

    async listMessages(conversationId, options = {}) {
      if ((await get(conversationId)) === null) {
        return null;
      }
      const limit = options.limit ?? DEFAULT_PAGE_LIMIT;
      const conditions = [eq(messages.conversationId, conversationId)];
      if (options.cursor !== undefined) {
        const cursor = options.cursor;
        const anchor = IdSchema.safeParse(cursor).success
          ? await db
              .select({ id: messages.id })
              .from(messages)
              .where(and(eq(messages.id, cursor), eq(messages.conversationId, conversationId)))
              .limit(1)
          : [];
        if (anchor.length === 0) {
          throw validationFailed([{ path: "cursor", message: "Unknown cursor" }]);
        }
        // Compared in SQL: created_at has microseconds, which a JS Date would round away.
        conditions.push(
          sql`(${messages.createdAt}, ${messages.id}) > (select m.created_at, m.id from ${messages} m where m.id = ${cursor})`,
        );
      }
      const rows = await db
        .select()
        .from(messages)
        .where(and(...conditions))
        .orderBy(asc(messages.createdAt), asc(messages.id))
        .limit(limit + 1);
      const items = rows.slice(0, limit);
      const nextCursor = rows.length > limit ? (items.at(-1)?.id ?? null) : null;
      return { items, nextCursor };
    },

    async readTail(conversationId, options) {
      if ((await get(conversationId)) === null) {
        return null;
      }
      const { after, limit } = options;
      if (after !== undefined) {
        const [anchor] = IdSchema.safeParse(after).success
          ? await db
              .select({ id: messages.id })
              .from(messages)
              .where(and(eq(messages.id, after), eq(messages.conversationId, conversationId)))
              .limit(1)
          : [];
        if (anchor === undefined) {
          throw validationFailed([{ path: "after", message: "Unknown message id" }]);
        }
        return db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              sql`(${messages.createdAt}, ${messages.id}) > (select m.created_at, m.id from ${messages} m where m.id = ${after})`,
            ),
          )
          .orderBy(asc(messages.createdAt), asc(messages.id))
          .limit(limit);
      }
      const newest = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(limit);
      return newest.reverse();
    },

    async postMessage(input) {
      return transaction(db, async (tx) => {
        // Locking the conversation serialises posts to it, so each job sees the session and the
        // device the previous turn left behind.
        const [conversation] = await tx
          .select({
            id: conversations.id,
            workspaceId: conversations.workspaceId,
            producerSessionId: conversations.producerSessionId,
            deviceId: conversations.deviceId,
            contentItemId: conversations.contentItemId,
            workspaceStatus: workspaces.status,
            // A project's conversation (`studio_projects.conversation_id`); the oldest if several.
            studioProjectId: sql<
              string | null
            >`(select ${studioProjects.id} from ${studioProjects} where ${studioProjects.conversationId} = ${conversations.id} order by ${studioProjects.createdAt}, ${studioProjects.id} limit 1)`,
          })
          .from(conversations)
          .innerJoin(workspaces, eq(workspaces.id, conversations.workspaceId))
          .where(eq(conversations.id, input.conversationId))
          .limit(1)
          .for("update", { of: conversations });
        if (conversation === undefined) {
          throw notFound("Conversation not found.");
        }

        // The stage the person was looking at, kept only in a project's conversation.
        const stage = conversation.studioProjectId === null ? undefined : input.stage;
        const runAgent = input.runAgent ?? true;
        // The model, like the stage, only applies in a project's conversation.
        const model = conversation.studioProjectId === null ? undefined : input.model;
        const blocks = userBlocks(stage, input.source, model);
        const [inserted] = await tx
          .insert(messages)
          .values({
            conversationId: conversation.id,
            role: "user",
            authorUserId: input.userId,
            clientMessageId: input.clientMessageId,
            content: blocks.length === 0 ? { text: input.text } : { text: input.text, blocks },
          })
          .onConflictDoNothing({ target: [messages.conversationId, messages.clientMessageId] })
          .returning();

        if (inserted === undefined) {
          const [existing] = await tx
            .select()
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conversation.id),
                eq(messages.clientMessageId, input.clientMessageId),
              ),
            )
            .limit(1);
          if (existing !== undefined && existing.jobId === null && !runAgent) {
            return { message: existing, job: null, created: false };
          }
          const job = existing?.jobId == null ? null : await jobs.get(existing.jobId, tx);
          if (existing === undefined || job === null) {
            throw conflict("This message was already posted.", { field: "clientMessageId" });
          }
          return { message: existing, job, created: false };
        }

        if (conversation.workspaceStatus === "archived") {
          throw archivedWorkspace();
        }

        if (!runAgent) {
          // Only recorded: no turn, so the producer session and its device stay as they were.
          await tx
            .update(conversations)
            .set({ lastMessageAt: inserted.createdAt })
            .where(eq(conversations.id, conversation.id));
          const payload = { message: toMessage(inserted) };
          afterCommit(tx, () => bus.publish({ type: "conversation.message.created", payload }));
          return { message: inserted, job: null, created: true };
        }

        const [project] =
          conversation.studioProjectId === null
            ? []
            : await tx
                .select({
                  title: studioProjects.title,
                  localPath: studioProjects.localPath,
                  recipe: studioProjects.recipe,
                  pipeline: studioProjects.pipeline,
                })
                .from(studioProjects)
                .where(eq(studioProjects.id, conversation.studioProjectId))
                .limit(1);

        const { job } = await jobs.enqueue(tx, {
          type: "producer.chat",
          payload: {
            conversationId: conversation.id,
            workspaceId: conversation.workspaceId,
            messageId: inserted.id,
            text: input.text,
            ...(conversation.producerSessionId === null
              ? {}
              : { producerSessionId: conversation.producerSessionId }),
            // An item's own conversation tells the producer session which item it is about.
            ...(conversation.contentItemId === null
              ? {}
              : { contentItemId: conversation.contentItemId }),
            // A project's conversation tells the producer session which project it is in.
            ...(conversation.studioProjectId === null
              ? {}
              : { studioProjectId: conversation.studioProjectId }),
            // The step of the project the message is about, when one was selected.
            ...(stage === undefined ? {} : { stage }),
            // The project's folder and skill, so a studio agent can set the session up.
            ...(project === undefined
              ? {}
              : { studioProject: studioProjectOfPayload(project, stage) }),
            // The model the owner chose for the turn, when one was.
            ...(model === undefined ? {} : { model }),
          },
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          deviceAffinity: conversation.deviceId,
          createdBy: input.userId,
        });

        // The user message points at the job that answers it, so a repeated post finds the job.
        const [message] = await tx
          .update(messages)
          .set({ jobId: job.id })
          .where(eq(messages.id, inserted.id))
          .returning();
        if (message === undefined) {
          throw new Error("message vanished inside its transaction");
        }
        await tx
          .update(conversations)
          .set({ lastMessageAt: message.createdAt })
          .where(eq(conversations.id, conversation.id));

        const payload = { message: toMessage(message) };
        afterCommit(tx, () => bus.publish({ type: "conversation.message.created", payload }));
        return { message, job, created: true };
      });
    },
  };
}
