import {
  type CreateSkillDraftRequest,
  IdSchema,
  type ListSkillDraftsQuery,
  type PublishSkillDraftResponse,
  type SkillDraft,
  type SkillDraftChecks,
  type SkillDraftMakes,
  type SkillDraftStatus,
  type SkillDraftSummary,
  type SkillFile,
  SkillFilesSchema,
  STUDIO_LIMITS,
  type StudioRequestedVia,
  type StudioRun,
  utf8ByteLength,
} from "@loomcast/contracts";
import {
  type Database,
  type SkillDraftRow,
  type StudioRunRow,
  skillDrafts,
  skills,
  skillVersions,
  studioArtifacts,
  studioProjects,
  studioRuns,
  toolCatalogs,
  workspaces,
} from "@loomcast/db";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, forbidden, HttpError, notFound, validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";
import { requireActiveWorkspace } from "../kb/service";
import type { SkillsService } from "../skills/service";
import {
  type ActorNames,
  actorColumns,
  loadActorNames,
  type StudioActor,
  toActorRef,
} from "../studio/actor";
import type { RunsService } from "../studio/runs";
import { checkDraft, readManifest } from "./checks";

/** The built-in skill that writes drafts (`cm:skills/skill-author`). */
export const SKILL_AUTHOR = "skill-author";

/** Drafts that hold their name and can still change. */
const LIVE: readonly SkillDraftStatus[] = ["drafting", "ready", "failed"];
/** Drafts a person (or the author) may edit. */
const EDITABLE: readonly SkillDraftStatus[] = ["ready", "failed"];

export const draftNotFound = () => notFound("No skill draft has that id.");

export interface SaveDraftInput {
  files: SkillFile[];
  expectedUpdatedAt?: string;
}

export interface UpdateDraftInput {
  expectedUpdatedAt: string;
  name?: string;
  files?: SkillFile[];
}

/**
 * Where an author run was asked for: a Chat conversation hears when it ends (its run is
 * `requestedVia: "chat"` with the conversation), as any run asked for in Chat.
 */
export interface DraftRunOrigin {
  requestedVia?: StudioRequestedVia;
  conversationId?: string | null;
}

export interface CreatedDraft {
  draft: SkillDraft;
  /** The author run that writes the files; null for a fork. */
  run: StudioRun | null;
}

export interface SkillDraftsService {
  /** A workspace's drafts without their files, newest change first; without `status`, all but discarded. */
  list(workspaceId: string, query?: ListSkillDraftsQuery): Promise<SkillDraftSummary[]>;
  get(draftId: string): Promise<SkillDraft | null>;
  /** The workspace a draft belongs to, or null (for MCP `resolveWorkspace`). */
  workspaceIdOf(draftId: string): Promise<string | null>;
  /**
   * From a project (`studioProjectId`, `makes`, `sourceArtifactIds`): a `drafting` draft and the
   * `skill-author` run that writes it. From a published skill (`basedOn`): a `ready` draft with
   * that version's files. The name must be free: not a live draft of the workspace (409) and not
   * a published skill unless its name starts with the workspace's slug (400).
   */
  create(
    workspaceId: string,
    input: CreateSkillDraftRequest,
    actor: StudioActor,
    origin?: DraftRunOrigin,
  ): Promise<CreatedDraft>;
  /**
   * A person's edit of a `ready` or `failed` draft: its files and/or name. A stale
   * `expectedUpdatedAt` is 409 `conflict` (`reason: "stale"`); an invalid `skill.json` 422.
   */
  update(draftId: string, input: UpdateDraftInput, actor: StudioActor): Promise<SkillDraft>;
  /**
   * Replaces a draft's files (MCP `skill.save_draft`). A job token saves only the draft of its own
   * author run, while it drafts; anyone else as `update`.
   */
  save(draftId: string, input: SaveDraftInput, actor: StudioActor): Promise<SkillDraft>;
  /** The server's checks of the draft's current files. */
  checks(draftId: string): Promise<SkillDraftChecks>;
  /** Queues another author run that edits a `ready` or `failed` draft with `instruction`. */
  revise(draftId: string, instruction: string, actor: StudioActor): Promise<CreatedDraft>;
  /** Discards a live draft and cancels its active author run. */
  discard(draftId: string, actor: StudioActor): Promise<void>;
  /**
   * Publishes a `ready` draft to the registry as the person (spec 3g): a new skill, or a new
   * version when the name is already this workspace's skill; identical files answer the existing
   * version. `skills.sync` is queued by the skills service. The draft becomes `published`. A job
   * token is refused (403); a draft that is not ready is 409; one with an error check is 422
   * `checks_failed` with the failing checks.
   */
  publish(
    draftId: string,
    input: { changelog?: string },
    actor: StudioActor,
  ): Promise<PublishSkillDraftResponse>;
  /**
   * After an author run ended, in its job's transaction: `ready` when it succeeded, `failed`
   * when it failed or was cancelled, while the draft still waits for that run.
   */
  runEnded(tx: Transaction, run: StudioRunRow): Promise<void>;
}

