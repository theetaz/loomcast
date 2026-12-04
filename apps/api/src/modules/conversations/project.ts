import { IdSchema, type MessageContent } from "@loomcast/contracts";
import {
  type ConversationRow,
  conversations,
  type Database,
  messages,
  studioArtifacts,
  studioProjects,
} from "@loomcast/db";
import { and, asc, eq } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { afterCommit, type Transaction, transaction } from "../../lib/db";
import { createStudioChanges } from "../studio/changes";
import { findProjectRow, projectNotFound, writableProject } from "../studio/projects";
import { toMessage } from "./service";

/** Most pinned artifacts the first system line names one by one. */
export const PROJECT_LINE_PINNED_LIMIT = 10;

/** The block on a project conversation's first message, for clients that link the project. */
export const STUDIO_PROJECT_BLOCK = "studio_project";

export interface ProjectConversationsDeps {
  db: Database;
  bus: EventBus;
}

export interface ProjectConversationResult {
  conversation: ConversationRow;
  /** True when this call started the conversation. */
  created: boolean;
}

export interface ProjectConversations {
  /**
   * The project's Chat conversation (`studio_projects.conversation_id`), started on first open:
   * the conversation, titled as the project, and its first `system` message naming the project
   * and its pinned artifacts. One per project, however many calls race. 404 for an unknown
   * project; 409 when an archived project or workspace would get a new one.
   */
  getOrCreate(studioProjectId: string, userId: string): Promise<ProjectConversationResult>;
}

interface PinnedArtifact {
  id: string;
  role: string;
  title: string;
}

/** The first line of a project's conversation. Artifact titles are the project's own text. */
export function projectConversationLine(
  project: { id: string; title: string },
  pinned: readonly PinnedArtifact[],
): MessageContent {
  const named = pinned
    .slice(0, PROJECT_LINE_PINNED_LIMIT)
    .map((artifact) => `"${artifact.title}" (${artifact.role})`);
  const more = pinned.length - named.length;
  const list =
    pinned.length === 0
      ? "Nothing is pinned yet."
      : `Pinned: ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`;
  return {
    text: `Chat about the studio project "${project.title}". ${list}`,
    blocks: [
      {
        type: STUDIO_PROJECT_BLOCK,
        studioProjectId: project.id,
        pinnedArtifactIds: pinned.map((artifact) => artifact.id),
      },
    ],
  };
}

export function createProjectConversations(deps: ProjectConversationsDeps): ProjectConversations {
  const { db, bus } = deps;
  const changes = createStudioChanges(bus);

  async function existing(tx: Transaction, conversationId: string | null) {
    if (conversationId === null) return null;
    const [row] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return row ?? null;
  }

  return {
    async getOrCreate(studioProjectId, userId) {
      if (!IdSchema.safeParse(studioProjectId).success) throw projectNotFound();
      return transaction(db, async (tx) => {
        // Read without a lock first, so an archived project can still open its conversation.
        const current = await findProjectRow(tx, studioProjectId);
        if (current === null) throw projectNotFound();
        const found = await existing(tx, current.conversationId);
        if (found !== null) return { conversation: found, created: false };

        // Locked: two first opens at once make one conversation.
        const project = await writableProject(tx, studioProjectId);
        const raced = await existing(tx, project.conversationId);
        if (raced !== null) return { conversation: raced, created: false };

        const [conversation] = await tx
          .insert(conversations)
          .values({ workspaceId: project.workspaceId, title: project.title, createdBy: userId })
          .returning();
        if (conversation === undefined) throw new Error("conversation was not inserted");

        const pinned = await tx
          .select({
            id: studioArtifacts.id,
            role: studioArtifacts.role,
            title: studioArtifacts.title,
          })
          .from(studioArtifacts)
          .where(
            and(eq(studioArtifacts.studioProjectId, project.id), eq(studioArtifacts.pinned, true)),
          )
          .orderBy(asc(studioArtifacts.createdAt), asc(studioArtifacts.id));
        const [message] = await tx
          .insert(messages)
          .values({
            conversationId: conversation.id,
            role: "system",
            content: projectConversationLine(project, pinned),
          })
          .returning();
        if (message === undefined) throw new Error("message was not inserted");
        const [started] = await tx
          .update(conversations)
          .set({ lastMessageAt: message.createdAt })
          .where(eq(conversations.id, conversation.id))
          .returning();

        await tx
          .update(studioProjects)
          .set({ conversationId: conversation.id })
          .where(eq(studioProjects.id, project.id));
        await changes.project(tx, project.id);
        const created = toMessage(message);
        afterCommit(tx, () =>
          bus.publish({ type: "conversation.message.created", payload: { message: created } }),
        );
        return { conversation: started ?? conversation, created: true };
      });
    },
  };
}
