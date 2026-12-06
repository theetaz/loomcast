import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { ProgressStepKeySchema } from "../pipeline/progress";
import { ActorRefSchema } from "./actor";

/**
 * A stage review is the owner's gate between two production steps: the producer asks for one when
 * a stage's work is ready (`requested`), and a person approves it or asks for changes. A stage
 * keeps every round; the newest is the stage's current review.
 */
export const STUDIO_REVIEW_STATES = ["requested", "approved", "changes_requested"] as const;
export const StudioReviewStateSchema = z.enum(STUDIO_REVIEW_STATES);
export type StudioReviewState = (typeof STUDIO_REVIEW_STATES)[number];

/** The review states that end a round. */
export const DECIDED_STUDIO_REVIEW_STATES = [
  "approved",
  "changes_requested",
] as const satisfies readonly StudioReviewState[];

export function isDecidedStudioReviewState(state: StudioReviewState): boolean {
  return (DECIDED_STUDIO_REVIEW_STATES as readonly string[]).includes(state);
}

export const StudioStageReviewSchema = z.object({
  id: IdSchema,
  studioProjectId: IdSchema,
  stage: ProgressStepKeySchema,
  /** 1 for a stage's first review, then one more for each round after a decision. */
  round: z.number().int().min(1),
  state: StudioReviewStateSchema,
  /** What to look at, markdown, written by whoever asked. */
  summary: z.string(),
  /** The artifacts to review, artifacts of the same project, in the order given. */
  artifactIds: z.array(IdSchema),
  requestedBy: ActorRefSchema,
  requestedAt: TimestampSchema,
  decidedBy: ActorRefSchema.nullable(),
  decidedAt: TimestampSchema.nullable(),
  /** Why, for a decision; always set when changes were requested. */
  decisionNote: z.string().nullable(),
});
export type StudioStageReview = z.infer<typeof StudioStageReviewSchema>;

/**
 * Each stage's newest review, from a list of a project's reviews in any order. A stage without a
 * review has no entry.
 */
export function latestStudioReviews(
  reviews: readonly StudioStageReview[],
): Map<StudioStageReview["stage"], StudioStageReview> {
  const latest = new Map<StudioStageReview["stage"], StudioStageReview>();
  for (const review of reviews) {
    const current = latest.get(review.stage);
    if (current === undefined || review.round > current.round) latest.set(review.stage, review);
  }
  return latest;
}
