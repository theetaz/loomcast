import {
  type CreateStudioProjectRequest,
  DEFAULT_PAGE_SIZE,
  DEFAULT_STUDIO_PROJECT_SORT,
  emptyStudioPipeline,
  IdSchema,
  type OffsetPage,
  type PageStudioProjectsQuery,
  PROGRESS_STEPS,
  SkillMetaSchema,
  type SkillRef,
  STUDIO_LIMITS,
  type StudioCreatedVia,
  type StudioProject,
  type StudioProjectDetail,
  type StudioProjectSort,
  type StudioStage,
  type UpdateStudioProjectRequest,
} from "@loomcast/contracts";
import {
  contentItems,
  escapeLikePattern,
  type StudioProjectRow,
  series,
  skills,
  studioArtifacts,
  studioComments,
  studioNotes,
  studioProjectItems,
  studioProjects,
  studioReviews,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import { and, asc, count, desc, eq, ilike, inArray, ne, or, type SQL, sql } from "drizzle-orm";
import { type Executor, type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { pageCountOf } from "../../lib/pagination";
import { toContentItem } from "../content/mappers";
import { selectItems } from "../content/queries";
import { workspaceExists } from "../content/support";
import { requireActiveWorkspace } from "../kb/service";
import { actorUserId, loadActorNames, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { linkItemTx } from "./items";
import {
  linkedItemIds,
  loadArtifacts,
  toStudioComment,
  toStudioNote,
  toStudioProjects,
  toStudioReviews,
  toStudioRuns,
  toStudioSource,
} from "./mappers";
import { insertSourceTx } from "./sources";

export const projectNotFound = () => notFound("No studio project has that id.");

export const archivedProject = () =>
  conflict("The project is archived. Restore it before changing it.", {
    reason: "archived_project",
  });

/** The project row, or null for an unknown id. */
export async function findProjectRow(
  executor: Executor,
  id: string,
): Promise<StudioProjectRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioProjects).where(eq(studioProjects.id, id));
  return row ?? null;
}

/**
 * The project, locked for a change: 404 for an unknown project, 409 when it or its workspace is
 * archived (an archived project only takes `restore`).
 */
export async function writableProject(tx: Transaction, id: string): Promise<StudioProjectRow> {
  if (!IdSchema.safeParse(id).success) throw projectNotFound();
  const [row] = await tx
    .select()
    .from(studioProjects)
    .where(eq(studioProjects.id, id))
    .for("update");
  if (row === undefined) throw projectNotFound();
  await requireActiveWorkspace(tx, row.workspaceId);
  if (row.status === "archived") throw archivedProject();
  return row;
}

export interface CreateProjectOptions {
  /** Where the project was created; `ui` unless an MCP client or a Chat session says so. */
  via?: StudioCreatedVia;
  /** Makes the call idempotent per workspace: an existing project with it is returned. */
  localPath?: string;
  conversationId?: string;
}

export interface CreateProjectResult {
  project: StudioProject;
  /** The source added with the project, if any. */
  sourceId: string | null;
  /** False when a project with the same `localPath` was returned instead. */
  created: boolean;
}

export interface ProjectsService {
  /** Numbered pages of a workspace's projects. Null for an unknown workspace. */
  page(
    workspaceId: string,
    query: PageStudioProjectsQuery,
  ): Promise<OffsetPage<StudioProject> | null>;
  /**
   * Creates a project with ten pending stages, then adds its first source, links its item and
   * applies its skill. 404 for an unknown workspace, 409 for an archived one.
   */
  create(
    workspaceId: string,
    input: CreateStudioProjectRequest,
    actor: StudioActor,
    options?: CreateProjectOptions,
  ): Promise<CreateProjectResult>;
  /** The project as listed, or null. */
  get(id: string, executor?: Executor): Promise<StudioProject | null>;
  /** Everything on the project page, or null. */
  detail(id: string): Promise<StudioProjectDetail | null>;
  /** Changes the title, brief, status (active or done), series or recipe. */
  update(id: string, input: UpdateStudioProjectRequest, actor: StudioActor): Promise<StudioProject>;
  /** Makes the project read-only. Archiving an archived project returns it as it is. */
  archive(id: string, actor: StudioActor): Promise<StudioProject>;
  /** Makes an archived project active again. */
  restore(id: string, actor: StudioActor): Promise<StudioProject>;
  /**
   * A linked item changed outside the studio (a new progress report): its project is published
   * again, since its stages may follow the report. Nothing happens for an item of no project.
   */
  itemChanged(itemId: string): Promise<void>;
}

const STATUS_FILTERS: Record<string, readonly StudioProjectRow["status"][] | null> = {
  active: ["active"],
  done: ["done"],
  archived: ["archived"],
  all: null,
};

function sortKey(sort: StudioProjectSort): { key: string; descending: boolean } {
  return sort.startsWith("-")
    ? { key: sort.slice(1), descending: true }
    : { key: sort, descending: false };
}

/** Compares listed projects by `sort`; ties keep the most recently updated first. */
function compareProjects(sort: StudioProjectSort) {
  const { key, descending } = sortKey(sort);
  const direction = descending ? -1 : 1;
  return (a: StudioProject, b: StudioProject): number => {
    let order = 0;
    if (key === "title") {
      order = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    } else if (key === "stage") {
      order = PROGRESS_STEPS.indexOf(a.stage) - PROGRESS_STEPS.indexOf(b.stage);
    } else if (key === "created") {
      order = a.createdAt.localeCompare(b.createdAt);
    } else {
      order = a.updatedAt.localeCompare(b.updatedAt);
    }
    return order * direction || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
  };
}

function orderBy(sort: StudioProjectSort): SQL[] {
  const { key, descending } = sortKey(sort);
  const column =
    key === "title"
      ? sql`lower(${studioProjects.title})`
      : key === "created"
        ? studioProjects.createdAt
        : studioProjects.updatedAt;
  return [
    descending ? desc(column) : asc(column),
    desc(studioProjects.updatedAt),
    asc(studioProjects.id),
  ];
}

/** The stages a skill declares, assigned to it; the rest stay as they are. */
export function applySkill(pipeline: StudioStage[], skill: SkillRef, stages: readonly string[]) {
  return pipeline.map((stage) =>
    stages.includes(stage.key) ? { ...stage, skill: { ...skill } } : stage,
  );
}

/** The stages a published skill declares; 400 when no skill has that name. */
export async function skillStages(executor: Executor, skill: SkillRef): Promise<string[]> {
  const [row] = await executor
    .select({ meta: skills.meta })
    .from(skills)
    .where(eq(skills.name, skill.name))
    .limit(1);
  if (row === undefined) {
    throw validationFailed([{ path: "skill.name", message: "No published skill has that name" }]);
  }
  const meta = SkillMetaSchema.safeParse(row.meta);
  return meta.success ? meta.data.stages : [];
}

async function requireSeriesOf(executor: Executor, workspaceId: string, seriesId: string) {
  const [row] = await executor
    .select({ id: series.id })
    .from(series)
    .where(and(eq(series.id, seriesId), eq(series.workspaceId, workspaceId)))
    .limit(1);
  if (row === undefined) {
    throw validationFailed([
      { path: "seriesId", message: "No series with that id in this workspace" },
    ]);
  }
}

export function createProjectsService(ctx: StudioContext): ProjectsService {
  const { db, changes } = ctx;

  async function get(id: string, executor: Executor = db): Promise<StudioProject | null> {
    const row = await findProjectRow(executor, id);
    if (row === null) return null;
    const [project] = await toStudioProjects(executor, [row]);
    return project ?? null;
  }

  async function mustGet(tx: Transaction, id: string): Promise<StudioProject> {
    const project = await get(id, tx);
    if (project === null) throw projectNotFound();
    return project;
  }

  return {
    async page(workspaceId, query) {
      if (!(await workspaceExists(db, workspaceId))) return null;
      const sort = query.sort ?? DEFAULT_STUDIO_PROJECT_SORT;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const statuses = STATUS_FILTERS[query.status ?? "active"] ?? null;
      const conditions: (SQL | undefined)[] = [
        eq(studioProjects.workspaceId, workspaceId),
        statuses === null ? undefined : inArray(studioProjects.status, [...statuses]),
      ];
      if (query.q !== undefined) {
        const pattern = `%${escapeLikePattern(query.q)}%`;
        conditions.push(
          or(ilike(studioProjects.title, pattern), ilike(studioProjects.brief, pattern)),
        );
      }
      const where = and(...conditions);
      // The stage is worked out from the stages and the primary item's report, so a page by stage
      // is cut after mapping. A workspace holds tens of projects, not thousands.
      const byStage = query.stage !== undefined || sortKey(sort).key === "stage";
      return db.transaction(
        async (tx) => {
          if (byStage) {
            const rows = await tx.select().from(studioProjects).where(where);
            const all = (await toStudioProjects(tx, rows))
              .filter((project) => query.stage === undefined || project.stage === query.stage)
              .sort(compareProjects(sort));
            const pageCount = pageCountOf(all.length, pageSize);
            const page = Math.min(query.page ?? 1, pageCount);
            return {
              items: all.slice((page - 1) * pageSize, page * pageSize),
              total: all.length,
              page,
              pageSize,
              pageCount,
            };
          }
          const [counted] = await tx.select({ total: count() }).from(studioProjects).where(where);
          const total = counted?.total ?? 0;
          const pageCount = pageCountOf(total, pageSize);
          const page = Math.min(query.page ?? 1, pageCount);
          const rows =
            total === 0
              ? []
              : await tx
                  .select()
                  .from(studioProjects)
                  .where(where)
                  .orderBy(...orderBy(sort))
                  .limit(pageSize)
                  .offset((page - 1) * pageSize);
          return { items: await toStudioProjects(tx, rows), total, page, pageSize, pageCount };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    async create(workspaceId, input, actor, options = {}) {
      return transaction(db, async (tx) => {
        await requireActiveWorkspace(tx, workspaceId);
        if (options.localPath !== undefined) {
          const [existing] = await tx
            .select({ id: studioProjects.id })
            .from(studioProjects)
            .where(
              and(
                eq(studioProjects.workspaceId, workspaceId),
                eq(studioProjects.localPath, options.localPath),
              ),
            )
            .limit(1);
          if (existing !== undefined) {
            return { project: await mustGet(tx, existing.id), sourceId: null, created: false };
          }
        }
        if (input.seriesId !== undefined) {
          await requireSeriesOf(tx, workspaceId, input.seriesId);
        }
        let pipeline = emptyStudioPipeline();
        if (input.skill !== undefined) {
          pipeline = applySkill(pipeline, input.skill, await skillStages(tx, input.skill));
        }
        const [row] = await tx
          .insert(studioProjects)
          .values({
            workspaceId,
            title: input.title,
            brief: input.brief || null,
            pipeline,
            recipe: input.skill ?? null,
            seriesId: input.seriesId ?? null,
            localPath: options.localPath ?? null,
            conversationId: options.conversationId ?? null,
            createdVia: options.via ?? "ui",
            createdBy: actorUserId(actor),
          })
          .returning();
        if (row === undefined) throw new Error("the project was not inserted");
        let sourceId: string | null = null;
        if (input.source !== undefined) {
          sourceId = (await insertSourceTx(ctx, tx, row, input.source, actor)).row.id;
        }
        if (input.itemId !== undefined) {
          await linkItemTx(tx, row, input.itemId);
        }
        await changes.project(tx, row.id);
        return { project: await mustGet(tx, row.id), sourceId, created: true };
      });
    },

    get,

    async detail(id) {
      return db.transaction(
        async (tx) => {
          const row = await findProjectRow(tx, id);
          if (row === null) return null;
          const [project] = await toStudioProjects(tx, [row]);
          if (project === undefined) return null;
          const [sourceRows, runRows, artifacts, noteRows, commentRows, reviewRows, itemIds] =
            await Promise.all([
              tx
                .select()
                .from(studioSources)
                .where(eq(studioSources.studioProjectId, id))
                .orderBy(asc(studioSources.createdAt), asc(studioSources.id)),
              tx
                .select()
                .from(studioRuns)
                .where(eq(studioRuns.studioProjectId, id))
                .orderBy(desc(studioRuns.createdAt), desc(studioRuns.id))
                .limit(STUDIO_LIMITS.runsPerDetail),
              loadArtifacts(tx, eq(studioArtifacts.studioProjectId, id)),
              tx
                .select()
                .from(studioNotes)
                .where(eq(studioNotes.studioProjectId, id))
                .orderBy(desc(studioNotes.pinned), asc(studioNotes.createdAt), asc(studioNotes.id)),
              tx
                .select()
                .from(studioComments)
                .where(eq(studioComments.studioProjectId, id))
                .orderBy(asc(studioComments.createdAt), asc(studioComments.id)),
              tx
                .select()
                .from(studioReviews)
                .where(eq(studioReviews.studioProjectId, id))
                .orderBy(desc(studioReviews.createdAt), desc(studioReviews.round)),
              linkedItemIds(tx, [id]),
            ]);
          const linked = itemIds.get(id) ?? [];
          const itemRows =
            linked.length === 0
              ? []
              : await selectItems(tx).where(inArray(contentItems.id, linked));
          const itemsBy = new Map(itemRows.map((item) => [item.id, toContentItem(item)]));
          const names = await loadActorNames(tx, [
            ...noteRows.map((note) => ({ userId: note.authorUser, tokenId: note.authorToken })),
            ...commentRows.map((comment) => ({
              userId: comment.authorUser,
              tokenId: comment.authorToken,
            })),
          ]);
          return {
            project,
            sources: sourceRows.map(toStudioSource),
            runs: await toStudioRuns(tx, runRows, ctx.live),
            artifacts,
            notes: noteRows.map((note) => toStudioNote(note, names)),
            comments: commentRows.map((comment) => toStudioComment(comment, names)),
            reviews: await toStudioReviews(tx, reviewRows),
            items: linked.flatMap((itemId) => {
              const item = itemsBy.get(itemId);
              return item === undefined ? [] : [item];
            }),
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    async update(id, input, _actor) {
      return transaction(db, async (tx) => {
        const row = await writableProject(tx, id);
        if (input.seriesId !== undefined && input.seriesId !== null) {
          await requireSeriesOf(tx, row.workspaceId, input.seriesId);
        }
        await tx
          .update(studioProjects)
          .set({
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.brief === undefined ? {} : { brief: input.brief || null }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(input.seriesId === undefined ? {} : { seriesId: input.seriesId }),
            ...(input.recipe === undefined ? {} : { recipe: input.recipe }),
          })
          .where(eq(studioProjects.id, id));
        await changes.project(tx, id);
        return mustGet(tx, id);
      });
    },

    async archive(id, _actor) {
      return transaction(db, async (tx) => {
        const row = await findProjectRow(tx, id);
        if (row === null) throw projectNotFound();
        if (row.status !== "archived") {
          await writableProject(tx, id);
          await tx
            .update(studioProjects)
            .set({ status: "archived", archivedAt: sql`now()` })
            .where(eq(studioProjects.id, id));
          await changes.project(tx, id);
        }
        return mustGet(tx, id);
      });
    },

    async itemChanged(itemId) {
      if (!IdSchema.safeParse(itemId).success) return;
      await transaction(db, async (tx) => {
        const [link] = await tx
          .select({ studioProjectId: studioProjectItems.studioProjectId })
          .from(studioProjectItems)
          .where(eq(studioProjectItems.itemId, itemId))
          .limit(1);
        if (link !== undefined) await changes.project(tx, link.studioProjectId);
      });
    },

    async restore(id, _actor) {
      return transaction(db, async (tx) => {
        const row = await findProjectRow(tx, id);
        if (row === null) throw projectNotFound();
        await requireActiveWorkspace(tx, row.workspaceId);
        if (row.status === "archived") {
          await tx
            .update(studioProjects)
            .set({ status: "active", archivedAt: null })
            .where(and(eq(studioProjects.id, id), ne(studioProjects.status, "active")));
          await changes.project(tx, id);
        }
        return mustGet(tx, id);
      });
    },
  };
}
