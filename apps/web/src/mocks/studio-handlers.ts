import {
  type ApiError,
  ApproveStudioReviewRequestSchema,
  type AssetDetail,
  CreateStudioArtifactUploadRequestSchema,
  CreateStudioCommentRequestSchema,
  CreateStudioNoteRequestSchema,
  CreateStudioProjectRequestSchema,
  CreateStudioRunRequestSchema,
  CreateStudioSourceRequestSchema,
  DEFAULT_STUDIO_PROJECT_SORT,
  detectReferencePlatform,
  emptyStudioPipeline,
  isActiveStudioRunStatus,
  PageStudioProjectsQuerySchema,
  PROGRESS_STEPS,
  type ProgressStepKey,
  type ProgressStepStatus,
  RequestStudioChangesRequestSchema,
  RequestStudioReviewRequestSchema,
  routes,
  SetStudioPipelineRequestSchema,
  type StudioArtifactDetail,
  type StudioArtifactKind,
  type StudioComment,
  type StudioNote,
  type StudioProject,
  type StudioProjectSort,
  type StudioRun,
  type StudioSource,
  type StudioStageReview,
  studioPipelineStage,
  toolRegistry,
  UpdateStudioArtifactRequestSchema,
  UpdateStudioNoteRequestSchema,
  UpdateStudioProjectRequestSchema,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { z } from "zod";
import { type MockDb, mockId, publish } from "./db";
import {
  type MockStudio,
  mockStudioRun,
  studioProjectDetail,
  studioReviewDemo,
  studioSeed,
  toStudioRunSummary,
  withoutText,
} from "./studio";
import { checksumHeader, MOCK_STORAGE_PATH, mockUploads } from "./uploads";

// The mock API of Studio > Projects, over the fixtures in `studio.ts`. It answers like the API
// in section 7 of the studio spec: the same statuses, the same 404 and 409 rules, and the live
// events the server publishes after each write.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json<ApiError>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");

function invalid(error: z.ZodError, status = 400) {
  return apiError(
    status,
    "validation_failed",
    error.issues[0]?.message ?? "The request is not valid.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

const studioByDb = new WeakMap<MockDb, MockStudio>();

function emptyStudio(): MockStudio {
  return {
    projects: [],
    sources: [],
    runs: [],
    artifacts: [],
    notes: [],
    comments: [],
    runLogs: {},
  };
}

/** The studio rows the mock API keeps for `db`; empty until a test or the demo seeds them. */
export function mockStudioOf(db: MockDb): MockStudio {
  let studio = studioByDb.get(db);
  if (!studio) {
    studio = emptyStudio();
    studioByDb.set(db, studio);
  }
  return studio;
}

/**
 * Puts `studio` behind the mock API of `db`. The files of its artifacts join `db.assets`, so
 * `assets.url` serves them like any other stored file.
 */
export function seedStudio(db: MockDb, studio: MockStudio): MockStudio {
  studioByDb.set(db, studio);
  for (const artifact of studio.artifacts) {
    const asset = artifact.asset;
    if (asset && !db.assets.some((entry) => entry.id === asset.id)) {
      db.assets.push({ ...asset, alignment: null, archive: null } satisfies AssetDetail);
    }
  }
  return studio;
}

/** Mock mode: the fixture projects in the first workspace. */
export function seedStudioDemo(db: MockDb, now = Date.now()) {
  const workspace = db.workspaces[0];
  if (!workspace) return;
  const studio = studioSeed(workspace.id, now);
  // The tunnel project waits for the owner's review of its script and storyboard.
  const demo = studioReviewDemo(now);
  studio.artifacts.push(demo.storyboard);
  studio.reviews = demo.reviews;
  seedStudio(db, studio);
}

/** A project's counts and newest active run, from the rows as they are now. */
export function recountStudioProject(studio: MockStudio, project: StudioProject): StudioProject {
  const runs = studio.runs.filter((run) => run.studioProjectId === project.id);
  const active = runs
    .filter((run) => isActiveStudioRunStatus(run.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return {
    ...project,
    counts: {
      sources: studio.sources.filter((source) => source.studioProjectId === project.id).length,
      runs: runs.length,
      activeRuns: runs.filter((run) => isActiveStudioRunStatus(run.status)).length,
      artifacts: studio.artifacts.filter((artifact) => artifact.studioProjectId === project.id)
        .length,
      notes: studio.notes.filter((note) => note.studioProjectId === project.id).length,
      openComments: studio.comments.filter(
        (comment) => comment.studioProjectId === project.id && comment.resolvedAt === null,
      ).length,
    },
    activeRun: active ? toStudioRunSummary(active) : null,
  };
}

/**
 * Stores a project's new state with fresh counts and a new `updatedAt`, and publishes
 * `studio.project.updated` like the API after every write.
 */
export function touchStudioProject(
  db: MockDb,
  projectId: string,
  change: (project: StudioProject) => StudioProject = (project) => project,
): StudioProject | undefined {
  const studio = mockStudioOf(db);
  const index = studio.projects.findIndex((project) => project.id === projectId);
  const current = studio.projects[index];
  if (current === undefined) return undefined;
  const next = recountStudioProject(studio, {
    ...change(current),
    updatedAt: new Date().toISOString(),
  });
  studio.projects[index] = next;
  publish(db, { type: "studio.project.updated", payload: { project: next } });
  return next;
}

function compareProjects(sort: StudioProjectSort) {
  const descending = sort.startsWith("-");
  const key = descending ? sort.slice(1) : sort;
  const value = (project: StudioProject): string | number =>
    key === "title"
      ? project.title.toLowerCase()
      : key === "stage"
        ? PROGRESS_STEPS.indexOf(project.stage)
        : key === "created"
          ? project.createdAt
          : project.updatedAt;
  return (a: StudioProject, b: StudioProject) => {
    const left = value(a);
    const right = value(b);
    const order = left < right ? -1 : left > right ? 1 : 0;
    return descending ? -order : order;
  };
}

const projectNotFound = () => apiError(404, "not_found", "No project has that id.");

/** A source of `projectId` from a link or a ready `reference_media` asset of the workspace. */
function newSource(
  db: MockDb,
  project: StudioProject,
  input:
    | { url: string }
    | { assetId: string; title: string }
    | { itemId: string }
    | { kbEntryId: string },
): StudioSource | { error: Response } {
  const base = {
    id: mockId(),
    studioProjectId: project.id,
    assetId: null,
    itemId: null,
    kbEntryId: null,
    note: null,
    facts: {},
    createdAt: new Date().toISOString(),
  };
  if ("url" in input) {
    const url = input.url.trim();
    return {
      ...base,
      kind: "link",
      url,
      platform: detectReferencePlatform(new URL(url).hostname),
      title: url.replace(/^https:\/\/(www\.|m\.)?/, ""),
    };
  }
  if ("itemId" in input) {
    const item = db.contentItems.find((entry) => entry.id === input.itemId);
    if (!item || item.workspaceId !== project.workspaceId) {
      return { error: apiError(422, "validation_failed", "No Library item has that id.") };
    }
    return {
      ...base,
      kind: "library_item",
      url: null,
      platform: null,
      itemId: item.id,
      title: item.title,
    };
  }
  if ("kbEntryId" in input) {
    const entry = db.kbEntries.find((candidate) => candidate.id === input.kbEntryId);
    if (!entry || entry.workspaceId !== project.workspaceId) {
      return { error: apiError(422, "validation_failed", "No reference has that id.") };
    }
    return {
      ...base,
      kind: "reference",
      url: null,
      platform: null,
      kbEntryId: entry.id,
      title: entry.title,
    };
  }
  const asset = db.assets.find((entry) => entry.id === input.assetId);
  if (
    !asset ||
    asset.workspaceId !== project.workspaceId ||
    asset.kind !== "reference_media" ||
    asset.status !== "ready"
  ) {
    return {
      error: apiError(422, "unsupported_source", "Upload the file before adding it as a source."),
    };
  }
  return {
    ...base,
    kind: "upload",
    url: null,
    platform: null,
    assetId: asset.id,
    title: input.title,
  };
}

const archivedProject = () =>
  apiError(409, "conflict", "This project is archived. Restore it to change it.");

function artifactKindOf(mime: string): StudioArtifactKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

export function createStudioHandlers(db: MockDb) {
  const studio = () => mockStudioOf(db);
  const uploads = mockUploads(db);
  const me = () => ({ kind: "user" as const, userId: db.user.id, label: db.user.name });
  const changed = (
    type: "studio.note.changed" | "studio.comment.changed",
    project: StudioProject,
  ) =>
    publish(db, {
      type,
      payload: { workspaceId: project.workspaceId, studioProjectId: project.id },
    });
  const findProject = (id: unknown) => studio().projects.find((project) => project.id === id);
  /** The run each `clientRequestId` made. */
  const clientRequests = new Map<string, string>();
  /** A review moves its stage, as the API does, unless a progress report sets the stage. */
  const moveStage = (
    projectId: string,
    key: ProgressStepKey,
    status: ProgressStepStatus,
    note?: string,
  ) =>
    touchStudioProject(db, projectId, (current) => {
      const now = new Date().toISOString();
      const pipeline = current.pipeline.map((stage) => {
        if (stage.key !== key) return stage;
        const next = { ...stage, ...(note === undefined ? {} : { note }) };
        if (stage.statusSource === "reported" || stage.status === status) return next;
        return {
          ...next,
          status,
          startedAt: stage.startedAt ?? now,
          finishedAt: status === "done" ? now : null,
        };
      });
      return { ...current, pipeline, ...studioPipelineStage(pipeline) };
    });

  return [
    http.get(path("studio.projects.page"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = db.workspaces.find(
        (entry) => entry.id === params.workspaceId || entry.slug === params.workspaceId,
      );
      if (!workspace) return apiError(404, "not_found", "No workspace has that id.");
      const parsed = PageStudioProjectsQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
      );
      if (!parsed.success) return invalid(parsed.error);
      const { q, status = "active", stage, sort = DEFAULT_STUDIO_PROJECT_SORT } = parsed.data;
      const words = q?.toLowerCase();
      const matching = studio()
        .projects.filter((project) => project.workspaceId === workspace.id)
        .filter((project) => status === "all" || project.status === status)
        .filter((project) => stage === undefined || project.stage === stage)
        .filter(
          (project) =>
            words === undefined ||
            project.title.toLowerCase().includes(words) ||
            (project.brief ?? "").toLowerCase().includes(words),
        )
        .sort(compareProjects(sort));
      const pageSize = parsed.data.pageSize ?? 50;
      const pageCount = Math.max(1, Math.ceil(matching.length / pageSize));
      const page = Math.min(parsed.data.page ?? 1, pageCount);
      return HttpResponse.json({
        items: matching.slice((page - 1) * pageSize, page * pageSize),
        total: matching.length,
        page,
        pageSize,
        pageCount,
      });
    }),

    http.post(path("studio.projects.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = db.workspaces.find(
        (entry) => entry.id === params.workspaceId || entry.slug === params.workspaceId,
      );
      if (!workspace) return apiError(404, "not_found", "No workspace has that id.");
      if (workspace.status !== "active") {
        return apiError(409, "conflict", "This workspace is archived.");
      }
      const parsed = CreateStudioProjectRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const input = parsed.data;
      const now = new Date().toISOString();
      const pipeline = emptyStudioPipeline();
      const project: StudioProject = {
        id: mockId(),
        workspaceId: workspace.id,
        title: input.title,
        brief: input.brief || null,
        status: "active",
        pipeline,
        ...studioPipelineStage(pipeline),
        recipe: input.skill ?? null,
        seriesId: input.seriesId ?? null,
        itemIds: input.itemId ? [input.itemId] : [],
        format: null,
        cover: null,
        localPath: null,
        conversationId: null,
        counts: { sources: 0, runs: 0, activeRuns: 0, artifacts: 0, notes: 0, openComments: 0 },
        activeRun: null,
        createdVia: "ui",
        createdBy: db.user.id,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      if (input.source) {
        const source = newSource(db, project, input.source);
        if ("error" in source) return source.error;
        studio().sources.push(source);
      }
      studio().projects.unshift(project);
      const created = touchStudioProject(db, project.id);
      return HttpResponse.json(created, { status: 201 });
    }),

    http.get(path("studio.projects.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const detail = studioProjectDetail(studio(), String(params.id));
      if (!detail) return projectNotFound();
      const items = detail.project.itemIds.flatMap((id) => {
        const item = db.contentItems.find((entry) => entry.id === id);
        return item ? [item] : [];
      });
      return HttpResponse.json({ ...detail, items });
    }),

    http.patch(path("studio.projects.update"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = UpdateStudioProjectRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const { title, brief, status, seriesId, recipe } = parsed.data;
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => ({
          ...current,
          ...(title !== undefined ? { title } : {}),
          ...(brief !== undefined ? { brief: brief || null } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(seriesId !== undefined ? { seriesId } : {}),
          ...(recipe !== undefined ? { recipe } : {}),
        })),
      );
    }),

    http.put(path("studio.projects.setPipeline"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = SetStudioPipelineRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const changes = new Map(parsed.data.stages.map((stage) => [stage.key, stage]));
      const locked = project.pipeline.find(
        (stage) =>
          stage.statusSource === "reported" && changes.get(stage.key)?.status !== undefined,
      );
      if (locked) {
        return apiError(409, "conflict", "This stage's status comes from a progress report.");
      }
      const now = new Date().toISOString();
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => {
          const pipeline = current.pipeline.map((stage) => {
            const change = changes.get(stage.key);
            if (!change) return stage;
            const status = change.status ?? stage.status;
            return {
              ...stage,
              status,
              ...(change.skill !== undefined ? { skill: change.skill } : {}),
              ...(change.note !== undefined ? { note: change.note || null } : {}),
              startedAt: status === "active" && stage.status !== "active" ? now : stage.startedAt,
              finishedAt: status === "done" && stage.status !== "done" ? now : stage.finishedAt,
            };
          });
          return { ...current, pipeline, ...studioPipelineStage(pipeline) };
        }),
      );
    }),

    http.post(path("studio.sources.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = CreateStudioSourceRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const input = parsed.data;
      if ("url" in input) {
        const existing = studio().sources.find(
          (source) => source.studioProjectId === project.id && source.url === input.url.trim(),
        );
        if (existing) return HttpResponse.json(existing, { status: 201 });
      }
      const source = newSource(db, project, input);
      if ("error" in source) return source.error;
      studio().sources.push(source);
      touchStudioProject(db, project.id);
      publish(db, {
        type: "studio.source.changed",
        payload: { workspaceId: project.workspaceId, studioProjectId: project.id },
      });
      return HttpResponse.json(source, { status: 201 });
    }),

    http.delete(path("studio.sources.delete"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const source = rows.sources.find((entry) => entry.id === params.id);
      const project = source && findProject(source.studioProjectId);
      if (!source || !project) return apiError(404, "not_found", "No source has that id.");
      if (project.status === "archived") return archivedProject();
      rows.sources = rows.sources.filter((entry) => entry.id !== source.id);
      rows.runs = rows.runs.map((run) =>
        run.sourceId === source.id ? { ...run, sourceId: null } : run,
      );
      touchStudioProject(db, project.id);
      publish(db, {
        type: "studio.source.changed",
        payload: { workspaceId: project.workspaceId, studioProjectId: project.id },
      });
      return new HttpResponse(null, { status: 204 });
    }),

    http.post(path("studio.runs.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = CreateStudioRunRequestSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return invalid(parsed.error, 422);
      const input = parsed.data;
      const definition = toolRegistry[input.tool];
      const source = input.sourceId
        ? studio().sources.find(
            (entry) => entry.id === input.sourceId && entry.studioProjectId === project.id,
          )
        : undefined;
      if (definition.target === "source" && !source) {
        return apiError(422, "validation_failed", "Choose a source of this project.");
      }
      if (
        source &&
        (source.kind === "library_item" ||
          source.kind === "reference" ||
          (input.tool === "cm.download" && source.kind !== "link"))
      ) {
        return apiError(
          422,
          "unsupported_source",
          `${definition.label} can't run on this source yet.`,
        );
      }
      // The same request again, or the same tool and args on a source while one is active, is
      // answered with that run (spec 4b).
      const args = input.args ?? {};
      const requested = input.clientRequestId && clientRequests.get(input.clientRequestId);
      const existing =
        (requested ? studio().runs.find((entry) => entry.id === requested) : undefined) ??
        studio().runs.find(
          (entry) =>
            entry.studioProjectId === project.id &&
            entry.kind === "tool" &&
            isActiveStudioRunStatus(entry.status) &&
            entry.tool === input.tool &&
            entry.sourceId === (source?.id ?? null) &&
            JSON.stringify(entry.args) === JSON.stringify(args),
        );
      if (existing) return HttpResponse.json({ run: existing, reused: true }, { status: 200 });
      const run: StudioRun = mockStudioRun({
        id: mockId(),
        studioProjectId: project.id,
        workspaceId: project.workspaceId,
        sourceId: source?.id ?? null,
        stage: input.stage ?? definition.stage,
        tool: input.tool,
        args,
        status: "queued",
        requestedBy: { kind: "user", userId: db.user.id, label: db.user.name },
        createdAt: new Date().toISOString(),
      });
      if (input.clientRequestId) clientRequests.set(input.clientRequestId, run.id);
      studio().runs.unshift(run);
      publish(db, { type: "studio.run.updated", payload: { run } });
      touchStudioProject(db, project.id);
      return HttpResponse.json({ run, reused: false }, { status: 201 });
    }),

    http.get(path("studio.runs.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const run = rows.runs.find((entry) => entry.id === params.id);
      if (!run) return apiError(404, "not_found", "No run has that id.");
      return HttpResponse.json({
        run,
        artifacts: rows.artifacts
          .filter((artifact) => artifact.runId === run.id)
          .map(withoutText)
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position - b.position),
        log: rows.runLogs[run.id] ?? [],
      });
    }),

    http.post(path("studio.runs.cancel"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const index = rows.runs.findIndex((entry) => entry.id === params.id);
      const current = rows.runs[index];
      if (!current) return apiError(404, "not_found", "No run has that id.");
      if (!isActiveStudioRunStatus(current.status)) {
        return apiError(409, "conflict", "The run has already ended.");
      }
      const run: StudioRun = {
        ...current,
        status: "cancelled",
        finishedAt: new Date().toISOString(),
        error: { code: "cancelled", message: `Cancelled by ${db.user.name}.`, retryable: true },
      };
      rows.runs[index] = run;
      publish(db, { type: "studio.run.updated", payload: { run } });
      touchStudioProject(db, run.studioProjectId);
      return HttpResponse.json(run);
    }),

    http.get(path("studio.artifacts.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const artifact = studio().artifacts.find((entry) => entry.id === params.id);
      if (!artifact) return apiError(404, "not_found", "No output has that id.");
      return HttpResponse.json(artifact);
    }),

    http.patch(path("studio.artifacts.update"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const index = rows.artifacts.findIndex((entry) => entry.id === params.id);
      const current = rows.artifacts[index];
      const project = current && findProject(current.studioProjectId);
      if (!current || !project) return apiError(404, "not_found", "No output has that id.");
      if (project.status === "archived") return archivedProject();
      const parsed = UpdateStudioArtifactRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const artifact = { ...current, ...parsed.data };
      rows.artifacts[index] = artifact;
      publish(db, {
        type: "studio.artifact.changed",
        payload: {
          workspaceId: project.workspaceId,
          studioProjectId: project.id,
          artifactId: artifact.id,
        },
      });
      return HttpResponse.json(withoutText(artifact));
    }),

    http.post(path("studio.artifacts.createUpload"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = CreateStudioArtifactUploadRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const input = parsed.data;
      const now = new Date().toISOString();
      const asset: AssetDetail = {
        id: mockId(),
        workspaceId: project.workspaceId,
        itemId: null,
        kind: "studio",
        status: "pending",
        filename: input.filename,
        mime: input.mime,
        bytes: input.bytes,
        sha256: input.sha256,
        width: null,
        height: null,
        durationMs: null,
        probe: null,
        createdAt: now,
        finalizedAt: null,
        alignment: null,
        archive: null,
      };
      db.assets.push(asset);
      const artifact: StudioArtifactDetail = {
        id: mockId(),
        studioProjectId: project.id,
        runId: null,
        sourceId: null,
        kind: artifactKindOf(input.mime),
        role: "upload",
        title: input.title ?? input.filename,
        hasText: false,
        textBytes: null,
        asset: null,
        origin: "upload",
        pinned: false,
        position: 0,
        createdBy: me(),
        createdAt: now,
        text: null,
      };
      const { alignment: _alignment, ...listed } = asset;
      artifact.asset = listed;
      studio().artifacts.push(artifact);
      const origin = new URL(request.url).origin;
      return HttpResponse.json(
        {
          artifact: withoutText(artifact),
          upload: {
            url: `${origin}${MOCK_STORAGE_PATH}/${asset.id}`,
            method: "PUT",
            headers: {
              "Content-Type": input.mime,
              "Content-Length": String(input.bytes),
              "x-amz-checksum-sha256": checksumHeader(input.sha256),
            },
            expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          },
        },
        { status: 201 },
      );
    }),

    http.post(path("studio.artifacts.finalize"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const index = rows.artifacts.findIndex((entry) => entry.id === params.id);
      const current = rows.artifacts[index];
      const project = current && findProject(current.studioProjectId);
      if (!current || !project || !current.asset) {
        return apiError(404, "not_found", "No output has that id.");
      }
      const asset = db.assets.find((entry) => entry.id === current.asset?.id);
      if (!asset) return apiError(404, "not_found", "No output has that id.");
      if (asset.status !== "ready") {
        if (!uploads.has(asset.id)) {
          return apiError(409, "upload_missing", "Nothing was uploaded for this file yet.");
        }
        asset.status = "ready";
        asset.finalizedAt = new Date().toISOString();
      }
      const { alignment: _alignment, ...listed } = asset;
      const artifact = { ...current, asset: listed };
      rows.artifacts[index] = artifact;
      touchStudioProject(db, project.id);
      publish(db, {
        type: "studio.artifact.changed",
        payload: {
          workspaceId: project.workspaceId,
          studioProjectId: project.id,
          artifactId: artifact.id,
        },
      });
      return HttpResponse.json(withoutText(artifact));
    }),

    http.delete(path("studio.artifacts.delete"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const artifact = rows.artifacts.find((entry) => entry.id === params.id);
      const project = artifact && findProject(artifact.studioProjectId);
      if (!artifact || !project) return apiError(404, "not_found", "No output has that id.");
      if (project.status === "archived") return archivedProject();
      rows.artifacts = rows.artifacts.filter((entry) => entry.id !== artifact.id);
      touchStudioProject(db, project.id);
      return new HttpResponse(null, { status: 204 });
    }),

    http.post(path("studio.notes.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = CreateStudioNoteRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const now = new Date().toISOString();
      const note: StudioNote = {
        id: mockId(),
        studioProjectId: project.id,
        title: parsed.data.title ?? null,
        bodyMd: parsed.data.bodyMd,
        pinned: parsed.data.pinned ?? false,
        author: me(),
        createdAt: now,
        updatedAt: now,
      };
      studio().notes.push(note);
      touchStudioProject(db, project.id);
      changed("studio.note.changed", project);
      return HttpResponse.json(note, { status: 201 });
    }),

    http.patch(path("studio.notes.update"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const index = rows.notes.findIndex((entry) => entry.id === params.id);
      const current = rows.notes[index];
      const project = current && findProject(current.studioProjectId);
      if (!current || !project) return apiError(404, "not_found", "No note has that id.");
      if (project.status === "archived") return archivedProject();
      const parsed = UpdateStudioNoteRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const { title, bodyMd, pinned } = parsed.data;
      const note: StudioNote = {
        ...current,
        ...(title !== undefined ? { title } : {}),
        ...(bodyMd !== undefined ? { bodyMd } : {}),
        ...(pinned !== undefined ? { pinned } : {}),
        updatedAt: new Date().toISOString(),
      };
      rows.notes[index] = note;
      touchStudioProject(db, project.id);
      changed("studio.note.changed", project);
      return HttpResponse.json(note);
    }),

    http.delete(path("studio.notes.delete"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = studio();
      const note = rows.notes.find((entry) => entry.id === params.id);
      const project = note && findProject(note.studioProjectId);
      if (!note || !project) return apiError(404, "not_found", "No note has that id.");
      if (project.status === "archived") return archivedProject();
      rows.notes = rows.notes.filter((entry) => entry.id !== note.id);
      touchStudioProject(db, project.id);
      changed("studio.note.changed", project);
      return new HttpResponse(null, { status: 204 });
    }),

    http.post(path("studio.comments.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = CreateStudioCommentRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error, 422);
      const { target, body } = parsed.data;
      const id = target.id ?? null;
      const rows = studio();
      const mine = <T extends { id: string; studioProjectId: string }>(list: T[]) =>
        list.some((entry) => entry.id === id && entry.studioProjectId === project.id);
      const belongs =
        target.type === "project" ||
        target.type === "stage" ||
        (target.type === "source" && mine(rows.sources)) ||
        (target.type === "run" && mine(rows.runs)) ||
        (target.type === "artifact" && mine(rows.artifacts)) ||
        (target.type === "note" && mine(rows.notes));
      if (!belongs) {
        return apiError(422, "validation_failed", "That is not part of this project.");
      }
      const comment: StudioComment = {
        id: mockId(),
        studioProjectId: project.id,
        target: { type: target.type, id },
        body,
        author: me(),
        resolvedAt: null,
        createdAt: new Date().toISOString(),
      };
      rows.comments.push(comment);
      touchStudioProject(db, project.id);
      changed("studio.comment.changed", project);
      return HttpResponse.json(comment, { status: 201 });
    }),

    ...(["resolve", "reopen"] as const).map((action) =>
      http.post(
        path(action === "resolve" ? "studio.comments.resolve" : "studio.comments.reopen"),
        ({ params }) => {
          if (!db.signedIn) return unauthorized();
          const rows = studio();
          const index = rows.comments.findIndex((entry) => entry.id === params.id);
          const current = rows.comments[index];
          const project = current && findProject(current.studioProjectId);
          if (!current || !project) return apiError(404, "not_found", "No comment has that id.");
          if (project.status === "archived") return archivedProject();
          const comment: StudioComment = {
            ...current,
            resolvedAt: action === "resolve" ? new Date().toISOString() : null,
          };
          rows.comments[index] = comment;
          touchStudioProject(db, project.id);
          changed("studio.comment.changed", project);
          return HttpResponse.json(comment);
        },
      ),
    ),

    http.get(path("studio.reviews.list"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const detail = studioProjectDetail(studio(), String(params.id));
      if (!detail) return projectNotFound();
      return HttpResponse.json({ items: detail.reviews });
    }),

    http.post(path("studio.reviews.request"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const parsed = RequestStudioReviewRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const { stage, summary, artifactIds } = parsed.data;
      const rows = studio();
      const known = new Set(
        rows.artifacts
          .filter((artifact) => artifact.studioProjectId === project.id)
          .map((artifact) => artifact.id),
      );
      if (artifactIds.some((artifactId) => !known.has(artifactId))) {
        return apiError(400, "validation_failed", "No artifact with that id in this project");
      }
      rows.reviews ??= [];
      const mine = rows.reviews.filter(
        (review) => review.studioProjectId === project.id && review.stage === stage,
      );
      const open = mine.find((review) => review.state === "requested");
      const review: StudioStageReview = {
        ...(open ?? {
          id: mockId(),
          studioProjectId: project.id,
          stage,
          round: Math.max(0, ...mine.map((entry) => entry.round)) + 1,
          state: "requested",
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
        }),
        summary,
        artifactIds,
        requestedBy: me(),
        requestedAt: new Date().toISOString(),
      };
      rows.reviews = [review, ...rows.reviews.filter((entry) => entry.id !== review.id)];
      moveStage(project.id, stage, "active");
      publish(db, {
        type: "studio.review.updated",
        payload: { workspaceId: project.workspaceId, review },
      });
      return HttpResponse.json(review, { status: open ? 200 : 201 });
    }),

    ...(["approve", "changes"] as const).map((decision) =>
      http.post(
        path(decision === "approve" ? "studio.reviews.approve" : "studio.reviews.requestChanges"),
        async ({ params, request }) => {
          if (!db.signedIn) return unauthorized();
          const rows = studio();
          const current = rows.reviews?.find((entry) => entry.id === params.id);
          const project = current && findProject(current.studioProjectId);
          if (!current || !project) return apiError(404, "not_found", "No review has that id.");
          if (project.status === "archived") return archivedProject();
          const body = await request.json().catch(() => null);
          const parsed =
            decision === "approve"
              ? ApproveStudioReviewRequestSchema.safeParse(body)
              : RequestStudioChangesRequestSchema.safeParse(body);
          if (!parsed.success) return invalid(parsed.error);
          if (current.state !== "requested") {
            return apiError(409, "conflict", "This review was already decided.", {
              reason: "review_decided",
            });
          }
          const note = parsed.data.note || null;
          const review: StudioStageReview = {
            ...current,
            state: decision === "approve" ? "approved" : "changes_requested",
            decidedBy: me(),
            decidedAt: new Date().toISOString(),
            decisionNote: note,
          };
          rows.reviews = (rows.reviews ?? []).map((entry) =>
            entry.id === review.id ? review : entry,
          );
          moveStage(
            project.id,
            review.stage,
            decision === "approve" ? "done" : "active",
            decision === "approve" ? undefined : (note ?? undefined),
          );
          publish(db, {
            type: "studio.review.updated",
            payload: { workspaceId: project.workspaceId, review },
          });
          return HttpResponse.json(review);
        },
      ),
    ),

    http.put(path("studio.projects.linkItem"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      const item = db.contentItems.find((entry) => entry.id === params.itemId);
      if (!item || item.workspaceId !== project.workspaceId) {
        return apiError(404, "not_found", "No Library item has that id.");
      }
      const owner = studio().projects.find(
        (entry) => entry.id !== project.id && entry.itemIds.includes(item.id),
      );
      if (owner) {
        return apiError(409, "conflict", `That item is an output of "${owner.title}".`);
      }
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => {
          const itemIds = current.itemIds.includes(item.id)
            ? current.itemIds
            : [...current.itemIds, item.id];
          const primary = db.contentItems.find((entry) => entry.id === itemIds[0]);
          return {
            ...current,
            itemIds,
            format: primary?.format ?? null,
            cover: primary?.preview ?? current.cover,
          };
        }),
      );
    }),

    http.delete(path("studio.projects.unlinkItem"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archivedProject();
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => {
          const itemIds = current.itemIds.filter((id) => id !== params.itemId);
          const primary = db.contentItems.find((entry) => entry.id === itemIds[0]);
          return {
            ...current,
            itemIds,
            format: primary?.format ?? null,
            cover: primary?.preview ?? null,
          };
        }),
      );
    }),

    http.post(path("studio.projects.archive"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      const now = new Date().toISOString();
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => ({
          ...current,
          status: "archived",
          archivedAt: current.archivedAt ?? now,
        })),
      );
    }),

    http.post(path("studio.projects.restore"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      return HttpResponse.json(
        touchStudioProject(db, project.id, (current) => ({
          ...current,
          status: current.status === "archived" ? "active" : current.status,
          archivedAt: null,
        })),
      );
    }),
  ];
}
