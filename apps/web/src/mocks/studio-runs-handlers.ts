import {
  type ApiError,
  CreateStudioLibraryItemRequestSchema,
  CreateStudioSkillRunRequestSchema,
  CreateStudioTextArtifactRequestSchema,
  type DevicesCapacity,
  isActiveStudioRunStatus,
  isTerminalPlanStepStatus,
  routes,
  STUDIO_LIMITS,
  STUDIO_REVIEW_LABEL,
  STUDIO_REVIEW_TOOL,
  STUDIO_SCRIPT_DRAFT_ROLE,
  STUDIO_SCRIPT_FINAL_ROLE,
  STUDIO_SKILL_TOOL,
  StopStudioPlanRequestSchema,
  type StudioArtifactDetail,
  type StudioProject,
  type StudioRun,
  studioPipelineStage,
  utf8ByteLength,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { mockContentItem } from "./content";
import { mockConversation } from "./conversations";
import { type MockDb, mockId, publish } from "./db";
import { skillCatalogItems } from "./skills";
import { mockStudioRun, withoutText } from "./studio";
import { mockStudioOf, touchStudioProject } from "./studio-handlers";
import { mockDeviceCapacity } from "./studio-runs";

// The mock API of phase 2 of Studio projects (spec sections 3 and 4) over the fixtures in
// `studio-runs.ts`: the Macs' capacity and the run actions. It answers like the API: the same
// statuses, the same 404, 409 and 422 rules, and the live events the server publishes.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string) {
  return HttpResponse.json<ApiError>({ error: { code, message } }, { status });
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");
const runNotFound = () => apiError(404, "not_found", "No run has that id.");
const projectNotFound = () => apiError(404, "not_found", "No project has that id.");
const archived = () =>
  apiError(409, "conflict", "This project is archived. Restore it to change it.");

/** What a skill run may write: text (decision 14). */
const TEXT_OUTPUTS = ["script", "ideas", "analysis", "research"];

const capacityByDb = new WeakMap<MockDb, DevicesCapacity>();

/**
 * The capacity `devices.capacity` answers: what a test set with `setMockCapacity`, or one free
 * slot of each class per paired Mac that is online, with the studio runs that are queued.
 */
export function mockCapacityOf(db: MockDb): DevicesCapacity {
  const set = capacityByDb.get(db);
  if (set) return set;
  const queued = mockStudioOf(db).runs.filter((run) => run.status === "queued");
  return {
    devices: db.devices
      .filter((device) => device.revokedAt === null)
      .map((device) =>
        mockDeviceCapacity({
          id: device.id,
          name: device.name,
          online: device.online,
          agentVersion: device.agentVersion,
          ...(device.online
            ? {}
            : {
                classes: {
                  producer: { slots: 0, busy: 0 },
                  render: { slots: 0, busy: 0 },
                  tool: { slots: 0, busy: 0 },
                },
              }),
        }),
      ),
    queued: {
      producer: queued.filter((run) => run.kind === "skill" || run.kind === "review").length,
      render: 0,
      tool: queued.filter((run) => run.kind === "tool").length,
    },
  };
}

/** Sets what `devices.capacity` answers and publishes `devices.capacity.changed`. */
export function setMockCapacity(db: MockDb, capacity: DevicesCapacity) {
  capacityByDb.set(db, capacity);
  publish(db, { type: "devices.capacity.changed", payload: { capacity } });
}

/** Stores a run's new state and publishes it, like the API after every change of a run. */
export function saveMockRun(db: MockDb, run: StudioRun): StudioRun {
  const rows = mockStudioOf(db);
  const index = rows.runs.findIndex((entry) => entry.id === run.id);
  if (index === -1) rows.runs.unshift(run);
  else rows.runs[index] = run;
  publish(db, { type: "studio.run.updated", payload: { run } });
  touchStudioProject(db, run.studioProjectId);
  return run;
}

export function createStudioRunHandlers(db: MockDb) {
  const studio = () => mockStudioOf(db);
  const findRun = (id: unknown) => studio().runs.find((run) => run.id === id);
  const findProject = (id: unknown) => studio().projects.find((project) => project.id === id);
  const me = () => ({ kind: "user" as const, userId: db.user.id, label: db.user.name });
  const artifactChanged = (project: StudioProject, artifactId: string) =>
    publish(db, {
      type: "studio.artifact.changed",
      payload: { workspaceId: project.workspaceId, studioProjectId: project.id, artifactId },
    });
  /** The next `position` of a role in a project: versions are never overwritten. */
  const nextPosition = (projectId: string, role: string) =>
    studio().artifacts.filter(
      (artifact) => artifact.studioProjectId === projectId && artifact.role === role,
    ).length;

  return [
    http.get(path("devices.capacity"), () =>
      db.signedIn ? HttpResponse.json(mockCapacityOf(db)) : unauthorized(),
    ),

    http.post(path("studio.runs.retryNow"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const run = findRun(params.id);
      if (!run) return runNotFound();
      if (run.status !== "queued" || run.wait?.reason !== "backoff") {
        return apiError(409, "conflict", "This run is not waiting to be retried.");
      }
      return HttpResponse.json(saveMockRun(db, { ...run, wait: { reason: "busy", ahead: 0 } }));
    }),

    http.post(path("studio.runs.review"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const analysis = findRun(params.id);
      if (!analysis) return runNotFound();
      if (analysis.kind !== "tool" || analysis.tool !== "cm.analyze") {
        return apiError(422, "validation_failed", "Only an analysis can be checked by eye.");
      }
      if (analysis.status !== "succeeded") {
        return apiError(422, "validation_failed", "Check an analysis by eye once it succeeded.");
      }
      const active = studio().runs.find(
        (run) =>
          run.kind === "review" &&
          run.parentRunId === analysis.id &&
          isActiveStudioRunStatus(run.status),
      );
      if (active) return HttpResponse.json(active, { status: 201 });
      // Tied to the Mac that holds the analysis: it waits for that Mac.
      const device = analysis.device;
      const run = mockStudioRun({
        id: mockId(),
        studioProjectId: analysis.studioProjectId,
        workspaceId: analysis.workspaceId,
        sourceId: analysis.sourceId,
        stage: analysis.stage,
        kind: "review",
        tool: STUDIO_REVIEW_TOOL,
        toolLabel: STUDIO_REVIEW_LABEL,
        parentRunId: analysis.id,
        status: "queued",
        wait: device
          ? {
              reason: device.online ? "device_busy" : "device_offline",
              deviceId: device.id,
              deviceName: device.name,
              ...(device.online ? { ahead: 0 } : {}),
            }
          : { reason: "busy", ahead: 0 },
        requestedBy: { kind: "user", userId: db.user.id, label: db.user.name },
        createdAt: new Date().toISOString(),
      });
      return HttpResponse.json(saveMockRun(db, run), { status: 201 });
    }),

    http.post(path("studio.artifacts.toLibrary"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const artifact = studio().artifacts.find((entry) => entry.id === params.id);
      const project = artifact && findProject(artifact.studioProjectId);
      if (!artifact || !project) return apiError(404, "not_found", "No output has that id.");
      if (project.status === "archived") return archived();
      if ((artifact.kind !== "video" && artifact.kind !== "image") || !artifact.asset) {
        return apiError(422, "validation_failed", "Only a video or an image goes to the Library.");
      }
      const parsed = CreateStudioLibraryItemRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        return apiError(422, "validation_failed", parsed.error.issues[0]?.message ?? "Invalid.");
      }
      // A draft item on the same stored file, linked to the project. Nothing is scheduled.
      const { item, versions } = mockContentItem({
        workspaceId: project.workspaceId,
        title: parsed.data.title,
        format: parsed.data.format,
        createdBy: db.user.id,
      });
      db.contentItems.push(item);
      db.contentVersions.push(...versions);
      publish(db, { type: "content.item.created", payload: { item: { ...item } } });
      touchStudioProject(db, project.id, (current) => ({
        ...current,
        itemIds: [...current.itemIds, item.id],
        format: current.format ?? item.format,
      }));
      return HttpResponse.json(item, { status: 201 });
    }),

    // Stopping the chat's plan: one step (a running one is marked to stop), or all of it.
    http.post(path("studio.projects.stopPlan"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      const plan = project.plan;
      if (!plan) return apiError(409, "conflict", "This project has no plan.");
      const parsed = StopStudioPlanRequestSchema.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return apiError(400, "validation_failed", "Check the request.");
      const { stepId } = parsed.data;
      const now = new Date().toISOString();
      const steps = plan.steps.map((step) => {
        if (stepId !== undefined && step.id !== stepId) return step;
        if (isTerminalPlanStepStatus(step.status)) return step;
        if (stepId !== undefined && step.status === "running") {
          return { ...step, cancelRequested: true };
        }
        return { ...step, status: "cancelled" as const, cancelRequested: true, finishedAt: now };
      });
      const next = {
        ...plan,
        steps,
        status: stepId === undefined ? ("cancelled" as const) : plan.status,
        updatedAt: now,
      };
      touchStudioProject(db, project.id, (current) => ({ ...current, plan: next }));
      return HttpResponse.json(next);
    }),

    http.post(path("studio.projects.conversation"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      const existing = db.conversations.find(
        (conversation) => conversation.id === project.conversationId,
      );
      if (existing) return HttpResponse.json(existing);
      // Created on first use, named after the project, and kept on it.
      const conversation = mockConversation({
        workspaceId: project.workspaceId,
        createdBy: db.user.id,
        title: project.title,
      });
      db.conversations.push(conversation);
      touchStudioProject(db, project.id, (current) => ({
        ...current,
        conversationId: conversation.id,
      }));
      return HttpResponse.json(conversation);
    }),

    http.post(path("studio.skillRuns.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archived();
      const parsed = CreateStudioSkillRunRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        return apiError(422, "validation_failed", parsed.error.issues[0]?.message ?? "Invalid.");
      }
      const input = parsed.data;
      const skill = skillCatalogItems(db, null).find((entry) => entry.name === input.skill.name);
      if (!skill) return apiError(422, "validation_failed", "No skill has that name.");
      if (!skill.produces || !TEXT_OUTPUTS.includes(skill.produces.type)) {
        return apiError(422, "validation_failed", "Only a skill that writes text runs here.");
      }
      const mine = new Set(
        studio()
          .artifacts.filter((artifact) => artifact.studioProjectId === project.id)
          .map((artifact) => artifact.id),
      );
      if (input.contextArtifactIds?.some((artifactId) => !mine.has(artifactId))) {
        return apiError(422, "validation_failed", "Choose artifacts of this project.");
      }
      const active = studio().runs.filter(
        (run) =>
          run.workspaceId === project.workspaceId &&
          run.kind === "skill" &&
          isActiveStudioRunStatus(run.status),
      );
      if (active.length >= STUDIO_LIMITS.activeSkillRunsPerWorkspace) {
        return apiError(409, "conflict", "Three skill runs are already under way. Wait for one.");
      }
      const run = mockStudioRun({
        id: mockId(),
        studioProjectId: project.id,
        workspaceId: project.workspaceId,
        stage: input.stage,
        kind: "skill",
        tool: STUDIO_SKILL_TOOL,
        toolLabel: skill.name,
        skill: { name: skill.name, version: input.skill.version ?? null },
        args: {
          ...(input.instruction ? { instruction: input.instruction } : {}),
          ...(input.contextArtifactIds ? { contextArtifactIds: input.contextArtifactIds } : {}),
        },
        status: "queued",
        wait: { reason: "busy", ahead: active.length },
        requestedBy: me(),
        createdAt: new Date().toISOString(),
      });
      return HttpResponse.json(saveMockRun(db, run), { status: 201 });
    }),

    http.post(path("studio.artifacts.createText"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const project = findProject(params.id);
      if (!project) return projectNotFound();
      if (project.status === "archived") return archived();
      const parsed = CreateStudioTextArtifactRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        return apiError(422, "validation_failed", parsed.error.issues[0]?.message ?? "Invalid.");
      }
      const input = parsed.data;
      const artifact: StudioArtifactDetail = {
        id: mockId(),
        studioProjectId: project.id,
        runId: null,
        sourceId: null,
        kind: "document",
        role: input.role,
        title: input.title,
        hasText: true,
        textBytes: utf8ByteLength(input.text),
        asset: null,
        origin: "user",
        pinned: false,
        position: nextPosition(project.id, input.role),
        createdBy: me(),
        createdAt: new Date().toISOString(),
        text: input.text,
      };
      studio().artifacts.push(artifact);
      touchStudioProject(db, project.id);
      artifactChanged(project, artifact.id);
      return HttpResponse.json(withoutText(artifact), { status: 201 });
    }),

    http.post(path("studio.artifacts.markFinal"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const draft = studio().artifacts.find((artifact) => artifact.id === params.id);
      const project = draft && findProject(draft.studioProjectId);
      if (!draft || !project) return apiError(404, "not_found", "No output has that id.");
      if (project.status === "archived") return archived();
      if (draft.role !== STUDIO_SCRIPT_DRAFT_ROLE) {
        return apiError(422, "validation_failed", "Only a script version can be marked final.");
      }
      const final: StudioArtifactDetail = {
        ...draft,
        id: mockId(),
        role: STUDIO_SCRIPT_FINAL_ROLE,
        title: `${draft.title} (final)`,
        pinned: true,
        position: nextPosition(project.id, STUDIO_SCRIPT_FINAL_ROLE),
        createdBy: me(),
        createdAt: new Date().toISOString(),
      };
      studio().artifacts.push(final);
      const now = new Date().toISOString();
      touchStudioProject(db, project.id, (current) => {
        const pipeline = current.pipeline.map((stage) =>
          stage.key === "script" && stage.statusSource !== "reported"
            ? { ...stage, status: "done" as const, finishedAt: stage.finishedAt ?? now }
            : stage,
        );
        return { ...current, pipeline, ...studioPipelineStage(pipeline) };
      });
      artifactChanged(project, final.id);
      return HttpResponse.json(withoutText(final), { status: 201 });
    }),
  ];
}
