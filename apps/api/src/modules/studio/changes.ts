import { studioProjects } from "@loomcast/db";
import { eq, sql } from "drizzle-orm";
import type { Transaction } from "../../lib/db";

/**
 * Every studio write reports what it changed here, inside its transaction. A change to anything
 * in a project makes the project the most recently updated one.
 */
export interface StudioChanges {
  /** The project itself, or anything in it, changed. */
  project(tx: Transaction, studioProjectId: string): Promise<void>;
}

export function createStudioChanges(): StudioChanges {
  return {
    async project(tx, studioProjectId) {
      await tx
        .update(studioProjects)
        .set({ updatedAt: sql`now()` })
        .where(eq(studioProjects.id, studioProjectId));
    },
  };
}
