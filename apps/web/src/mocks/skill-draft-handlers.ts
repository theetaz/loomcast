import {
  type ApiError,
  CreateSkillDraftRequestSchema,
  isActiveStudioRunStatus,
  isLiveSkillDraftStatus,
  ListSkillDraftsQuerySchema,
  PublishSkillDraftRequestSchema,
  type PublishSkillDraftResponse,
  ReviseSkillDraftRequestSchema,
  routes,
  SKILL_MANIFEST_PATH,
  SKILL_MAX_BYTES,
  SKILL_NAME_RE,
  type SkillCatalogEntry,
  SkillCatalogEntrySchema,
  type SkillDraft,
  type SkillDraftCheck,
  type SkillDraftChecks,
  SkillManifestSchema,
  STUDIO_SKILL_TOOL,
  type StudioRun,
  UpdateSkillDraftRequestSchema,
  utf8ByteLength,
  type Workspace,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { z } from "zod";
import { type MockDb, mockId, publish } from "./db";
import { MOCK_SKILLS } from "./formats";
import {
  type MockSkillDrafts,
  mockSkillDraftFiles,
  skillDraftsSeed,
  toSkillDraftSummary,
} from "./skill-drafts";
import { mockSkillVersions } from "./skills";
import { mockStudioRun } from "./studio";
import { mockStudioOf } from "./studio-handlers";
import { MOCK_TOOL_CATALOG } from "./tools";

// The mock API of Studio > Skills > Drafts, over the fixtures in `skill-drafts.ts`. It answers
// like the API of section 7b of the intel spec: one live draft per name, saves guarded by
// `expectedUpdatedAt`, checks recomputed from the files on every read, and publishing only from a
// `ready` draft whose checks have no error.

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

const draftsByDb = new WeakMap<MockDb, MockSkillDrafts>();

/** The drafts the mock API keeps for `db`; none until a test or the demo seeds them. */
export function mockSkillDraftsOf(db: MockDb): MockSkillDrafts {
  let state = draftsByDb.get(db);
  if (!state) {
    state = { drafts: [], checks: {} };
    draftsByDb.set(db, state);
  }
  return state;
}

/** Puts `state` behind the mock API of `db`, its author runs into the mock studio. */
export function seedSkillDrafts(db: MockDb, state: MockSkillDrafts): MockSkillDrafts {
  draftsByDb.set(db, state);
  const studio = mockStudioOf(db);
  for (const run of state.runs ?? []) {
    if (!studio.runs.some((entry) => entry.id === run.id)) studio.runs.push(run);
  }
  // A published draft's skill is in the registry.
  for (const draft of state.drafts) {
    const skill = draft.publishedSkill;
    if (draft.status !== "published" || !skill) continue;
    const catalog = catalogOf(db);
    if (catalog.some((entry) => entry.name === skill.name)) continue;
    const workspace = db.workspaces.find((entry) => entry.id === draft.workspaceId);
    db.skillCatalog = [
      ...catalog,
      SkillCatalogEntrySchema.parse({
        id: mockId(),
        name: skill.name,
        kind: draft.kind,
        description: "Drafted in the app from a project's analysis.",
        latestVersion: skill.version ?? 1,
        checksum: "e".repeat(64),
        updatedAt: draft.updatedAt,
        scope: "workspace",
        workspaceSlug: workspace?.slug ?? null,
      }),
    ];
  }
  return state;
}

/** Mock mode: one draft per status in the first workspace. */
export function seedSkillDraftsDemo(db: MockDb, now = Date.now()) {
  const workspace = db.workspaces[0];
  if (workspace) seedSkillDrafts(db, skillDraftsSeed(workspace.id, workspace.slug, now));
}

/** A timestamp after `previous`, so a save always moves `updatedAt` on. */
function nextTimestamp(previous: string): string {
  const now = Date.now();
  return new Date(Math.max(now, Date.parse(previous) + 1)).toISOString();
}

function catalogOf(db: MockDb): SkillCatalogEntry[] {
  return db.skillCatalog ?? MOCK_SKILLS.map((skill) => SkillCatalogEntrySchema.parse(skill));
}

/** Ids a manifest's `tools` may name: catalogue commands, their subcommands and engines. */
function knownToolIds(db: MockDb): Set<string> | null {
  const catalog = db.toolCatalog === undefined ? MOCK_TOOL_CATALOG : db.toolCatalog;
  if (catalog === null) return null;
  return new Set([
    ...catalog.tools.flatMap((tool) => [tool.id, ...tool.subcommands.map((sub) => sub.id)]),
    ...catalog.dependencies.map((dependency) => dependency.id),
  ]);
}

/** Why `name` cannot be this draft's name, or null when it is free. */
function nameProblem(
  db: MockDb,
  workspace: Workspace,
  name: string,
  exceptDraftId: string | null,
): string | null {
  const taken = mockSkillDraftsOf(db).drafts.some(
    (draft) =>
      draft.id !== exceptDraftId &&
      draft.workspaceId === workspace.id &&
      isLiveSkillDraftStatus(draft.status) &&
      draft.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) return `A draft named ${name} is open already.`;
  const ours = name.startsWith(`${workspace.slug}-`);
  if (!ours && catalogOf(db).some((skill) => skill.name === name)) {
    return `${name} is a published skill. Start the name with "${workspace.slug}-".`;
  }
  return null;
}

/**
 * The checks the server runs on a draft's files. A seeded `source_match` warning stays while one
 * of its lines is still in the files, so removing the matched words clears it.
 */
export function computeSkillDraftChecks(db: MockDb, draft: SkillDraft): SkillDraftChecks {
  const checks: SkillDraftCheck[] = [];
  const manifestFile = draft.files.find((file) => file.path === SKILL_MANIFEST_PATH);
  let manifest: z.infer<typeof SkillManifestSchema> | null = null;
  if (!manifestFile) {
    checks.push({ id: "manifest", level: "error", message: "skill.json is missing" });
  } else {
    let raw: unknown = null;
    try {
      raw = JSON.parse(manifestFile.content);
    } catch {
      checks.push({ id: "manifest", level: "error", message: "skill.json is not valid JSON" });
    }
    if (raw !== null) {
      const parsed = SkillManifestSchema.safeParse(raw);
      if (parsed.success) {
        manifest = parsed.data;
        checks.push({ id: "manifest", level: "ok", message: "skill.json is valid" });
      } else {
        const issue = parsed.error.issues[0];
        checks.push({
          id: "manifest",
          level: "error",
          message: `skill.json: ${issue?.path.join(".") || "manifest"}: ${issue?.message ?? "not valid"}`,
        });
      }
    }
  }

  const skillMd = draft.files.find((file) => file.path === "SKILL.md");
  checks.push(
    skillMd === undefined
      ? { id: "skill_md", level: "error", message: "SKILL.md is missing" }
      : /^---\n(?:[\s\S]*?\n)?name:[ \t]*\S[\s\S]*?\n---/.test(skillMd.content)
        ? { id: "skill_md", level: "ok", message: "SKILL.md has its front matter" }
        : { id: "skill_md", level: "error", message: "SKILL.md needs front matter with a name" },
  );

  const workspace = db.workspaces.find((entry) => entry.id === draft.workspaceId);
  const problem =
    workspace && isLiveSkillDraftStatus(draft.status)
      ? nameProblem(db, workspace, draft.name, draft.id)
      : null;
  if (!SKILL_NAME_RE.test(draft.name)) {
    checks.push({ id: "name", level: "error", message: "The name breaks the skill name rule" });
  } else if (manifest && manifest.name !== draft.name) {
    checks.push({
      id: "name",
      level: "error",
      message: `skill.json names ${manifest.name}, not ${draft.name}`,
    });
  } else if (problem) {
    checks.push({ id: "name", level: "error", message: problem });
  } else {
    checks.push({
      id: "name",
      level: "ok",
      message: workspace ? `Name is free and starts with "${workspace.slug}-"` : "Name is free",
    });
  }

  const bytes = draft.files.reduce((total, file) => total + utf8ByteLength(file.content), 0);
  const size = `${draft.files.length} ${draft.files.length === 1 ? "file" : "files"}, ${Math.ceil(bytes / 1024)} KB of 1 MiB`;
  checks.push({ id: "size", level: bytes > SKILL_MAX_BYTES ? "error" : "ok", message: size });

  const known = knownToolIds(db);
  const tools = manifest?.tools ?? [];
  const unknown = known === null ? [] : tools.filter((tool) => !known.has(tool));
  checks.push(
    unknown.length > 0
      ? {
          id: "tools",
          level: "error",
          message: `Not in the tools catalogue: ${unknown.join(", ")}`,
        }
      : {
          id: "tools",
          level: "ok",
          message: tools.length > 0 ? `Tools exist: ${tools.join(", ")}` : "No tools declared",
        },
  );

  const paths = new Set(draft.files.map((file) => file.path));
  const missing = (manifest?.samples ?? []).flatMap((sample) =>
    sample.path !== undefined && !paths.has(sample.path) ? [sample.path] : [],
  );
  checks.push(
    missing.length > 0
      ? { id: "samples", level: "error", message: `Sample files missing: ${missing.join(", ")}` }
      : { id: "samples", level: "ok", message: "Every sample file exists" },
  );

  const seeded = mockSkillDraftsOf(db).checks[draft.id]?.find(
    (check) => check.id === "source_match",
  );
  const lines = (seeded?.lines ?? []).flatMap((line) => {
    const file = draft.files.find((entry) => entry.path === line.path);
    if (!file) return [];
    const index = file.content.split("\n").findIndex((text) => text.includes(line.text));
    return index === -1 ? [] : [{ ...line, line: index + 1 }];
  });
  if (lines.length > 0) {
    checks.push({
      id: "source_match",
      level: "warning",
      message: `${lines.length} ${lines.length === 1 ? "line matches" : "lines match"} the source transcript`,
      lines,
    });
  } else {
    checks.push({ id: "source_match", level: "ok", message: "No line matches the source" });
  }

  return {
    checks,
    canPublish: draft.status === "ready" && checks.every((check) => check.level !== "error"),
  };
}

/** Queues a `skill-author` run in the mock studio for a draft of a project, when it has one. */
function queueAuthorRun(db: MockDb, draft: SkillDraft, instruction: string | null): string | null {
  if (draft.studioProjectId === null) return null;
  const studio = mockStudioOf(db);
  if (!studio.projects.some((project) => project.id === draft.studioProjectId)) return null;
  const run: StudioRun = mockStudioRun({
    id: mockId(),
    studioProjectId: draft.studioProjectId,
    workspaceId: draft.workspaceId,
    kind: "skill",
    tool: STUDIO_SKILL_TOOL,
    toolLabel: "skill-author",
    skill: { name: "skill-author", version: null },
    stage: null,
    status: "queued",
    args: { purpose: "skill_draft", ...(instruction ? { instruction } : {}) },
    requestedBy: { kind: "user", userId: db.user.id, label: db.user.name },
  });
  studio.runs.push(run);
  publish(db, { type: "studio.run.updated", payload: { run } });
  return run.id;
}

function emit(db: MockDb, draft: SkillDraft) {
  publish(db, { type: "skill_draft.updated", payload: { draft: toSkillDraftSummary(draft) } });
}

/**
 * Mock mode only (`simulateProducer`): the author run takes the draft, then writes its files a
 * moment later, as the studio agent would through `skill.save_draft`.
 */
function simulateAuthor(db: MockDb, draftId: string, makes: "script" | "visuals" | "both") {
  if (!db.simulateProducer) return;
  setTimeout(() => {
    const state = mockSkillDraftsOf(db);
    const index = state.drafts.findIndex((entry) => entry.id === draftId);
    const current = state.drafts[index];
    if (current?.status !== "drafting") return;
    const files =
      current.files.length > 0
        ? current.files.map((file) =>
            file.path === "SKILL.md"
              ? { ...file, content: `${file.content}\n## Revised\nAs asked.\n` }
              : file,
          )
        : mockSkillDraftFiles(current.name, makes);
    const draft: SkillDraft = {
      ...current,
      files,
      status: "ready",
      updatedAt: nextTimestamp(current.updatedAt),
    };
    state.drafts[index] = draft;
    const studio = mockStudioOf(db);
    const runIndex = studio.runs.findIndex((run) => run.id === draft.runId);
    const run = studio.runs[runIndex];
    if (run && isActiveStudioRunStatus(run.status)) {
      const done: StudioRun = {
        ...run,
        status: "succeeded",
        finishedAt: draft.updatedAt,
        summary: `Drafted ${draft.name}.`,
      };
      studio.runs[runIndex] = done;
      publish(db, { type: "studio.run.updated", payload: { run: done } });
    }
    emit(db, draft);
  }, 2500);
}

/**
 * A drafting draft whose author run ended without writing (cancelled or failed) reads as failed,
 * as the server marks it when the run ends.
 */
function settle(db: MockDb, draft: SkillDraft): SkillDraft {
  if (draft.status !== "drafting" || draft.runId === null) return draft;
  const run = mockStudioOf(db).runs.find((entry) => entry.id === draft.runId);
  if (!run || isActiveStudioRunStatus(run.status) || run.status === "succeeded") return draft;
  const state = mockSkillDraftsOf(db);
  const failed: SkillDraft = {
    ...draft,
    status: "failed",
    updatedAt: nextTimestamp(draft.updatedAt),
  };
  state.drafts = state.drafts.map((entry) => (entry.id === draft.id ? failed : entry));
  return failed;
}

/** The skill draft routes, following `@loomcast/contracts`. */
export function createSkillDraftHandlers(db: MockDb) {
  const state = () => mockSkillDraftsOf(db);
  const find = (id: unknown) => {
    const draft = state().drafts.find((entry) => entry.id === String(id));
    return draft ? settle(db, draft) : undefined;
  };
  const replace = (draft: SkillDraft) => {
    state().drafts = state().drafts.map((entry) => (entry.id === draft.id ? draft : entry));
    emit(db, draft);
    return draft;
  };

  return [
    http.get(path("skillDrafts.list"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = db.workspaces.find((entry) => entry.id === params.workspaceId);
      if (!workspace) return apiError(404, "not_found", "No workspace has that id.");
      const url = new URL(request.url);
      const query = ListSkillDraftsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) return invalid(query.error);
      const items = state()
        .drafts.filter((draft) => draft.workspaceId === workspace.id)
        .map((draft) => settle(db, draft))
        .filter((draft) =>
          query.data.status === undefined
            ? draft.status !== "discarded"
            : draft.status === query.data.status,
        )
        .filter(
          (draft) =>
            query.data.studioProjectId === undefined ||
            draft.studioProjectId === query.data.studioProjectId,
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toSkillDraftSummary);
      return HttpResponse.json({ items });
    }),

    http.post(path("skillDrafts.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = db.workspaces.find((entry) => entry.id === params.workspaceId);
      if (!workspace) return apiError(404, "not_found", "No workspace has that id.");
      const body = CreateSkillDraftRequestSchema.safeParse(await request.json());
      if (!body.success) return invalid(body.error);
      const request_ = body.data;
      const problem = nameProblem(db, workspace, request_.name, null);
      if (problem) return apiError(409, "conflict", problem);
      const now = new Date().toISOString();
      const base = {
        id: mockId(),
        workspaceId: workspace.id,
        name: request_.name,
        kind: "skill" as const,
        publishedSkill: null,
        createdBy: { kind: "user" as const, userId: db.user.id, label: db.user.name },
        createdAt: now,
        updatedAt: now,
      };
      let draft: SkillDraft;
      if (request_.basedOn) {
        const skill = catalogOf(db).find((entry) => entry.name === request_.basedOn?.name);
        if (!skill) return apiError(404, "not_found", "No skill has that name.");
        const version = request_.basedOn.version ?? skill.latestVersion;
        const files =
          mockSkillVersions(skill).find((entry) => entry.version === version)?.files ?? [];
        draft = {
          ...base,
          kind: skill.kind,
          studioProjectId: null,
          files: files.map((file) =>
            file.path === SKILL_MANIFEST_PATH
              ? { ...file, content: file.content.replace(skill.name, request_.name) }
              : file,
          ),
          status: "ready",
          basedOn: { name: skill.name, version },
          sourceArtifactIds: [],
          runId: null,
        };
      } else {
        const projectId = request_.studioProjectId ?? null;
        const studio = mockStudioOf(db);
        if (!studio.projects.some((project) => project.id === projectId)) {
          return apiError(404, "not_found", "No project has that id.");
        }
        const ids = request_.sourceArtifactIds ?? [];
        const foreign = ids.filter(
          (id) =>
            !studio.artifacts.some(
              (artifact) => artifact.id === id && artifact.studioProjectId === projectId,
            ),
        );
        if (foreign.length > 0) {
          return apiError(422, "validation_failed", "Learn only from this project's artifacts.");
        }
        draft = {
          ...base,
          studioProjectId: projectId,
          files: [],
          status: "drafting",
          basedOn: null,
          sourceArtifactIds: ids,
          runId: null,
        };
        draft.runId = queueAuthorRun(db, draft, request_.instruction ?? null);
        simulateAuthor(db, draft.id, request_.makes ?? "script");
      }
      state().drafts.unshift(draft);
      emit(db, draft);
      return HttpResponse.json(draft, { status: 201 });
    }),

    http.get(path("skillDrafts.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const draft = find(params.id);
      if (!draft) return apiError(404, "not_found", "No skill draft has that id.");
      return HttpResponse.json(draft);
    }),

    http.patch(path("skillDrafts.update"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const current = find(params.id);
      if (!current) return apiError(404, "not_found", "No skill draft has that id.");
      if (current.status !== "ready" && current.status !== "failed") {
        return apiError(409, "conflict", `A ${current.status} draft cannot be edited.`);
      }
      const body = UpdateSkillDraftRequestSchema.safeParse(await request.json());
      if (!body.success) return invalid(body.error, 422);
      if (body.data.expectedUpdatedAt !== current.updatedAt) {
        return apiError(409, "conflict", "This draft changed since you opened it.");
      }
      const name = body.data.name ?? current.name;
      if (name !== current.name) {
        const workspace = db.workspaces.find((entry) => entry.id === current.workspaceId);
        const problem = workspace ? nameProblem(db, workspace, name, current.id) : null;
        if (problem) return apiError(409, "conflict", problem);
      }
      const files = body.data.files ?? current.files;
      const manifest = files.find((file) => file.path === SKILL_MANIFEST_PATH);
      if (manifest) {
        let raw: unknown;
        try {
          raw = JSON.parse(manifest.content);
        } catch {
          return apiError(422, "validation_failed", "skill.json is not valid JSON.");
        }
        const parsed = SkillManifestSchema.safeParse(raw);
        if (!parsed.success) return invalid(parsed.error, 422);
      }
      return HttpResponse.json(
        replace({ ...current, name, files, updatedAt: nextTimestamp(current.updatedAt) }),
      );
    }),

    http.delete(path("skillDrafts.delete"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const current = find(params.id);
      if (!current) return apiError(404, "not_found", "No skill draft has that id.");
      if (!isLiveSkillDraftStatus(current.status)) {
        return apiError(409, "conflict", `A ${current.status} draft cannot be discarded.`);
      }
      const studio = mockStudioOf(db);
      const runIndex = studio.runs.findIndex((run) => run.id === current.runId);
      const run = studio.runs[runIndex];
      if (run && isActiveStudioRunStatus(run.status)) {
        const cancelled: StudioRun = {
          ...run,
          status: "cancelled",
          finishedAt: new Date().toISOString(),
          error: { code: "cancelled", message: `Cancelled by ${db.user.name}.`, retryable: true },
        };
        studio.runs[runIndex] = cancelled;
        publish(db, { type: "studio.run.updated", payload: { run: cancelled } });
      }
      replace({ ...current, status: "discarded", updatedAt: nextTimestamp(current.updatedAt) });
      return new HttpResponse(null, { status: 204 });
    }),

    http.get(path("skillDrafts.checks"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const draft = find(params.id);
      if (!draft) return apiError(404, "not_found", "No skill draft has that id.");
      return HttpResponse.json(computeSkillDraftChecks(db, draft));
    }),

    http.post(path("skillDrafts.revise"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const current = find(params.id);
      if (!current) return apiError(404, "not_found", "No skill draft has that id.");
      if (current.status !== "ready" && current.status !== "failed") {
        return apiError(409, "conflict", `A ${current.status} draft cannot be revised.`);
      }
      const body = ReviseSkillDraftRequestSchema.safeParse(await request.json());
      if (!body.success) return invalid(body.error);
      const draft: SkillDraft = {
        ...current,
        status: "drafting",
        updatedAt: nextTimestamp(current.updatedAt),
      };
      draft.runId = queueAuthorRun(db, draft, body.data.instruction) ?? current.runId;
      simulateAuthor(db, draft.id, "script");
      return HttpResponse.json(replace(draft));
    }),

    http.post(path("skillDrafts.publish"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const current = find(params.id);
      if (!current) return apiError(404, "not_found", "No skill draft has that id.");
      if (current.status !== "ready") {
        return apiError(409, "conflict", `A ${current.status} draft cannot be published.`);
      }
      const body = PublishSkillDraftRequestSchema.safeParse(await request.json());
      if (!body.success) return invalid(body.error);
      if (!computeSkillDraftChecks(db, current).canPublish) {
        return apiError(422, "validation_failed", "Fix the checks marked as errors first.");
      }
      const catalog = catalogOf(db);
      const existing = catalog.find((skill) => skill.name === current.name);
      const version = (existing?.latestVersion ?? 0) + 1;
      const now = new Date().toISOString();
      const bytes = current.files.reduce((total, file) => total + utf8ByteLength(file.content), 0);
      const workspace = db.workspaces.find((entry) => entry.id === current.workspaceId);
      let manifest: z.infer<typeof SkillManifestSchema> | null = null;
      try {
        const file = current.files.find((entry) => entry.path === SKILL_MANIFEST_PATH);
        manifest = file ? SkillManifestSchema.parse(JSON.parse(file.content)) : null;
      } catch {
        manifest = null;
      }
      const entry = SkillCatalogEntrySchema.parse({
        id: existing?.id ?? mockId(),
        name: current.name,
        kind: current.kind,
        description: manifest?.description ?? null,
        latestVersion: version,
        checksum: "e".repeat(64),
        updatedAt: now,
        produces: manifest?.produces ?? null,
        stages: manifest?.stages ?? [],
        tools: manifest?.tools ?? [],
        inputs: manifest?.inputs ?? [],
        origin: manifest?.origin ?? null,
        scope: "workspace",
        workspaceSlug: workspace?.slug ?? null,
      });
      db.skillCatalog = existing
        ? catalog.map((skill) => (skill.name === entry.name ? entry : skill))
        : [...catalog, entry];
      const response: PublishSkillDraftResponse = {
        draft: {
          ...current,
          status: "published",
          publishedSkill: { name: current.name, version },
          updatedAt: nextTimestamp(current.updatedAt),
        },
        version: {
          skillId: entry.id,
          name: entry.name,
          kind: entry.kind,
          version,
          checksum: entry.checksum,
          changelog: body.data.changelog || null,
          fileCount: current.files.length,
          bytes,
          publishedByUser: db.user.id,
          publishedAt: now,
        },
      };
      replace(response.draft);
      publish(db, { type: "skill.published", payload: { skill: response.version } });
      return HttpResponse.json(response);
    }),
  ];
}
