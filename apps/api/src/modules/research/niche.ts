import type { PutWorkspaceNicheRequest, WorkspaceNiche } from "@loomcast/contracts";
import { type WorkspaceNicheRow, workspaceNiches } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { type Executor, transaction } from "../../lib/db";
import { actorUserId, type StudioActor } from "../studio/actor";
import { archivedWorkspace, type ResearchContext } from "./context";

export interface NicheService {
  /** The workspace's niche, or the empty niche before it was saved. Null for no workspace. */
  get(workspaceId: string, executor?: Executor): Promise<WorkspaceNiche | null>;
  /**
   * Replaces the niche and queues `research.recompute`, since relevance is scored against it.
   * 409 `archived` for an archived workspace; null for no workspace.
   */
  put(
    workspaceId: string,
    input: PutWorkspaceNicheRequest,
    actor: StudioActor,
  ): Promise<WorkspaceNiche | null>;
}

export function emptyNiche(workspaceId: string): WorkspaceNiche {
  return {
    workspaceId,
    statement: null,
    keywords: [],
    topics: [],
    audience: null,
    exclusions: [],
    updatedBy: null,
    updatedAt: null,
  };
}

export function toWorkspaceNiche(row: WorkspaceNicheRow): WorkspaceNiche {
  return {
    workspaceId: row.workspaceId,
    statement: row.statement,
    keywords: row.keywords,
    topics: row.topics,
    audience: row.audience,
    exclusions: row.exclusions,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The stored niche of a workspace, or the empty one. Assumes the workspace exists. */
export async function loadNiche(executor: Executor, workspaceId: string): Promise<WorkspaceNiche> {
  const [row] = await executor
    .select()
    .from(workspaceNiches)
    .where(eq(workspaceNiches.workspaceId, workspaceId));
  return row === undefined ? emptyNiche(workspaceId) : toWorkspaceNiche(row);
}

export function createNicheService(ctx: ResearchContext): NicheService {
  return {
    async get(workspaceId, executor = ctx.db) {
      if ((await ctx.workspace(executor, workspaceId)) === null) return null;
      return loadNiche(executor, workspaceId);
    },

    async put(workspaceId, input, actor) {
      return transaction(ctx.db, async (tx) => {
        const workspace = await ctx.workspace(tx, workspaceId);
        if (workspace === null) return null;
        if (workspace.archived) throw archivedWorkspace();
        const values = {
          statement: input.statement === null || input.statement === "" ? null : input.statement,
          keywords: [...input.keywords],
          topics: [...input.topics],
          audience: input.audience === null || input.audience === "" ? null : input.audience,
          exclusions: [...input.exclusions],
          updatedBy: actorUserId(actor),
          updatedAt: ctx.clock.now(),
        };
        const [row] = await tx
          .insert(workspaceNiches)
          .values({ workspaceId, ...values })
          .onConflictDoUpdate({ target: workspaceNiches.workspaceId, set: values })
          .returning();
        if (row === undefined) throw new Error("the niche was not stored");
        await ctx.scheduleRecompute(tx, workspaceId);
        return toWorkspaceNiche(row);
      });
    },
  };
}