export interface SkillDraftsServiceDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  runs: Pick<RunsService, "runSkill" | "cancel">;
  /** Publishes drafts to the registry; without it publishing answers 503. */
  skills?: Pick<SkillsService, "publishFiles">;
}

/** The SkillRef of a published version by its id. */
async function versionRefs(executor: Executor, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, { name: string; version: number }>();
  const rows = await executor
    .select({ id: skillVersions.id, name: skills.name, version: skillVersions.version })
    .from(skillVersions)
    .innerJoin(skills, eq(skills.id, skillVersions.skillId))
    .where(inArray(skillVersions.id, [...ids]));
  return new Map(rows.map((row) => [row.id, { name: row.name, version: row.version }]));
}

/** Skill names by id. */
async function skillNames(executor: Executor, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const rows = await executor
    .select({ id: skills.id, name: skills.name })
    .from(skills)
    .where(inArray(skills.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

function toDraft(
  row: SkillDraftRow,
  names: ActorNames,
  published: Map<string, { name: string; version: number }>,
  bases: Map<string, string>,
): SkillDraft {
  const baseName = row.basedOnSkillId === null ? undefined : bases.get(row.basedOnSkillId);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    studioProjectId: row.studioProjectId,
    name: row.name,
    kind: row.kind,
    files: row.files,
    status: row.status,
    basedOn: baseName === undefined ? null : { name: baseName, version: row.basedOnVersion },
    sourceArtifactIds: row.sourceArtifactIds,
    runId: row.runId,
    publishedSkill:
      row.publishedVersionId === null ? null : (published.get(row.publishedVersionId) ?? null),
    createdBy: toActorRef({ userId: row.createdByUser, tokenId: row.createdByToken }, names),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Drafts as the API answers them, in the order given. */
export async function toSkillDrafts(
  executor: Executor,
  rows: readonly SkillDraftRow[],
): Promise<SkillDraft[]> {
  const [names, published, bases] = await Promise.all([
    loadActorNames(
      executor,
      rows.map((row) => ({ userId: row.createdByUser, tokenId: row.createdByToken })),
    ),
    versionRefs(
      executor,
      rows.flatMap((row) => (row.publishedVersionId === null ? [] : [row.publishedVersionId])),
    ),
    skillNames(
      executor,
      rows.flatMap((row) => (row.basedOnSkillId === null ? [] : [row.basedOnSkillId])),
    ),
  ]);
  return rows.map((row) => toDraft(row, names, published, bases));
}

export function toSkillDraftSummary({ files, ...draft }: SkillDraft): SkillDraftSummary {
  return {
    ...draft,
    fileCount: files.length,
    bytes: files.reduce((total, file) => total + utf8ByteLength(file.content), 0),
  };
}

/** What the author is asked to make, before the person's own notes. */
function authorInstruction(makes: SkillDraftMakes, name: string, notes?: string): string {
  const what = {
    script: "a script skill (skill.json produces.type script, stage script)",
    visuals:
      "a visuals skill: storyboard and shot plan (produces.type reel, stage visuals, templates/shot-plan.md)",
    both: "a script and visuals skill (produces.type reel, stages script and visuals, templates/shot-plan.md)",
  }[makes];
  const head = `Draft ${name}: ${what}.`;
  if (notes === undefined) return head;
  const room = STUDIO_LIMITS.instruction - head.length - "\nNotes from the owner: ".length;
  return `${head}\nNotes from the owner: ${notes.slice(0, Math.max(0, room))}`;
}

const invalidManifest = (message: string) => new HttpError(422, "invalid_manifest", message);

export function createSkillDraftsService(deps: SkillDraftsServiceDeps): SkillDraftsService {
  const { db, bus } = deps;

  /** A new `updated_at`, always after the previous one, so a stale save is always seen. */
  function touched(draft: SkillDraftRow): Date {
    return new Date(Math.max(deps.clock.now().getTime(), draft.updatedAt.getTime() + 1));
  }

  async function row(executor: Executor, draftId: string, lock = false) {
    if (!IdSchema.safeParse(draftId).success) return null;
    const query = executor.select().from(skillDrafts).where(eq(skillDrafts.id, draftId));
    const [found] = lock ? await query.for("update") : await query;
    return found ?? null;
  }

  async function mapped(executor: Executor, draft: SkillDraftRow): Promise<SkillDraft> {
    const [result] = await toSkillDrafts(executor, [draft]);
    if (result === undefined) throw new Error("the draft could not be mapped");
    return result;
  }

  /** Publishes `skill_draft.updated` once `tx` commits. */
  async function changed(tx: Transaction, draft: SkillDraftRow): Promise<SkillDraft> {
    const result = await mapped(tx, draft);
    const summary = toSkillDraftSummary(result);
    afterCommit(tx, () =>
      bus.publish({ type: "skill_draft.updated", payload: { draft: summary } }),
    );
    return result;
  }

  /** 400 when `name` is a published skill another workspace owns. */
  async function nameFree(executor: Executor, workspaceId: string, name: string) {
    const [skill] = await executor
      .select({ id: skills.id })
      .from(skills)
      .where(eq(skills.name, name));
    if (skill === undefined) return true;
    const [workspace] = await executor
      .select({ slug: workspaces.slug })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    return workspace !== undefined && name.startsWith(`${workspace.slug}-`);
  }

  async function requireNameFree(executor: Executor, workspaceId: string, name: string) {
    if (!(await nameFree(executor, workspaceId, name))) {
      throw validationFailed([
        {
          path: "name",
          message: "Another workspace publishes a skill with this name; start it with your slug",
        },
      ]);
    }
  }

  /** 409 when another live draft of the workspace has the name. */
  async function requireNoLiveDraft(
    executor: Executor,
    workspaceId: string,
    name: string,
    except: string | null,
  ) {
    const rows = await executor
      .select({ id: skillDrafts.id, name: skillDrafts.name })
      .from(skillDrafts)
      .where(
        and(
          eq(skillDrafts.workspaceId, workspaceId),
          inArray(skillDrafts.status, [...LIVE]),
          except === null ? undefined : ne(skillDrafts.id, except),
        ),
      );
    if (rows.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
      throw conflict("Another draft of this workspace has that name.", { reason: "name_taken" });
    }
  }

  function requireFiles(files: SkillFile[]): SkillFile[] {
    const parsed = SkillFilesSchema.safeParse(files);
    if (!parsed.success)
      throw validationFailed(issueDetails(parsed.error), "The files are not valid.");
    const manifest = readManifest(parsed.data);
    if ("error" in manifest && parsed.data.some((file) => file.path === "skill.json")) {
      throw invalidManifest(manifest.error);
    }
    return parsed.data;
  }

  function requireFresh(draft: SkillDraftRow, expectedUpdatedAt: string | undefined) {
    if (expectedUpdatedAt === undefined) return;
    if (new Date(expectedUpdatedAt).getTime() !== draft.updatedAt.getTime()) {
      throw conflict("The draft changed since you opened it.", {
        reason: "stale",
        updatedAt: draft.updatedAt.toISOString(),
      });
    }
  }

  /** The artifacts of the project a draft learns from, which must all be the project's. */
  async function requireArtifacts(
    tx: Transaction,
    studioProjectId: string,
    ids: readonly string[],
  ) {
    const rows = await tx
      .select({ id: studioArtifacts.id })
      .from(studioArtifacts)
      .where(
        and(
          eq(studioArtifacts.studioProjectId, studioProjectId),
          inArray(studioArtifacts.id, [...ids]),
        ),
      );
    if (rows.length !== new Set(ids).size) {
      throw validationFailed([
        { path: "sourceArtifactIds", message: "Name artifacts of this project only" },
      ]);
    }
  }

  async function startAuthor(
    tx: Transaction,
    draft: SkillDraftRow,
    instruction: string,
    actor: StudioActor,
    origin: DraftRunOrigin = {},
  ): Promise<{ draft: SkillDraftRow; run: StudioRun }> {
    if (draft.studioProjectId === null) {
      throw conflict("The draft's project was deleted; edit the draft by hand.", {
        reason: "no_project",
      });
    }
    const run = await deps.runs.runSkill(
      {
        studioProjectId: draft.studioProjectId,
        purpose: "skill_draft",
        skill: { name: SKILL_AUTHOR },
        draftId: draft.id,
        instruction,
        contextArtifactIds: draft.sourceArtifactIds,
        ...(origin.requestedVia === undefined ? {} : { requestedVia: origin.requestedVia }),
        ...(origin.conversationId == null ? {} : { conversationId: origin.conversationId }),
      },
      actor,
      tx,
    );
    const [updated] = await tx
      .update(skillDrafts)
      .set({ runId: run.id, status: "drafting" })
      .where(eq(skillDrafts.id, draft.id))
      .returning();
    return { draft: updated ?? draft, run };
  }

  async function sourceTexts(executor: Executor, ids: readonly string[]) {
    if (ids.length === 0) return [];
    const rows = await executor
      .select({ text: studioArtifacts.text })
      .from(studioArtifacts)
      .where(and(inArray(studioArtifacts.id, [...ids]), eq(studioArtifacts.origin, "run")));
    return rows.flatMap((entry) => (entry.text === null ? [] : [entry.text]));
  }

  async function catalogToolIds(executor: Executor): Promise<Set<string> | null> {
    const [catalog] = await executor
      .select({ catalog: toolCatalogs.catalog })
      .from(toolCatalogs)
      .where(eq(toolCatalogs.source, "content-machine"));
    if (catalog === undefined) return null;
    const tools = (catalog.catalog as { tools?: { id?: unknown }[] }).tools ?? [];
    return new Set(tools.flatMap((tool) => (typeof tool.id === "string" ? [tool.id] : [])));
  }

  async function checksOf(executor: Executor, draft: SkillDraftRow): Promise<SkillDraftChecks> {
    const [free, toolIds, texts] = await Promise.all([
      nameFree(executor, draft.workspaceId, draft.name),
      catalogToolIds(executor),
      sourceTexts(executor, draft.sourceArtifactIds),
    ]);
    const checks = checkDraft(draft.files, {
      name: draft.name,
      nameFree: free,
      catalogToolIds: toolIds,
      sourceTexts: texts,
    });
    return { checks, canPublish: checks.every((check) => check.level !== "error") };
  }

  return {
    async list(workspaceId, query = {}) {
      if (!IdSchema.safeParse(workspaceId).success) return [];
      const rows = await db
        .select()
        .from(skillDrafts)
        .where(
          and(
            eq(skillDrafts.workspaceId, workspaceId),
            query.status === undefined
              ? ne(skillDrafts.status, "discarded")
              : eq(skillDrafts.status, query.status),
            query.studioProjectId === undefined
              ? undefined
              : eq(skillDrafts.studioProjectId, query.studioProjectId),
          ),
        )
        .orderBy(desc(skillDrafts.updatedAt), desc(skillDrafts.id));
      return (await toSkillDrafts(db, rows)).map(toSkillDraftSummary);
    },

    async get(draftId) {
      const found = await row(db, draftId);
      return found === null ? null : mapped(db, found);
    },

    async workspaceIdOf(draftId) {
      return (await row(db, draftId))?.workspaceId ?? null;
    },

    async create(workspaceId, input, actor, origin = {}) {
      return transaction(db, async (tx) => {
        await requireActiveWorkspace(tx, workspaceId);
        await requireNameFree(tx, workspaceId, input.name);
        await requireNoLiveDraft(tx, workspaceId, input.name, null);
        const author = actorColumns(actor);
        if (input.basedOn !== undefined) {
          const [base] = await tx
            .select({ id: skills.id, kind: skills.kind, currentVersionId: skills.currentVersionId })
            .from(skills)
            .where(eq(skills.name, input.basedOn.name));
          const [version] =
            base === undefined
              ? []
              : await tx
                  .select()
                  .from(skillVersions)
                  .where(
                    and(
                      eq(skillVersions.skillId, base.id),
                      input.basedOn.version === null
                        ? eq(skillVersions.id, base.currentVersionId)
                        : eq(skillVersions.version, input.basedOn.version),
                    ),
                  );
          if (base === undefined || version === undefined) {
            throw validationFailed([{ path: "basedOn", message: "No published skill version" }]);
          }
          const [inserted] = await tx
            .insert(skillDrafts)
            .values({
              workspaceId,
              name: input.name,
              kind: base.kind,
              files: version.files,
              status: "ready",
              basedOnSkillId: base.id,
              basedOnVersion: version.version,
              createdByUser: author.userId,
              createdByToken: author.tokenId,
            })
            .returning();
          if (inserted === undefined) throw new Error("the draft was not inserted");
          return { draft: await changed(tx, inserted), run: null };
        }
        const studioProjectId = input.studioProjectId ?? "";
        const sourceArtifactIds = input.sourceArtifactIds ?? [];
        const [project] = await tx
          .select({ id: studioProjects.id })
          .from(studioProjects)
          .where(
            and(
              eq(studioProjects.id, studioProjectId),
              eq(studioProjects.workspaceId, workspaceId),
            ),
          );
        if (project === undefined) {
          throw validationFailed([
            { path: "studioProjectId", message: "No project with that id in this workspace" },
          ]);
        }
        await requireArtifacts(tx, studioProjectId, sourceArtifactIds);
        const [inserted] = await tx
          .insert(skillDrafts)
          .values({
            workspaceId,
            studioProjectId,
            name: input.name,
            status: "drafting",
            sourceArtifactIds,
            instruction: input.instruction ?? null,
            createdByUser: author.userId,
            createdByToken: author.tokenId,
          })
          .returning();
        if (inserted === undefined) throw new Error("the draft was not inserted");
        const started = await startAuthor(
          tx,
          inserted,
          authorInstruction(input.makes ?? "script", input.name, input.instruction),
          actor,
          origin,
        );
        return { draft: await changed(tx, started.draft), run: started.run };
      });
    },

    async update(draftId, input, _actor) {
      return transaction(db, async (tx) => {
        const draft = await row(tx, draftId, true);
        if (draft === null) throw draftNotFound();
        if (!EDITABLE.includes(draft.status)) {
          throw conflict("Only a ready or failed draft can be edited.", { reason: draft.status });
        }
        requireFresh(draft, input.expectedUpdatedAt);
        const files = input.files === undefined ? undefined : requireFiles(input.files);
        if (input.name !== undefined && input.name !== draft.name) {
          await requireNameFree(tx, draft.workspaceId, input.name);
          await requireNoLiveDraft(tx, draft.workspaceId, input.name, draft.id);
        }
        const [updated] = await tx
          .update(skillDrafts)
          .set({
            ...(files === undefined ? {} : { files, status: "ready" as const }),
            ...(input.name === undefined ? {} : { name: input.name }),
            updatedAt: touched(draft),
          })
          .where(eq(skillDrafts.id, draft.id))
          .returning();
        return changed(tx, updated ?? draft);
      });
    },

    async save(draftId, input, actor) {
      return transaction(db, async (tx) => {
        const draft = await row(tx, draftId, true);
        if (draft === null) throw draftNotFound();
        const jobId = actor.kind === "token" ? (actor.jobId ?? null) : null;
        if (jobId !== null) {
          const [run] = await tx
            .select({ id: studioRuns.id })
            .from(studioRuns)
            .where(and(eq(studioRuns.jobId, jobId), eq(studioRuns.skillDraftId, draft.id)));
          if (run === undefined || draft.runId !== run.id || draft.status !== "drafting") {
            throw forbidden("A job token may save only the draft its own author run is writing.");
          }
        } else if (!EDITABLE.includes(draft.status)) {
          throw conflict("Only a ready or failed draft can be edited.", { reason: draft.status });
        }
        requireFresh(draft, input.expectedUpdatedAt);
        const files = requireFiles(input.files);
        const [updated] = await tx
          .update(skillDrafts)
          .set({
            files,
            ...(jobId === null ? { status: "ready" as const } : {}),
            updatedAt: touched(draft),
          })
          .where(eq(skillDrafts.id, draft.id))
          .returning();
        return changed(tx, updated ?? draft);
      });
    },

    async checks(draftId) {
      const draft = await row(db, draftId);
      if (draft === null) throw draftNotFound();
      return checksOf(db, draft);
    },

    async revise(draftId, instruction, actor) {
      return transaction(db, async (tx) => {
        const draft = await row(tx, draftId, true);
        if (draft === null) throw draftNotFound();
        if (!EDITABLE.includes(draft.status)) {
          throw conflict("Only a ready or failed draft can be revised.", { reason: draft.status });
        }
        const started = await startAuthor(
          tx,
          draft,
          `Revise ${draft.name}. ${instruction}`.slice(0, STUDIO_LIMITS.instruction),
          actor,
        );
        return { draft: await changed(tx, started.draft), run: started.run };
      });
    },

    async discard(draftId, actor) {
      const runId = await transaction(db, async (tx) => {
        const draft = await row(tx, draftId, true);
        if (draft === null) throw draftNotFound();
        if (!LIVE.includes(draft.status)) {
          throw conflict("The draft is no longer open.", { reason: draft.status });
        }
        const [updated] = await tx
          .update(skillDrafts)
          .set({ status: "discarded", updatedAt: touched(draft) })
          .where(eq(skillDrafts.id, draft.id))
          .returning();
        await changed(tx, updated ?? draft);
        return draft.status === "drafting" ? draft.runId : null;
      });
      if (runId !== null) await deps.runs.cancel(runId, actor);
    },

    async publish(draftId, input, actor) {
      if (actor.kind === "system" || (actor.kind === "token" && (actor.jobId ?? null) !== null)) {
        throw forbidden("Only a person publishes a skill.");
      }
      const skillsService = deps.skills;
      if (skillsService === undefined) {
        throw new HttpError(503, "unavailable", "Publishing is not available here.");
      }
      const draft = await row(db, draftId);
      if (draft === null) throw draftNotFound();
      if (draft.status !== "ready") {
        throw conflict("Only a ready draft can be published.", { reason: draft.status });
      }
      const { checks } = await checksOf(db, draft);
      const failing = checks.filter((check) => check.level === "error");
      if (failing.length > 0) {
        throw new HttpError(422, "checks_failed", "Fix the draft's errors before publishing.", {
          checks: failing,
        });
      }
      const result = await skillsService.publishFiles(
        {
          files: draft.files,
          ...(input.changelog === undefined ? {} : { changelog: input.changelog }),
        },
        { userId: actor.userId, tokenId: actor.kind === "token" ? actor.tokenId : null },
      );
      return transaction(db, async (tx) => {
        const [version] = await tx
          .select({ id: skillVersions.id })
          .from(skillVersions)
          .where(
            and(
              eq(skillVersions.skillId, result.version.skillId),
              eq(skillVersions.version, result.version.version),
            ),
          );
        const current = await row(tx, draft.id, true);
        if (current === null) throw draftNotFound();
        const [updated] = await tx
          .update(skillDrafts)
          .set({
            status: "published",
            publishedVersionId: version?.id ?? null,
            updatedAt: touched(current),
          })
          .where(eq(skillDrafts.id, current.id))
          .returning();
        return { draft: await changed(tx, updated ?? current), version: result.version };
      });
    },

    async runEnded(tx, run) {
      if (run.skillDraftId === null) return;
      const draft = await row(tx, run.skillDraftId, true);
      if (draft === null || draft.status !== "drafting" || draft.runId !== run.id) return;
      const status: SkillDraftStatus = run.status === "succeeded" ? "ready" : "failed";
      if (run.status !== "succeeded" && run.status !== "failed" && run.status !== "cancelled") {
        return;
      }
      const [updated] = await tx
        .update(skillDrafts)
        .set({ status, updatedAt: touched(draft) })
        .where(eq(skillDrafts.id, draft.id))
        .returning();
      await changed(tx, updated ?? draft);
    },
  };
}
