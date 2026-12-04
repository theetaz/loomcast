import { type PipelineState, progressStage, type Review, routes } from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { type MockDb, publish } from "./db";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

/**
 * Like the API after a decision: a request for changes on a reported item puts its card under
 * Script with the note until the producer reports again; any other decision moves it out of the
 * script, which ends that. Publishes the fresh progress.
 */
export function progressAfterReview(db: MockDb, review: Review, itemState: PipelineState) {
  const index = (db.progress ?? []).findIndex((entry) => entry.itemId === review.itemId);
  const current = db.progress?.[index];
  if (!db.progress || current === undefined) return;
  const changesRequested =
    review.decision === "request_changes"
      ? { reviewId: review.id, comment: review.comment ?? "", requestedAt: review.createdAt }
      : null;
  const progress = {
    ...current,
    itemState,
    changesRequested,
    ...(changesRequested
      ? { stage: "script" as const, health: "idle" as const }
      : progressStage(current.steps)),
  };
  db.progress[index] = progress;
  publish(db, { type: "content.progress.updated", payload: { progress } });
}

const unauthorized = () =>
  HttpResponse.json(
    { error: { code: "unauthorized", message: "Sign in to continue." } },
    { status: 401 },
  );

/** Production progress as reported, newest first; read-only like the API. */
export function createProgressHandlers(db: MockDb) {
  return [
    http.get(path("progress.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const found = (db.progress ?? []).find((item) => item.itemId === params.id);
      if (!found) {
        return HttpResponse.json(
          { error: { code: "not_found", message: "No progress was reported for that item." } },
          { status: 404 },
        );
      }
      return HttpResponse.json(found);
    }),
    http.get(path("progress.list"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const items = (db.progress ?? [])
        .filter((item) => item.workspaceId === params.workspaceId)
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
      return HttpResponse.json({ items });
    }),
  ];
}
