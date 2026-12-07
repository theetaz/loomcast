import {
  type ApproveStudioReviewRequest,
  CHAT_APPROVAL_NOTE_PREFIX,
  IdSchema,
  type ProgressStepKey,
  type ProgressStepStatus,
  type RequestStudioChangesRequest,
  type RequestStudioReviewRequest,
  STUDIO_LIMITS,
  type StudioComment,
  type StudioStage,
  type StudioStageReview,
} from "@loomcast/contracts";
import {
  type StudioProjectRow,
  type StudioReviewRow,
  studioArtifacts,
  studioComments,
  studioProjects,
  studioReviews,
} from "@loomcast/db";
import { and, asc, desc, eq, gte, inArray, max, or, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, forbidden, notFound, validationFailed } from "../../lib/errors";
import { actorColumns, loadActorNames, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { linkedItemIds, toStudioComment, toStudioReviews } from "./mappers";
import { findProjectRow, writableProject } from "./projects";
import { reportedSteps } from "./reported";

export const reviewNotFound = () => notFound("No stage review has that id.");

export interface RequestedReview {
  review: StudioStageReview;
  /** False when the stage's open review was asked again instead. */
  created: boolean;
}

/**
 * Stage reviews: the owner's gate between production steps. Whoever asks (a person or an agent's
 * token) names the stage, says what to look at and lists the artifacts; a person approves or asks
 * for changes. Asking sets the stage active, approving sets it done and asking for changes sets it
 * active again with the note, unless the stage's status is reported by a progress report.
 */
export interface ReviewsService {
  /** Every review of the project, newest first; null for an unknown project. */
  list(studioProjectId: string): Promise<StudioStageReview[] | null>;
  /** The stage's newest review, or null; null too for an unknown project. */
  latest(studioProjectId: string, stage: ProgressStepKey): Promise<StudioStageReview | null>;
  /**
   * Asks for a review of a stage. The stage's open review is asked again (its summary, artifacts
   * and asker replaced, `created: false`); otherwise a new round starts. 400 for an artifact
   * outside the project, 409 for an archived project.
   */
  request(
    studioProjectId: string,
    input: RequestStudioReviewRequest,
    actor: StudioActor,
  ): Promise<RequestedReview>;
  /** A person approves an open review; 403 for anyone else, 409 once it is decided. */
  approve(
    id: string,
    input: ApproveStudioReviewRequest,
    actor: StudioActor,
  ): Promise<StudioStageReview>;
  /**
   * Approves the stage's open review on the owner's word in the project chat: the review is
   * decided by `deciderUserId` (the author of the message the caller checked) with the note
   * "Approved in chat: <quote>". 409 when the stage has no open review.
   */
  approveFromChat(
    studioProjectId: string,
    stage: ProgressStepKey,
    deciderUserId: string,
    quote: string,
  ): Promise<StudioStageReview>;
  /** A person asks for changes on an open review, with a note; 403 and 409 as `approve`. */
  requestChanges(
    id: string,
    input: RequestStudioChangesRequest,
    actor: StudioActor,
  ): Promise<StudioStageReview>;
  /**
   * The comments made since the review's round was first asked for, on its stage or on an
   * artifact it lists, oldest first, resolved ones included.
   */
  commentsSince(review: StudioStageReview): Promise<StudioComment[]>;
}

async function findReviewRow(executor: Executor, id: string): Promise<StudioReviewRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioReviews).where(eq(studioReviews.id, id));
  return row ?? null;
}

