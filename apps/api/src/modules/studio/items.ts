import { contentItems, type StudioProjectRow, studioProjectItems } from "@loomcast/db";
import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "../../lib/db";
import { conflict, validationFailed } from "../../lib/errors";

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
