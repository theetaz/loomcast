import {
  type AssetMimeType,
  type ChatModelId,
  deriveArtifactStage,
  IdSchema,
  type ProgressStepKey,
  STUDIO_LIMITS,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  type StudioArtifact,
  type StudioArtifactDetail,
  type StudioArtifactKind,
  type StudioArtifactOrigin,
  type UpdateStudioArtifactRequest,
  type UploadInstructions,
} from "@loomcast/contracts";
import {
  type AssetRow,
  assets,
  type StudioArtifactRow,
  type StudioProjectRow,
  type StudioRunRow,
  studioArtifacts,
  studioRuns,
} from "@loomcast/db";
import { and, eq, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { forbidden, notFound, validationFailed } from "../../lib/errors";
import type { AssetActor } from "../assets/service";
import { actorColumns, loadActorNames, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { loadArtifacts, toStudioArtifactDetail } from "./mappers";
import { findProjectRow, projectNotFound, writableProject } from "./projects";

export interface AddArtifactInput {
  studioProjectId: string;
  /** The run it came from. A job token may add artifacts to its own run only. */
  runId?: string;
  /** Default: the run's source. */
  sourceId?: string;
  kind: StudioArtifactKind;
  /** Such as `analysis.workflow` or `decode.frames`. */
  role: string;
  /** The stage it belongs to; default the run's stage, else the one its role implies. */
  stage?: ProgressStepKey;
  title: string;
  /** The text of a document or data artifact, at most `STUDIO_LIMITS.artifactText` bytes. */
  text: string;
  /** Order within the run and role; default the next one. */
  position?: number;
  /** Default `run` with a run, else `upload` for a person and `agent` for a token. */
  origin?: StudioArtifactOrigin;
  /** The chat model that made it; default the run's. */
  model?: ChatModelId;
}

export interface UploadArtifactInput {
  studioProjectId: string;
  /** The run it came from. A job token may add artifacts to its own run only. */
  runId?: string;
  /** Default: the run's source. */
  sourceId?: string;
  /** Default: from the MIME type (image, video, audio, else file). */
  kind?: StudioArtifactKind;
  /** Default `upload`. */
  role?: string;
  /** The stage it belongs to; default the run's stage, else the one its role implies. */
  stage?: ProgressStepKey;
  /** Default: the file name. */
  title?: string;
  filename: string;
  mime: AssetMimeType;
  bytes: number;
  /** Lowercase hex. */
  sha256: string;
  position?: number;
  origin?: StudioArtifactOrigin;
  /** The chat model that made it; default the run's. */
  model?: ChatModelId;
}

export interface AddedArtifact {
  artifact: StudioArtifact;
  /** Where to PUT a file's bytes; null for text, or when the bytes are already stored. */
  upload: UploadInstructions | null;
  /** False when the run already had this output (same role and content). */
  created: boolean;
}

export interface ArtifactsService {
  /**
   * Adds a text output to a project or one of its runs. Within a run, the same role and text
   * again returns the stored artifact, so a requeued run adds nothing twice.
   */
  add(input: AddArtifactInput, actor: StudioActor): Promise<AddedArtifact>;
  /**
   * Adds a file to a project or one of its runs: a `studio` asset of the workspace (at most
   * 500 MB) and the artifact holding it, with the upload instructions (null when the workspace
   * already stores those bytes). Within a run, the same role and SHA-256 again returns the stored
   * artifact. PUT the bytes, then `finalize`.
   */
  upload(input: UploadArtifactInput, actor: StudioActor): Promise<AddedArtifact>;
  /**
   * Verifies an artifact's uploaded file (size and SHA-256); the asset becomes ready or failed.
   * 409 `upload_missing` while nothing is stored yet.
   */
  finalize(id: string, actor: StudioActor): Promise<StudioArtifact>;
  /** The artifact with its text, or null. */
  get(id: string): Promise<StudioArtifactDetail | null>;
  /** Renames or pins an artifact. */
  update(
    id: string,
    input: UpdateStudioArtifactRequest,
    actor: StudioActor,
  ): Promise<StudioArtifact>;
  /** Deletes an artifact (its stored file stays with the workspace). */
  delete(id: string, actor: StudioActor): Promise<void>;
}

export const artifactNotFound = () => notFound("No studio artifact has that id.");

/** An artifact row, or null. */
export async function findArtifactRow(
  executor: Executor,
  id: string,
): Promise<StudioArtifactRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioArtifacts).where(eq(studioArtifacts.id, id));
  return row ?? null;
}

/**
 * The project and run an artifact is written to. A job token writes to its own job's run only
 * (403 otherwise), and may finish writing it after the project was archived; anyone else needs a
 * writable project.
 */
