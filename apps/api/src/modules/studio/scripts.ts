import {
  type CreateStudioTextArtifactRequest,
  deriveArtifactStage,
  isChatArtifactRole,
  STUDIO_LIMITS,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  type StudioArtifact,
  type StudioStage,
} from "@loomcast/contracts";
import { jobs, type StudioArtifactRow, studioArtifacts, studioProjects } from "@loomcast/db";
import { and, eq, ne } from "drizzle-orm";
import { type Transaction, transaction } from "../../lib/db";
import { forbidden, validationFailed } from "../../lib/errors";
import { actorColumns, type StudioActor } from "./actor";
import {
  artifactNotFound,
  artifactTarget,
  findArtifactRow,
  isVersionedRole,
  nextProjectPosition,
} from "./artifacts";
import type { StudioContext } from "./context";
import { linkedItemIds, loadArtifacts } from "./mappers";
import { writableProject } from "./projects";
import { reportedSteps } from "./reported";

export interface CreateTextOptions {
  /** The run it came from; a job token writes to its own run only. */
  runId?: string;
}

export interface ScriptsService {
  /**
   * A text artifact written in the app or by an agent, such as a script version (spec 3d). It goes
   * at the next position of its role (a script's version counts across the project), so versions
   * are never overwritten. Origin `user` for a person, `agent` for a token, `run` within a run.
   * A Chat session's job token (`producer.chat`) may write `script.draft` and `notes.*` only and
   * no run; any other job token writes to its own run only. `basedOn` must be an artifact of the
   * project. 400 for a text over `STUDIO_LIMITS.artifactText` bytes.
   */
  createText(
    studioProjectId: string,
    input: CreateStudioTextArtifactRequest,
    actor: StudioActor,
    options?: CreateTextOptions,
  ): Promise<StudioArtifact>;
  /**
   * Marks a `script.draft` version final: a pinned `script.final` copy (other finals are unpinned)
   * is the answer, and the project's `script` stage is set done unless its status is reported.
   * 400 for any other artifact.
   */
  markFinal(artifactId: string, actor: StudioActor): Promise<StudioArtifact>;
}

/** The type of job a job token was minted for, or null for any other actor. */
async function jobTypeOf(tx: Transaction, actor: StudioActor) {
  if (actor.kind !== "token" || (actor.jobId ?? null) === null) return null;
  const [job] = await tx
    .select({ type: jobs.type })
    .from(jobs)
    .where(eq(jobs.id, actor.jobId ?? ""));
  return job?.type ?? null;
}

export function createScriptsService(ctx: StudioContext): ScriptsService {
  const { db, changes } = ctx;

  async function listed(tx: Transaction, id: string): Promise<StudioArtifact> {
    const [artifact] = await loadArtifacts(tx, eq(studioArtifacts.id, id));
    if (artifact === undefined) throw artifactNotFound();
    return artifact;
  }

  /** Sets the project's script stage done, unless its status comes from a progress report. */
  async function scriptStageDone(tx: Transaction, studioProjectId: string) {
    const [project] = await tx
      .select()
      .from(studioProjects)
      .where(eq(studioProjects.id, studioProjectId))
      .for("update");
    if (project === undefined) return;
    const primary = (await linkedItemIds(tx, [studioProjectId])).get(studioProjectId)?.[0];
    if (primary !== undefined && (await reportedSteps(tx, [primary])).get(primary) !== undefined) {
      return;
    }
    const now = ctx.clock.now().toISOString();
    const pipeline = project.pipeline.map(
      (stage): StudioStage =>
        stage.key === "script" && stage.status !== "done"
          ? {
              ...stage,
              status: "done",
              statusSource: "manual",
              error: null,
              startedAt: stage.startedAt ?? now,
              finishedAt: now,
            }
          : stage,
    );
    await tx.update(studioProjects).set({ pipeline }).where(eq(studioProjects.id, studioProjectId));
  }

  return {
    async createText(studioProjectId, input, actor, options = {}) {
      if (Buffer.byteLength(input.text, "utf8") > STUDIO_LIMITS.artifactText) {
        throw validationFailed([
          { path: "text", message: `At most ${STUDIO_LIMITS.artifactText} bytes` },
        ]);
      }
      return transaction(db, async (tx) => {
        const chat = (await jobTypeOf(tx, actor)) === "producer.chat";
        if (chat && (options.runId !== undefined || !isChatArtifactRole(input.role))) {
          throw forbidden("A Chat session may add script versions and notes only.");
        }
        // A Chat session writes to the project, not to a run; other job tokens to their own run.
        const { project, run } = chat
          ? { project: await writableProject(tx, studioProjectId), run: null }
          : await artifactTarget(tx, studioProjectId, options.runId, actor);
        if (input.basedOn !== undefined) {
          const based = await findArtifactRow(tx, input.basedOn);
          if (based === null || based.studioProjectId !== project.id) {
            throw validationFailed([
              { path: "basedOn", message: "No artifact with that id in this project" },
            ]);
          }
        }
        const author = actorColumns(actor);
        const position = isVersionedRole(input.role)
          ? await nextProjectPosition(tx, project.id, input.role)
          : 0;
        const [row] = await tx
          .insert(studioArtifacts)
          .values({
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: run?.id ?? null,
            sourceId: run?.sourceId ?? null,
            kind: "document",
            role: input.role,
            stage: input.stage ?? deriveArtifactStage({ role: input.role, runStage: run?.stage }),
            title: input.title,
            text: input.text,
            origin: run !== null ? "run" : actor.kind === "user" ? "user" : "agent",
            position,
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the artifact was not inserted");
        await changes.artifact(tx, project.workspaceId, project.id, row.id);
        return listed(tx, row.id);
      });
    },

    async markFinal(artifactId, actor) {
      return transaction(db, async (tx) => {
        const draft: StudioArtifactRow | null = await findArtifactRow(tx, artifactId);
        if (draft === null) throw artifactNotFound();
        const project = await writableProject(tx, draft.studioProjectId);
        if (draft.role !== STUDIO_SCRIPT_DRAFT_ROLE || draft.text === null) {
          throw validationFailed([
            { path: "id", message: "Only a script version can be marked final" },
          ]);
        }
        await tx
          .update(studioArtifacts)
          .set({ pinned: false })
          .where(
            and(
              eq(studioArtifacts.studioProjectId, project.id),
              eq(studioArtifacts.role, STUDIO_SCRIPT_FINAL_ROLE),
              ne(studioArtifacts.pinned, false),
            ),
          );
        const author = actorColumns(actor);
        const [row] = await tx
          .insert(studioArtifacts)
          .values({
            studioProjectId: project.id,
            workspaceId: project.workspaceId,
            runId: null,
            sourceId: draft.sourceId,
            kind: "document",
            role: STUDIO_SCRIPT_FINAL_ROLE,
            stage: draft.stage ?? "script",
            title: `${draft.title} (final)`.slice(0, STUDIO_LIMITS.artifactTitle),
            text: draft.text,
            origin: actor.kind === "user" ? "user" : "agent",
            pinned: true,
            position: await nextProjectPosition(tx, project.id, STUDIO_SCRIPT_FINAL_ROLE),
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (row === undefined) throw new Error("the final script was not inserted");
        await scriptStageDone(tx, project.id);
        await changes.artifact(tx, project.workspaceId, project.id, row.id);
        return listed(tx, row.id);
      });
    },
  };
}
