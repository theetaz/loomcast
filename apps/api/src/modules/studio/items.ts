import type { StudioProject } from "@loomcast/contracts";
import { contentItems, type StudioProjectRow, studioProjectItems } from "@loomcast/db";
import { and, eq, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import type { StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { projectNotFound, writableProject } from "./projects";

/**
 * Links a Library item of the project's workspace as an output, after the ones already linked.
 * Linking it again is a no-op; an item linked to another project is a 409.
 */
export async function linkItemTx(
  tx: Transaction,
  project: StudioProjectRow,
  itemId: string,
): Promise<void> {
  const [item] = await tx
    .select({ id: contentItems.id })
    .from(contentItems)
    .where(and(eq(contentItems.id, itemId), eq(contentItems.workspaceId, project.workspaceId)))
    .limit(1);
  if (item === undefined) {
    throw validationFailed([
      { path: "itemId", message: "No content item with that id in this workspace" },
    ]);
  }
  const [linked] = await tx
    .select({ studioProjectId: studioProjectItems.studioProjectId })
    .from(studioProjectItems)
    .where(eq(studioProjectItems.itemId, itemId))
    .limit(1);
  if (linked !== undefined) {
    if (linked.studioProjectId === project.id) return;
    throw conflict("The item belongs to another project.", {
      reason: "item_linked",
      studioProjectId: linked.studioProjectId,
    });
  }
  await tx.insert(studioProjectItems).values({
    studioProjectId: project.id,
    itemId,
    position: sql`(select coalesce(max(${studioProjectItems.position}) + 1, 0)
      from ${studioProjectItems} where ${studioProjectItems.studioProjectId} = ${project.id})`,
  });
}

export interface ItemsService {
  /**
   * Links a Library item of the project's workspace as an output; the first linked item is the
   * primary one, whose progress report drives the stages. 409 for an item of another project.
   */
  link(studioProjectId: string, itemId: string, actor: StudioActor): Promise<StudioProject>;
  /** Unlinks an item; the next one becomes primary. 404 when the item is not linked. */
  unlink(studioProjectId: string, itemId: string, actor: StudioActor): Promise<StudioProject>;
}

export function createItemsService(
  ctx: StudioContext,
  getProject: (id: string, executor: Executor) => Promise<StudioProject | null>,
): ItemsService {
  async function fresh(tx: Transaction, id: string): Promise<StudioProject> {
    const project = await getProject(id, tx);
    if (project === null) throw projectNotFound();
    return project;
  }

  return {
    async link(studioProjectId, itemId, _actor) {
      return transaction(ctx.db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        await linkItemTx(tx, project, itemId);
        await ctx.changes.project(tx, project.id);
        return fresh(tx, project.id);
      });
    },

    async unlink(studioProjectId, itemId, _actor) {
      return transaction(ctx.db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const removed = await tx
          .delete(studioProjectItems)
          .where(
            and(
              eq(studioProjectItems.studioProjectId, project.id),
              eq(studioProjectItems.itemId, itemId),
            ),
          )
          .returning({ itemId: studioProjectItems.itemId });
        if (removed.length === 0) throw notFound("The item is not linked to this project.");
        await ctx.changes.project(tx, project.id);
        return fresh(tx, project.id);
      });
    },
  };
}