export async function artifactTarget(
  tx: Transaction,
  studioProjectId: string,
  runId: string | undefined | null,
  actor: StudioActor,
): Promise<{ project: StudioProjectRow; run: StudioRunRow | null }> {
  const jobId = actor.kind === "token" ? (actor.jobId ?? null) : null;
  let run: StudioRunRow | null = null;
  if (runId !== undefined && runId !== null) {
    const [row] = IdSchema.safeParse(runId).success
      ? await tx
          .select()
          .from(studioRuns)
          .where(and(eq(studioRuns.id, runId), eq(studioRuns.studioProjectId, studioProjectId)))
      : [];
    if (row === undefined) {
      throw validationFailed([{ path: "runId", message: "No run with that id in this project" }]);
    }
    run = row;
  }
  if (jobId !== null) {
    if (run === null || run.jobId !== jobId) {
      throw forbidden("A job token may add artifacts to its own run only.");
    }
    const project = await findProjectRow(tx, studioProjectId);
    if (project === null) throw projectNotFound();
    return { project, run };
  }
  return { project: await writableProject(tx, studioProjectId), run };
}

/** Roles whose artifacts are versions of one thing per project, numbered across its runs. */
export function isVersionedRole(role: string): boolean {
  return role === STUDIO_SCRIPT_DRAFT_ROLE || role === STUDIO_SCRIPT_FINAL_ROLE;
}

/** The next version (position) of a versioned role in a project, whatever run wrote it. */
export async function nextProjectPosition(tx: Transaction, studioProjectId: string, role: string) {
  const [row] = await tx
    .select({
      next: sql<number>`coalesce(max(${studioArtifacts.position}) + 1, 0)`.mapWith(Number),
    })
    .from(studioArtifacts)
    .where(
      and(eq(studioArtifacts.studioProjectId, studioProjectId), eq(studioArtifacts.role, role)),
    );
  return row?.next ?? 0;
}

/**
 * The next free position of a role within a run (0 outside runs). A versioned role (a script)
 * counts across the whole project, so a skill run's script is the next version.
 */
export async function nextPosition(
  tx: Transaction,
  runId: string | null,
  role: string,
  studioProjectId?: string,
) {
  if (studioProjectId !== undefined && isVersionedRole(role)) {
    return nextProjectPosition(tx, studioProjectId, role);
  }
  if (runId === null) return 0;
  const [row] = await tx
    .select({
      next: sql<number>`coalesce(max(${studioArtifacts.position}) + 1, 0)`.mapWith(Number),
    })
    .from(studioArtifacts)
    .where(and(eq(studioArtifacts.runId, runId), eq(studioArtifacts.role, role)));
  return row?.next ?? 0;
}

/** The kind of artifact a file is shown as, from its MIME type. */
export function artifactKindOf(mime: string): StudioArtifactKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

/** Who uploads a studio file, as the assets service records it. */
function assetActorOf(actor: StudioActor): AssetActor {
  if (actor.kind === "user") return { kind: "user", id: actor.userId, userId: actor.userId };
  if (actor.kind === "token") {
    return { kind: "token", id: actor.tokenId, userId: actor.userId, jobId: actor.jobId ?? null };
  }
  throw forbidden("Files are uploaded by a person or an agent.");
}

export function defaultOrigin(run: StudioRunRow | null, actor: StudioActor): StudioArtifactOrigin {
  if (run !== null) return "run";
  return actor.kind === "user" ? "upload" : "agent";
}

