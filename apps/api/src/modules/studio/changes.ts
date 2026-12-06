import type { LiveEvent, StudioProject } from "@loomcast/contracts";
import { type StudioReviewRow, type StudioRunRow, studioProjects } from "@loomcast/db";
import { eq, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import { afterCommit, type Transaction } from "../../lib/db";
import { OFFLINE_LIVE, type RunLive } from "./live";
import { toStudioProjects, toStudioReviews, toStudioRuns } from "./mappers";

/**
 * Every studio write reports what it changed here, inside its transaction and after its last
 * write. A change to anything in a project makes it the most recently updated project, and once
 * the transaction commits the live stream gets `studio.project.updated` with the project as
 * listed, plus the event of what changed: `studio.run.updated` with the run, or a `…changed`
 * event with ids only, after which the web app refetches the project.
 */
export interface StudioChanges {
  /** The project itself changed. */
  project(tx: Transaction, studioProjectId: string): Promise<void>;
  source(tx: Transaction, workspaceId: string, studioProjectId: string): Promise<void>;
  run(tx: Transaction, run: StudioRunRow): Promise<void>;
  artifact(
    tx: Transaction,
    workspaceId: string,
    studioProjectId: string,
    artifactId: string,
  ): Promise<void>;
  note(tx: Transaction, workspaceId: string, studioProjectId: string): Promise<void>;
  comment(tx: Transaction, workspaceId: string, studioProjectId: string): Promise<void>;
  /** A stage review was asked for, asked again or decided: `studio.review.updated` with it. */
  review(tx: Transaction, workspaceId: string, row: StudioReviewRow): Promise<void>;
}

/** Per transaction, the latest event of each project and run, published once on commit. */
const pending = new WeakMap<Transaction, Map<string, LiveEvent>>();

export function createStudioChanges(bus: EventBus, live: RunLive = OFFLINE_LIVE): StudioChanges {
  /** Queues `event` under `key`; a later event under the same key in the same tx replaces it. */
  function queue(tx: Transaction, key: string, event: LiveEvent): void {
    const events = pending.get(tx);
    if (events !== undefined) {
      events.delete(key);
      events.set(key, event);
      return;
    }
    const created = new Map<string, LiveEvent>([[key, event]]);
    pending.set(tx, created);
    // Registered after the first event is queued: outside `transaction()` it runs at once.
    afterCommit(tx, () => {
      pending.delete(tx);
      for (const queued of created.values()) bus.publish(queued);
    });
  }

  async function project(tx: Transaction, studioProjectId: string): Promise<void> {
    const [row] = await tx
      .update(studioProjects)
      .set({ updatedAt: sql`now()` })
      .where(eq(studioProjects.id, studioProjectId))
      .returning();
    if (row === undefined) return;
    const [mapped]: StudioProject[] = await toStudioProjects(tx, [row]);
    if (mapped !== undefined) {
      queue(tx, `project:${studioProjectId}`, {
        type: "studio.project.updated",
        payload: { project: mapped },
      });
    }
  }

  return {
    project,
    async source(tx, workspaceId, studioProjectId) {
      queue(tx, `source:${studioProjectId}`, {
        type: "studio.source.changed",
        payload: { workspaceId, studioProjectId },
      });
      await project(tx, studioProjectId);
    },
    async run(tx, row) {
      const [run] = await toStudioRuns(tx, [row], live);
      if (run !== undefined) {
        queue(tx, `run:${row.id}`, { type: "studio.run.updated", payload: { run } });
      }
      await project(tx, row.studioProjectId);
    },
    async artifact(tx, workspaceId, studioProjectId, artifactId) {
      queue(tx, `artifact:${artifactId}`, {
        type: "studio.artifact.changed",
        payload: { workspaceId, studioProjectId, artifactId },
      });
      await project(tx, studioProjectId);
    },
    async note(tx, workspaceId, studioProjectId) {
      queue(tx, `note:${studioProjectId}`, {
        type: "studio.note.changed",
        payload: { workspaceId, studioProjectId },
      });
      await project(tx, studioProjectId);
    },
    async comment(tx, workspaceId, studioProjectId) {
      queue(tx, `comment:${studioProjectId}`, {
        type: "studio.comment.changed",
        payload: { workspaceId, studioProjectId },
      });
      await project(tx, studioProjectId);
    },
    async review(tx, workspaceId, row) {
      const [review] = await toStudioReviews(tx, [row]);
      if (review !== undefined) {
        queue(tx, `review:${row.id}`, {
          type: "studio.review.updated",
          payload: { workspaceId, review },
        });
      }
      await project(tx, row.studioProjectId);
    },
  };
}
