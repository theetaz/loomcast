import {
  type CreateStudioNoteRequest,
  IdSchema,
  type StudioNote,
  type UpdateStudioNoteRequest,
} from "@loomcast/contracts";
import { type StudioNoteRow, studioNotes } from "@loomcast/db";
import { eq, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { forbidden, notFound } from "../../lib/errors";
import { actorColumns, loadActorNames, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { toStudioNote } from "./mappers";
import { writableProject } from "./projects";

export interface UpdateNoteOptions {
  /** Only the note's own author may change it (MCP `studio.add_note` with a `noteId`). */
  ownOnly?: boolean;
}

export interface NotesService {
  create(
    studioProjectId: string,
    input: CreateStudioNoteRequest,
    actor: StudioActor,
  ): Promise<StudioNote>;
  update(
    id: string,
    input: UpdateStudioNoteRequest,
    actor: StudioActor,
    options?: UpdateNoteOptions,
  ): Promise<StudioNote>;
  delete(id: string, actor: StudioActor): Promise<void>;
}

export const noteNotFound = () => notFound("No studio note has that id.");

export async function findNoteRow(executor: Executor, id: string): Promise<StudioNoteRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioNotes).where(eq(studioNotes.id, id));
  return row ?? null;
}

function isAuthor(row: StudioNoteRow, actor: StudioActor): boolean {
  const author = actorColumns(actor);
  return row.authorUser === author.userId && row.authorToken === author.tokenId;
}

export function createNotesService(ctx: StudioContext): NotesService {
  const { db, changes } = ctx;

  async function mapped(tx: Transaction, row: StudioNoteRow): Promise<StudioNote> {
    const names = await loadActorNames(tx, [{ userId: row.authorUser, tokenId: row.authorToken }]);
    return toStudioNote(row, names);
  }

  return {
    async create(studioProjectId, input, actor) {
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const author = actorColumns(actor);
        const [row] = await tx
          .insert(studioNotes)
          .values({
            studioProjectId: project.id,
            title: input.title ?? null,
            bodyMd: input.bodyMd,
            pinned: input.pinned ?? false,
            authorUser: author.userId,
            authorToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the note was not inserted");
        await changes.note(tx, project.workspaceId, project.id);
        return mapped(tx, row);
      });
    },

    async update(id, input, actor, options = {}) {
      return transaction(db, async (tx) => {
        const row = await findNoteRow(tx, id);
        if (row === null) throw noteNotFound();
        const project = await writableProject(tx, row.studioProjectId);
        if (options.ownOnly === true && !isAuthor(row, actor)) {
          throw forbidden("Only the note's author can change it.");
        }
        const [updated] = await tx
          .update(studioNotes)
          .set({
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.bodyMd === undefined ? {} : { bodyMd: input.bodyMd }),
            ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
            updatedAt: sql`greatest(now(), ${studioNotes.updatedAt} + interval '1 millisecond')`,
          })
          .where(eq(studioNotes.id, id))
          .returning();
        if (updated === undefined) throw noteNotFound();
        await changes.note(tx, project.workspaceId, project.id);
        return mapped(tx, updated);
      });
    },

    async delete(id, _actor) {
      await transaction(db, async (tx) => {
        const row = await findNoteRow(tx, id);
        if (row === null) throw noteNotFound();
        const project = await writableProject(tx, row.studioProjectId);
        await tx.delete(studioNotes).where(eq(studioNotes.id, id));
        await changes.note(tx, project.workspaceId, project.id);
      });
    },
  };
}
