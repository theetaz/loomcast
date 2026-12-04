import {
  type ContentItem,
  type CreateStudioLibraryItemRequest,
  mediaTypeOfMime,
} from "@loomcast/contracts";
import { assets } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { transaction } from "../../lib/db";
import { forbidden, HttpError, validationFailed } from "../../lib/errors";
import type { ContentService, PipelineActor } from "../content";
import type { StudioActor } from "./actor";
import { artifactNotFound, findArtifactRow } from "./artifacts";
import type { StudioContext } from "./context";
import { linkItemTx } from "./items";
import { writableProject } from "./projects";

export interface LibraryService {
  /**
   * Sends a `video` or `image` artifact to the Library (spec 3f): a content item made through the
   * composer's path (`content.create`, then a version holding the media) with no channel or time,
   * whose `media` asset points at the object the artifact already stores (no bytes are copied),
   * linked to the project. Nothing is scheduled. 400 for any other artifact or a file that is not
   * ready; 403 for a job token.
   */
  toLibrary(
    artifactId: string,
    input: CreateStudioLibraryItemRequest,
    actor: StudioActor,
  ): Promise<ContentItem>;
}

/** The content service's actor for a person or a token. */
function pipelineActor(actor: StudioActor): PipelineActor {
  if (actor.kind === "user") return { kind: "user", id: actor.userId, userId: actor.userId };
  if (actor.kind === "token" && (actor.jobId ?? null) === null) {
    return { kind: "token", id: actor.tokenId, userId: actor.userId };
  }
  throw forbidden("A person or their own token sends outputs to the Library.");
}

export function createLibraryService(
  ctx: StudioContext,
  content: Pick<ContentService, "create" | "createVersion"> | null,
): LibraryService {
  return {
    async toLibrary(artifactId, input, actor) {
      const author = pipelineActor(actor);
      if (content === null) {
        throw new HttpError(503, "unavailable", "The Library is not available here.");
      }
      return transaction(ctx.db, async (tx) => {
        const artifact = await findArtifactRow(tx, artifactId);
        if (artifact === null) throw artifactNotFound();
        const project = await writableProject(tx, artifact.studioProjectId);
        if ((artifact.kind !== "video" && artifact.kind !== "image") || artifact.assetId === null) {
          throw validationFailed([
            { path: "id", message: "Only a video or an image goes to the Library" },
          ]);
        }
        const [stored] = await tx.select().from(assets).where(eq(assets.id, artifact.assetId));
        const type = stored === undefined ? null : mediaTypeOfMime(stored.mime);
        if (stored === undefined || stored.status !== "ready" || type === null) {
          throw validationFailed([{ path: "id", message: "The file is not ready to send" }]);
        }
        const createdVia = actor.kind === "user" ? "ui" : "mcp";
        const created = await content.create(
          project.workspaceId,
          { title: input.title, format: input.format },
          author,
          { tx, createdVia },
        );
        const itemId = created.item.id;
        const [media] = await tx
          .insert(assets)
          .values({
            workspaceId: project.workspaceId,
            itemId,
            kind: "media",
            status: "ready",
            bucket: stored.bucket,
            storageKey: stored.storageKey,
            filename: stored.filename,
            mime: stored.mime,
            bytes: stored.bytes,
            sha256: stored.sha256,
            width: stored.width,
            height: stored.height,
            durationMs: stored.durationMs,
            meta: stored.meta,
            createdByUser: author.userId,
            finalizedAt: ctx.clock.now(),
          })
          .returning();
        if (media === undefined) throw new Error("the media asset was not inserted");
        const { item } = await content.createVersion(
          tx,
          itemId,
          { media: [{ assetId: media.id, type }] },
          author,
          { createdVia },
        );
        await linkItemTx(tx, project, itemId);
        await ctx.changes.project(tx, project.id);
        return item;
      });
    },
  };
}
