import { describe, expect, it } from "vitest";
import {
  CmErrorEnvelopeSchema,
  CreateSkillDraftRequestSchema,
  CreateStudioLibraryItemRequestSchema,
  CreateStudioRunRequestSchema,
  CreateStudioRunResponseSchema,
  CreateStudioSkillRunRequestSchema,
  CreateStudioTextArtifactRequestSchema,
  DevicesCapacitySchema,
  defaultSkillDraftName,
  isChatArtifactRole,
  isLiveSkillDraftStatus,
  isStudioErrorKind,
  PublishSkillDraftRequestSchema,
  routes,
  SKILL_NAME_RE,
  SkillDraftCheckSchema,
  SkillDraftSchema,
  SkillDraftSummarySchema,
  STUDIO_ARTIFACT_ORIGINS,
  STUDIO_ERROR_KINDS,
  STUDIO_LIMITS,
  STUDIO_RUN_KINDS,
  STUDIO_WAIT_REASONS,
  StudioRunSchema,
  StudioRunWaitSchema,
  studioRetryDelayMs,
  UpdateSkillDraftRequestSchema,
} from "../src";
import { at, devicesCapacity, ids, skillDraft, studioRun } from "./fixtures";

const MINUTE = 60_000;

describe("studio runs in phase 2", () => {
  it("round-trip a review run that waits for its Mac and a skill run with warnings", () => {
    const review = {
      ...studioRun,
      kind: "review",
      tool: "studio.review",
      toolLabel: "Eye review",
      status: "queued",
      device: null,
      parentRunId: ids.studioRun,
      attempt: 2,
      wait: { reason: "device_offline", deviceId: ids.device, deviceName: "Mac mini" },
    };
    expect(StudioRunSchema.parse(review)).toEqual(review);
    const skill = {
      ...studioRun,
      kind: "skill",
      tool: "studio.run_skill",
      skill: { name: "build-ladder", version: 7 },
      status: "succeeded",
      warnings: [{ code: "output_skipped", message: "The storyboard was not uploaded." }],
    };
    expect(StudioRunSchema.parse(skill)).toEqual(skill);
  });

  it("know every run kind and wait reason, and nothing else", () => {
    expect(STUDIO_RUN_KINDS).toEqual(["tool", "review", "skill"]);
    for (const reason of STUDIO_WAIT_REASONS) {
      expect(StudioRunWaitSchema.parse({ reason })).toEqual({ reason });
    }
    expect(StudioRunWaitSchema.safeParse({ reason: "sleeping" }).success).toBe(false);
    expect(StudioRunWaitSchema.parse({ reason: "backoff", retryAt: at })).toEqual({
      reason: "backoff",
      retryAt: at,
    });
    expect(StudioRunSchema.safeParse({ ...studioRun, kind: "render" }).success).toBe(false);
    expect(StudioRunSchema.safeParse({ ...studioRun, attempt: 0 }).success).toBe(false);
    expect(
      StudioRunSchema.safeParse({
        ...studioRun,
        warnings: [{ code: "x".repeat(65), message: "too long a code" }],
      }).success,
    ).toBe(false);
  });

  it("take a client request id and chain the eye review after an analysis only", () => {
    const request = {
      tool: "cm.analyze",
      sourceId: ids.studioSource,
      clientRequestId: ids.message,
      followUps: ["review"],
    };
    expect(CreateStudioRunRequestSchema.parse(request)).toEqual(request);
    expect(CreateStudioRunRequestSchema.safeParse({ ...request, tool: "cm.decode" }).success).toBe(
      false,
    );
    expect(
      CreateStudioRunRequestSchema.safeParse({ ...request, clientRequestId: "twice" }).success,
    ).toBe(false);
    expect(
      CreateStudioRunRequestSchema.safeParse({ ...request, followUps: ["render"] }).success,
    ).toBe(false);
    expect(CreateStudioRunResponseSchema.parse({ run: studioRun, reused: true })).toEqual({
      run: studioRun,
      reused: true,
    });
  });

  it("run a stage's skill on at most 20 distinct artifacts with a bounded instruction", () => {
    const request = {
      purpose: "stage",
      stage: "script",
      skill: { name: "build-ladder" },
      instruction: "Make the hook a question.",
      contextArtifactIds: [ids.studioArtifact],
    };
    expect(CreateStudioSkillRunRequestSchema.parse(request)).toEqual({
      ...request,
      skill: { name: "build-ladder", version: null },
    });
    const many = Array.from({ length: STUDIO_LIMITS.contextArtifacts + 1 }, () =>
      crypto.randomUUID(),
    );
    for (const bad of [
      { ...request, purpose: "skill_draft" },
      { ...request, contextArtifactIds: many },
      { ...request, contextArtifactIds: [ids.studioArtifact, ids.studioArtifact] },
      { ...request, instruction: "x".repeat(STUDIO_LIMITS.instruction + 1) },
    ]) {
      expect(CreateStudioSkillRunRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("write a script version as text within the artifact limit", () => {
    const request = { role: "script.draft", title: "Script v4", text: "01  If you dig a hole…" };
    expect(CreateStudioTextArtifactRequestSchema.parse(request)).toEqual(request);
    expect(
      CreateStudioTextArtifactRequestSchema.safeParse({
        ...request,
        text: "é".repeat(STUDIO_LIMITS.artifactText / 2 + 1),
      }).success,
    ).toBe(false);
    expect(STUDIO_ARTIFACT_ORIGINS).toContain("user");
    expect(CreateStudioLibraryItemRequestSchema.parse({ format: "reel", title: "Tunnel" })).toEqual(
      { format: "reel", title: "Tunnel" },
    );
  });

  it("let chat add script versions and notes only", () => {
    expect(isChatArtifactRole("script.draft")).toBe(true);
    expect(isChatArtifactRole("notes.hooks")).toBe(true);
    expect(isChatArtifactRole("script.final")).toBe(false);
    expect(isChatArtifactRole("analysis.workflow")).toBe(false);
    expect(isChatArtifactRole("notes")).toBe(false);
  });
});

describe("studio error kinds", () => {
  it("name each kind once and recognise only those", () => {
    expect(new Set(STUDIO_ERROR_KINDS).size).toBe(STUDIO_ERROR_KINDS.length);
    expect(isStudioErrorKind("rate_limited")).toBe(true);
    expect(isStudioErrorKind("Rate limited")).toBe(false);
  });

  it("retry rate limits three times, network and a busy item once, and nothing else", () => {
    expect(studioRetryDelayMs("rate_limited", 1)).toBe(5 * MINUTE);
    expect(studioRetryDelayMs("rate_limited", 2)).toBe(20 * MINUTE);
    expect(studioRetryDelayMs("rate_limited", 3)).toBeNull();
    expect(studioRetryDelayMs("rate_limited", 1, 90)).toBe(90_000);
    expect(studioRetryDelayMs("network", 1)).toBe(30_000);
    expect(studioRetryDelayMs("network", 2)).toBeNull();
    expect(studioRetryDelayMs("item_busy", 1)).toBe(2 * MINUTE);
    for (const kind of ["login_required", "cm_failed", "analysis_missing", "unknown"]) {
      expect(studioRetryDelayMs(kind, 1), kind).toBeNull();
    }
  });

  it("read cm's error envelope", () => {
    const envelope = {
      ok: false,
      error: { kind: "rate_limited", message: "HTTP 429", retryAfterS: 120 },
    };
    expect(CmErrorEnvelopeSchema.parse(envelope)).toEqual(envelope);
    expect(CmErrorEnvelopeSchema.safeParse({ ok: true }).success).toBe(false);
  });
});

describe("skill drafts", () => {
  it("round-trip a draft, its summary and its checks", () => {
    expect(SkillDraftSchema.parse(skillDraft)).toEqual(skillDraft);
    const { files: _files, ...rest } = skillDraft;
    const summary = { ...rest, fileCount: 2, bytes: 180 };
    expect(SkillDraftSummarySchema.parse(summary)).toEqual(summary);
    const check = {
      id: "source_match",
      level: "warning",
      message: "2 lines match the source transcript",
      lines: [{ path: "SKILL.md", line: 12, text: "If you dig a hole in soft ground" }],
    };
    expect(SkillDraftCheckSchema.parse(check)).toEqual(check);
    expect(isLiveSkillDraftStatus("ready")).toBe(true);
    expect(isLiveSkillDraftStatus("published")).toBe(false);
  });

  it("start from a project's artifacts or from a published skill, never both", () => {
    const fromProject = {
      name: "unfolded-hole-ladder-style",
      studioProjectId: ids.studioProject,
      makes: "both",
      sourceArtifactIds: [ids.studioArtifact],
    };
    expect(CreateSkillDraftRequestSchema.parse(fromProject)).toEqual(fromProject);
    const fork = { name: "unfolded-hole-ladder-style", basedOn: { name: "build-ladder" } };
    expect(CreateSkillDraftRequestSchema.parse(fork)).toEqual({
      ...fork,
      basedOn: { name: "build-ladder", version: null },
    });
    for (const bad of [
      { ...fromProject, basedOn: { name: "build-ladder" } },
      { name: "unfolded-hole-ladder-style" },
      { ...fromProject, makes: undefined },
      { ...fromProject, sourceArtifactIds: [] },
      { ...fromProject, name: "Unfolded Style" },
    ]) {
      expect(CreateSkillDraftRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("save with the time it was read and valid files", () => {
    const files = [{ path: "SKILL.md", content: "# Style\n" }];
    expect(UpdateSkillDraftRequestSchema.parse({ expectedUpdatedAt: at, files })).toEqual({
      expectedUpdatedAt: at,
      files,
    });
    expect(UpdateSkillDraftRequestSchema.safeParse({ expectedUpdatedAt: at }).success).toBe(false);
    expect(UpdateSkillDraftRequestSchema.safeParse({ files }).success).toBe(false);
    expect(
      UpdateSkillDraftRequestSchema.safeParse({
        expectedUpdatedAt: at,
        files: [...files, { path: "skill.md", content: "" }],
      }).success,
    ).toBe(false);
    expect(PublishSkillDraftRequestSchema.parse({})).toEqual({});
  });

  it("suggest a valid name from the workspace and the source's handle", () => {
    expect(defaultSkillDraftName("unfolded", "mildly.elsewhere")).toBe(
      "unfolded-mildly-elsewhere-style",
    );
    expect(defaultSkillDraftName("unfolded", null)).toBe("unfolded-style");
    const long = defaultSkillDraftName("a".repeat(60), "b".repeat(60));
    expect(long.length).toBeLessThanOrEqual(64);
    expect(SKILL_NAME_RE.test(long)).toBe(true);
  });
});

describe("device capacity", () => {
  it("round-trip the Studio Macs strip with every class", () => {
    expect(DevicesCapacitySchema.parse(devicesCapacity)).toEqual(devicesCapacity);
    const [device] = devicesCapacity.devices;
    const missing = {
      ...devicesCapacity,
      devices: [{ ...device, classes: { producer: { slots: 1, busy: 0 } } }],
    };
    expect(DevicesCapacitySchema.safeParse(missing).success).toBe(false);
  });
});

describe("phase 2 routes", () => {
  it("declare the run, artifact, device and draft routes as session routes", () => {
    const expected = {
      "devices.capacity": ["GET", "/api/devices/capacity"],
      "studio.runs.review": ["POST", "/api/studio/runs/:id/review"],
      "studio.runs.retryNow": ["POST", "/api/studio/runs/:id/retry-now"],
      "studio.skillRuns.create": ["POST", "/api/studio/projects/:id/skill-runs"],
      "studio.artifacts.createText": ["POST", "/api/studio/projects/:id/artifacts/text"],
      "studio.artifacts.markFinal": ["POST", "/api/studio/artifacts/:id/final"],
      "studio.artifacts.toLibrary": ["POST", "/api/studio/artifacts/:id/library-item"],
      "studio.projects.conversation": ["POST", "/api/studio/projects/:id/conversation"],
      "skillDrafts.list": ["GET", "/api/workspaces/:workspaceId/skill-drafts"],
      "skillDrafts.create": ["POST", "/api/workspaces/:workspaceId/skill-drafts"],
      "skillDrafts.get": ["GET", "/api/skill-drafts/:id"],
      "skillDrafts.update": ["PATCH", "/api/skill-drafts/:id"],
      "skillDrafts.delete": ["DELETE", "/api/skill-drafts/:id"],
      "skillDrafts.checks": ["GET", "/api/skill-drafts/:id/checks"],
      "skillDrafts.revise": ["POST", "/api/skill-drafts/:id/revise"],
      "skillDrafts.publish": ["POST", "/api/skill-drafts/:id/publish"],
    } as const;
    for (const [name, [method, path]] of Object.entries(expected)) {
      const route = routes[name as keyof typeof expected];
      expect({ method: route.method, path: route.path, auth: route.auth }, name).toEqual({
        method,
        path,
        auth: "session",
      });
    }
    expect(routes["studio.runs.create"].response).toBe(CreateStudioRunResponseSchema);
  });
});