export function createArtifactsService(ctx: StudioContext): ArtifactsService {
  const { db, changes } = ctx;

  async function detail(executor: Executor, row: StudioArtifactRow): Promise<StudioArtifactDetail> {
    let asset: AssetRow | null = null;
    if (row.assetId !== null) {
      [asset = null] = await executor.select().from(assets).where(eq(assets.id, row.assetId));
    }
    const names = await loadActorNames(executor, [
      { userId: row.createdByUser, tokenId: row.createdByToken },
    ]);
    return toStudioArtifactDetail(row, asset, names);
  }

  async function listed(executor: Executor, id: string): Promise<StudioArtifact> {
    const [artifact] = await loadArtifacts(executor, eq(studioArtifacts.id, id));
    if (artifact === undefined) throw artifactNotFound();
    return artifact;
  }

  return {
    async add(input, actor) {
      if (Buffer.byteLength(input.text, "utf8") > STUDIO_LIMITS.artifactText) {
        throw validationFailed(
          [{ path: "text", message: `At most ${STUDIO_LIMITS.artifactText} bytes` }],
          "The artifact's text is too large.",
        );
      }
      return transaction(db, async (tx) => {
        const { project, run } = await artifactTarget(
          tx,
          input.studioProjectId,
          input.runId,
          actor,
        );
        if (run !== null) {
          const [same] = await tx
            .select({ id: studioArtifacts.id })
            .from(studioArtifacts)
            .where(
              and(
                eq(studioArtifacts.runId, run.id),
                eq(studioArtifacts.role, input.role),
                eq(studioArtifacts.text, input.text),
              ),
            )
            .limit(1);
          if (same !== undefined) {
            return { artifact: await listed(tx, same.id), upload: null, created: false };
          }
        }
        const author = actorColumns(actor);
        const [row] = await tx
          .insert(studioArtifacts)
          .values({
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: run?.id ?? null,
            sourceId: input.sourceId ?? run?.sourceId ?? null,
            kind: input.kind,
            role: input.role,
            stage: input.stage ?? deriveArtifactStage({ role: input.role, runStage: run?.stage }),
            title: input.title,
            text: input.text,
            origin: input.origin ?? defaultOrigin(run, actor),
            model: input.model ?? run?.model ?? null,
            position:
              input.position ?? (await nextPosition(tx, run?.id ?? null, input.role, project.id)),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the artifact was not inserted");
        await changes.artifact(tx, project.workspaceId, project.id, row.id);
        return { artifact: await listed(tx, row.id), upload: null, created: true };
      });
    },

    async upload(input, actor) {
      const assetActor = assetActorOf(actor);
      const role = input.role ?? "upload";
      const { project } = await transaction(db, (tx) =>
        artifactTarget(tx, input.studioProjectId, input.runId, actor),
      );
      const { asset, upload } = await ctx.assets.createUpload(
        {
          workspaceId: project.workspaceId,
          kind: "studio",
          filename: input.filename,
          mime: input.mime,
          bytes: input.bytes,
          sha256: input.sha256,
        },
        assetActor,
      );
      return transaction(db, async (tx) => {
        const { run } = await artifactTarget(tx, input.studioProjectId, input.runId, actor);
        if (run !== null) {
          const [same] = await tx
            .select({ id: studioArtifacts.id })
            .from(studioArtifacts)
            .where(
              and(
                eq(studioArtifacts.runId, run.id),
                eq(studioArtifacts.role, role),
                eq(studioArtifacts.assetId, asset.id),
              ),
            )
            .limit(1);
          if (same !== undefined) {
            return { artifact: await listed(tx, same.id), upload, created: false };
          }
        }
        const author = actorColumns(actor);
        const [row] = await tx
          .insert(studioArtifacts)
          .values({
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: run?.id ?? null,
            sourceId: input.sourceId ?? run?.sourceId ?? null,
            kind: input.kind ?? artifactKindOf(input.mime),
            role,
            stage: input.stage ?? deriveArtifactStage({ role, runStage: run?.stage }),
            title: (input.title ?? input.filename).slice(0, STUDIO_LIMITS.artifactTitle),
            assetId: asset.id,
            origin: input.origin ?? defaultOrigin(run, actor),
            model: input.model ?? run?.model ?? null,
            position: input.position ?? (await nextPosition(tx, run?.id ?? null, role)),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the artifact was not inserted");
        await changes.artifact(tx, project.workspaceId, project.id, row.id);
        return { artifact: await listed(tx, row.id), upload, created: true };
      });
    },

    async finalize(id, actor) {
      const assetActor = assetActorOf(actor);
      const row = await transaction(db, async (tx) => {
        const found = await findArtifactRow(tx, id);
        if (found === null) throw artifactNotFound();
        await artifactTarget(tx, found.studioProjectId, found.runId, actor);
        return found;
      });
      if (row.assetId !== null) {
        await ctx.assets.finalize(row.assetId, {}, assetActor);
      }
      return transaction(db, async (tx) => {
        await ctx.changes.artifact(tx, row.workspaceId, row.studioProjectId, id);
        return listed(tx, id);
      });
    },

    async get(id) {
      const row = await findArtifactRow(db, id);
      return row === null ? null : detail(db, row);
    },

    async update(id, input, _actor) {
      return transaction(db, async (tx) => {
        const row = await findArtifactRow(tx, id);
        if (row === null) throw artifactNotFound();
        await writableProject(tx, row.studioProjectId);
        await tx
          .update(studioArtifacts)
          .set({
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
          })
          .where(eq(studioArtifacts.id, id));
        await changes.artifact(tx, row.workspaceId, row.studioProjectId, id);
        return listed(tx, id);
      });
    },

    async delete(id, _actor) {
      await transaction(db, async (tx) => {
        const row = await findArtifactRow(tx, id);
        if (row === null) throw artifactNotFound();
        await writableProject(tx, row.studioProjectId);
        await tx.delete(studioArtifacts).where(eq(studioArtifacts.id, id));
        await changes.artifact(tx, row.workspaceId, row.studioProjectId, id);
      });
    },
  };
}