export function createReviewsService(ctx: StudioContext): ReviewsService {
  const { db, changes } = ctx;

  async function mapped(tx: Executor, row: StudioReviewRow): Promise<StudioStageReview> {
    const [review] = await toStudioReviews(tx, [row]);
    if (review === undefined) throw new Error("the review was not mapped");
    return review;
  }

  /**
   * Moves a stage for a review: its status (unless a progress report sets it) and, when given,
   * its note. The project row is already locked by `writableProject`.
   */
  async function moveStage(
    tx: Transaction,
    project: StudioProjectRow,
    key: ProgressStepKey,
    status: ProgressStepStatus,
    note?: string,
  ) {
    const primary = (await linkedItemIds(tx, [project.id])).get(project.id)?.[0];
    const reported =
      primary !== undefined && (await reportedSteps(tx, [primary])).get(primary) !== undefined;
    const now = ctx.clock.now().toISOString();
    const pipeline = project.pipeline.map((stage): StudioStage => {
      if (stage.key !== key) return stage;
      const next: StudioStage = { ...stage };
      if (note !== undefined) next.note = note.slice(0, STUDIO_LIMITS.stageNote);
      if (!reported && stage.status !== status) {
        next.status = status;
        next.statusSource = "manual";
        next.error = null;
        next.startedAt = stage.startedAt ?? now;
        next.finishedAt = status === "done" ? now : null;
      }
      return next;
    });
    await tx.update(studioProjects).set({ pipeline }).where(eq(studioProjects.id, project.id));
  }

  async function decide(
    id: string,
    actor: StudioActor,
    state: "approved" | "changes_requested",
    note: string | null,
  ): Promise<StudioStageReview> {
    if (actor.kind !== "user") {
      throw forbidden("Only a person decides a stage review, in the web app.");
    }
    return decideAs(id, actor.userId, state, note);
  }

  async function decideAs(
    id: string,
    deciderUserId: string,
    state: "approved" | "changes_requested",
    note: string | null,
  ): Promise<StudioStageReview> {
    return transaction(db, async (tx) => {
      const found = await findReviewRow(tx, id);
      if (found === null) throw reviewNotFound();
      // The project first, as `request` locks it, then the review as it is now.
      const project = await writableProject(tx, found.studioProjectId);
      const [row] = await tx
        .select()
        .from(studioReviews)
        .where(eq(studioReviews.id, id))
        .for("update");
      if (row === undefined) throw reviewNotFound();
      if (row.state !== "requested") {
        throw conflict("This review was already decided.", {
          reason: "review_decided",
          state: row.state,
        });
      }
      const [updated] = await tx
        .update(studioReviews)
        .set({ state, decidedBy: deciderUserId, decidedAt: sql`now()`, decisionNote: note })
        .where(eq(studioReviews.id, id))
        .returning();
      if (updated === undefined) throw reviewNotFound();
      const stage = row.stage as ProgressStepKey;
      if (state === "approved") {
        await moveStage(tx, project, stage, "done");
      } else {
        await moveStage(tx, project, stage, "active", note ?? undefined);
      }
      await changes.review(tx, project.workspaceId, updated);
      return mapped(tx, updated);
    });
  }

  return {
    async list(studioProjectId) {
      const project = await findProjectRow(db, studioProjectId);
      if (project === null) return null;
      const rows = await db
        .select()
        .from(studioReviews)
        .where(eq(studioReviews.studioProjectId, project.id))
        .orderBy(desc(studioReviews.createdAt), desc(studioReviews.round));
      return toStudioReviews(db, rows);
    },

    async latest(studioProjectId, stage) {
      if (!IdSchema.safeParse(studioProjectId).success) return null;
      const [row] = await db
        .select()
        .from(studioReviews)
        .where(
          and(eq(studioReviews.studioProjectId, studioProjectId), eq(studioReviews.stage, stage)),
        )
        .orderBy(desc(studioReviews.round))
        .limit(1);
      return row === undefined ? null : mapped(db, row);
    },

    async request(studioProjectId, input, actor) {
      return transaction(db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const artifactIds = input.artifactIds;
        if (artifactIds.length > 0) {
          const found = await tx
            .select({ id: studioArtifacts.id })
            .from(studioArtifacts)
            .where(
              and(
                eq(studioArtifacts.studioProjectId, project.id),
                inArray(studioArtifacts.id, artifactIds),
              ),
            );
          const known = new Set(found.map((row) => row.id));
          const missing = artifactIds.findIndex((artifactId) => !known.has(artifactId));
          if (missing >= 0) {
            throw validationFailed([
              {
                path: `artifactIds.${missing}`,
                message: "No artifact with that id in this project",
              },
            ]);
          }
        }
        const author = actorColumns(actor);
        const asker = {
          summary: input.summary,
          artifactIds,
          requestedByUser: author.userId,
          requestedByToken: author.tokenId,
          requestedAt: sql`now()`,
        };
        const [open] = await tx
          .select()
          .from(studioReviews)
          .where(
            and(
              eq(studioReviews.studioProjectId, project.id),
              eq(studioReviews.stage, input.stage),
              eq(studioReviews.state, "requested"),
            ),
          )
          .for("update");
        let row: StudioReviewRow | undefined;
        if (open !== undefined) {
          [row] = await tx
            .update(studioReviews)
            .set(asker)
            .where(eq(studioReviews.id, open.id))
            .returning();
        } else {
          const [last] = await tx
            .select({ round: max(studioReviews.round) })
            .from(studioReviews)
            .where(
              and(
                eq(studioReviews.studioProjectId, project.id),
                eq(studioReviews.stage, input.stage),
              ),
            );
          [row] = await tx
            .insert(studioReviews)
            .values({
              studioProjectId: project.id,
              stage: input.stage,
              round: (last?.round ?? 0) + 1,
              ...asker,
            })
            .returning();
        }
        if (row === undefined) throw new Error("the review was not stored");
        await moveStage(tx, project, input.stage, "active");
        await changes.review(tx, project.workspaceId, row);
        return { review: await mapped(tx, row), created: open === undefined };
      });
    },

    approve: (id, input, actor) => decide(id, actor, "approved", input.note || null),

    async approveFromChat(studioProjectId, stage, deciderUserId, quote) {
      if (!IdSchema.safeParse(studioProjectId).success) throw reviewNotFound();
      const [open] = await db
        .select({ id: studioReviews.id })
        .from(studioReviews)
        .where(
          and(
            eq(studioReviews.studioProjectId, studioProjectId),
            eq(studioReviews.stage, stage),
            eq(studioReviews.state, "requested"),
          ),
        )
        .limit(1);
      if (open === undefined) {
        throw conflict("This stage has no open review; ask for one with studio.request_review.", {
          reason: "no_open_review",
        });
      }
      const note = `${CHAT_APPROVAL_NOTE_PREFIX}${quote}`.slice(0, STUDIO_LIMITS.reviewNote);
      return decideAs(open.id, deciderUserId, "approved", note);
    },
    requestChanges: (id, input, actor) => decide(id, actor, "changes_requested", input.note),

    async commentsSince(review) {
      const [round] = await db
        .select({ createdAt: studioReviews.createdAt })
        .from(studioReviews)
        .where(eq(studioReviews.id, review.id));
      const since = round?.createdAt ?? new Date(review.requestedAt);
      const onStage = and(
        eq(studioComments.targetType, "stage"),
        eq(studioComments.targetId, review.stage),
      );
      const onArtifacts =
        review.artifactIds.length === 0
          ? undefined
          : and(
              eq(studioComments.targetType, "artifact"),
              inArray(studioComments.targetId, review.artifactIds),
            );
      const rows = await db
        .select()
        .from(studioComments)
        .where(
          and(
            eq(studioComments.studioProjectId, review.studioProjectId),
            gte(studioComments.createdAt, since),
            onArtifacts === undefined ? onStage : or(onStage, onArtifacts),
          ),
        )
        .orderBy(asc(studioComments.createdAt), asc(studioComments.id));
      const names = await loadActorNames(
        db,
        rows.map((row) => ({ userId: row.authorUser, tokenId: row.authorToken })),
      );
      return rows.map((row) => toStudioComment(row, names));
    },
  };
}
