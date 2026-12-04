import {
  IdSchema,
  STUDIO_LIMITS,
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
  title: string;
  /** The text of a document or data artifact, at most `STUDIO_LIMITS.artifactText` bytes. */
  text: string;
  /** Order within the run and role; default the next one. */
  position?: number;
  /** Default `run` with a run, else `upload` for a person and `agent` for a token. */
  origin?: StudioArtifactOrigin;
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

/** The next free position of a role within a run (0 outside runs). */
export async function nextPosition(tx: Transaction, runId: string | null, role: string) {
  if (runId === null) return 0;
  const [row] = await tx
    .select({
      next: sql<number>`coalesce(max(${studioArtifacts.position}) + 1, 0)`.mapWith(Number),
    })
    .from(studioArtifacts)
    .where(and(eq(studioArtifacts.runId, runId), eq(studioArtifacts.role, role)));
  return row?.next ?? 0;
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
            title: input.title,
            text: input.text,
            origin: input.origin ?? defaultOrigin(run, actor),
            position: input.position ?? (await nextPosition(tx, run?.id ?? null, input.role)),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the artifact was not inserted");
        await changes.project(tx, project.id);
        return { artifact: await listed(tx, row.id), upload: null, created: true };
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
        await changes.project(tx, row.studioProjectId);
        return listed(tx, id);
      });
    },

    async delete(id, _actor) {
      await transaction(db, async (tx) => {
        const row = await findArtifactRow(tx, id);
        if (row === null) throw artifactNotFound();
        await writableProject(tx, row.studioProjectId);
        await tx.delete(studioArtifacts).where(eq(studioArtifacts.id, id));
        await changes.project(tx, row.studioProjectId);
      });
    },
  };
}
