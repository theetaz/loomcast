import {
  type CreateStudioCommentRequest,
  IdSchema,
  type StudioComment,
  type StudioCommentTarget,
} from "@loomcast/contracts";
import {
  type StudioCommentRow,
  studioArtifacts,
  studioComments,
  studioNotes,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { notFound, validationFailed } from "../../lib/errors";
import { actorColumns, actorUserId, loadActorNames, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { toStudioComment } from "./mappers";
import { writableProject } from "./projects";

export interface CommentsService {
  /** Comments on the project or one thing in it; a target outside the project is a 400. */
  create(
    studioProjectId: string,
    input: CreateStudioCommentRequest,
    actor: StudioActor,
  ): Promise<StudioComment>;
  resolve(id: string, actor: StudioActor): Promise<StudioComment>;
  reopen(id: string, actor: StudioActor): Promise<StudioComment>;
}

export const commentNotFound = () => notFound("No studio comment has that id.");

const TARGET_TABLES = {
  source: studioSources,
  run: studioRuns,
  artifact: studioArtifacts,
  note: studioNotes,
} as const;

/** Whether the row a comment targets belongs to the project. */
async function targetInProject(
  tx: Transaction,
  studioProjectId: string,
  type: StudioCommentTarget,
  id: string | null,
): Promise<boolean> {
  if (type === "project" || type === "stage") return true;
  if (id === null || !IdSchema.safeParse(id).success) return false;
  const table = TARGET_TABLES[type];
  const [row] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), eq(table.studioProjectId, studioProjectId)))
    .limit(1);
  return row !== undefined;
}

export async function findCommentRow(
  executor: Executor,
  id: string,
): Promise<StudioCommentRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioComments).where(eq(studioComments.id, id));
  return row ?? null;
}

export function createCommentsService(ctx: StudioContext): CommentsService {
  const { db, changes } = ctx;

  async function mapped(tx: Transaction, row: StudioCommentRow): Promise<StudioComment> {
    const names = await loadActorNames(tx, [{ userId: row.authorUser, tokenId: row.authorToken }]);
    return toStudioComment(row, names);
  }

  async function setResolved(id: string, actor: StudioActor, resolved: boolean) {
    return transaction(db, async (tx) => {
      const row = await findCommentRow(tx, id);
      if (row === null) throw commentNotFound();
      const project = await writableProject(tx, row.studioProjectId);
      const [updated] = await tx
        .update(studioComments)
        .set(
          resolved
            ? { resolvedAt: row.resolvedAt ?? ctx.clock.now(), resolvedBy: actorUserId(actor) }
            : { resolvedAt: null, resolvedBy: null },
        )
        .where(eq(studioComments.id, id))
        .returning();
      if (updated === undefined) throw commentNotFound();
      await changes.comment(tx, project.workspaceId, project.id);
      return mapped(tx, updated);
    });
  }

  return {
    async create(studioProjectId, input, actor) {
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const targetId = input.target.id ?? null;
        if (!(await targetInProject(tx, project.id, input.target.type, targetId))) {
          throw validationFailed([
            { path: "target.id", message: `No ${input.target.type} with that id in this project` },
          ]);
        }
        const author = actorColumns(actor);
        const [row] = await tx
          .insert(studioComments)
          .values({
            studioProjectId: project.id,
            targetType: input.target.type,
            targetId: input.target.type === "project" ? null : targetId,
            body: input.body,
            authorUser: author.userId,
            authorToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the comment was not inserted");
        await changes.comment(tx, project.workspaceId, project.id);
        return mapped(tx, row);
      });
    },
    resolve: (id, actor) => setResolved(id, actor, true),
    reopen: (id, actor) => setResolved(id, actor, false),
  };
}
