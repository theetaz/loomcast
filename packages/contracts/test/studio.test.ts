import { describe, expect, it } from "vitest";
import {
  ASSET_KIND_MAX_BYTES,
  blankStudioStage,
  CreateStudioArtifactUploadRequestSchema,
  CreateStudioCommentRequestSchema,
  CreateStudioProjectRequestSchema,
  CreateStudioSourceRequestSchema,
  emptyStudioPipeline,
  PageStudioProjectsQuerySchema,
  PROGRESS_STEPS,
  routes,
  SetStudioPipelineRequestSchema,
  STUDIO_LIMITS,
  StudioArtifactDetailSchema,
  StudioArtifactRoleSchema,
  StudioArtifactSchema,
  StudioPipelineSchema,
  StudioProjectDetailSchema,
  StudioProjectSchema,
  StudioRunSchema,
  StudioRunSummarySchema,
  StudioSourceFactsSchema,
  studioPipelineStage,
  UpdateStudioProjectRequestSchema,
} from "../src";
import {
  at,
  contentItem,
  ids,
  studioArtifact,
  studioProject,
  studioReview,
  studioRun,
} from "./fixtures";

const SHA = "a".repeat(64);

describe("studio project contracts", () => {
  it("round-trip a project, a run, an artifact and a detail", () => {
    expect(StudioProjectSchema.parse(studioProject)).toEqual(studioProject);
    expect(StudioRunSchema.parse(studioRun)).toEqual(studioRun);
    expect(StudioArtifactSchema.parse(studioArtifact)).toEqual(studioArtifact);
    expect(StudioRunSummarySchema.parse(studioRun)).not.toHaveProperty("args");

    const detail = {
      project: studioProject,
      sources: [
        {
          id: ids.studioSource,
          studioProjectId: ids.studioProject,
          kind: "link",
          url: "https://www.instagram.com/reel/DAbc123/",
          platform: "instagram",
          assetId: null,
          itemId: null,
          kbEntryId: null,
          title: "@mildly.elsewhere",
          note: null,
          facts: { handle: "mildly.elsewhere", durationMs: 71_000, reviewed: false },
          createdAt: at,
        },
      ],
      runs: [studioRun],
      artifacts: [studioArtifact],
      notes: [
        {
          id: ids.entry,
          studioProjectId: ids.studioProject,
          title: "Hook options",
          bodyMd: "- Do you know…?",
          pinned: true,
          author: { kind: "agent", userId: ids.user, label: "Claude Code" },
          createdAt: at,
          updatedAt: at,
        },
      ],
      comments: [
        {
          id: ids.review,
          studioProjectId: ids.studioProject,
          target: { type: "stage", id: "research" },
          body: "The hook is the question.",
          author: { kind: "user", userId: ids.user, label: "Test User" },
          resolvedAt: null,
          createdAt: at,
        },
      ],
      reviews: [studioReview],
      items: [contentItem],
    };
    expect(StudioProjectDetailSchema.parse(detail)).toEqual(detail);
    expect(StudioArtifactDetailSchema.parse({ ...studioArtifact, text: "# Workflow" }).text).toBe(
      "# Workflow",
    );
  });

  it("hold exactly the ten stages, in order", () => {
    const pipeline = emptyStudioPipeline();
    expect(pipeline.map((stage) => stage.key)).toEqual([...PROGRESS_STEPS]);
    expect(StudioPipelineSchema.safeParse(pipeline).success).toBe(true);
    expect(StudioPipelineSchema.safeParse(pipeline.slice(1)).success).toBe(false);
    expect(StudioPipelineSchema.safeParse([...pipeline].reverse()).success).toBe(false);
    expect(
      StudioProjectSchema.safeParse({ ...studioProject, pipeline: pipeline.slice(0, 9) }).success,
    ).toBe(false);
  });

  it("derive the stage and health like an item's progress", () => {
    const pipeline = emptyStudioPipeline();
    expect(studioPipelineStage(pipeline)).toEqual({ stage: "idea", health: "idle" });

    pipeline[0] = { ...blankStudioStage("idea"), status: "done" };
    pipeline[1] = {
      ...blankStudioStage("research"),
      status: "active",
      skill: { name: "reverse-engineer-post", version: 5 },
    };
    expect(studioPipelineStage(pipeline)).toEqual({ stage: "research", health: "active" });

    const done = pipeline.map((stage) => ({ ...stage, status: "done" as const }));
    expect(studioPipelineStage(done)).toEqual({ stage: "published", health: "done" });
  });

  it("bound the source facts and drop unknown ones", () => {
    expect(StudioSourceFactsSchema.parse({ shots: 14, cmItem: "library/x", other: 1 })).toEqual({
      shots: 14,
      cmItem: "library/x",
    });
    expect(StudioSourceFactsSchema.safeParse({ shots: -1 }).success).toBe(false);
  });

  it("name artifact roles with dotted lowercase words", () => {
    for (const role of ["analysis.workflow", "decode.frames", "analysis.workflow-data", "notes"]) {
      expect(StudioArtifactRoleSchema.safeParse(role).success, role).toBe(true);
    }
    for (const role of ["Analysis", "analysis..workflow", ".x", "a b", "x".repeat(81)]) {
      expect(StudioArtifactRoleSchema.safeParse(role).success, role).toBe(false);
    }
  });
});

describe("studio requests", () => {
  it("create a project from an idea, a link, an upload or a skill", () => {
    expect(CreateStudioProjectRequestSchema.parse({ title: " Tunnels " })).toEqual({
      title: "Tunnels",
    });
    expect(
      CreateStudioProjectRequestSchema.parse({
        title: "Tunnels",
        skill: { name: "unfolded-explainer-reel" },
      }).skill,
    ).toEqual({ name: "unfolded-explainer-reel", version: null });
    expect(
      CreateStudioProjectRequestSchema.safeParse({
        title: "Tunnels",
        source: { assetId: ids.asset, title: "clip.mp4" },
      }).success,
    ).toBe(true);
    expect(CreateStudioProjectRequestSchema.safeParse({ title: "" }).success).toBe(false);
    expect(
      CreateStudioProjectRequestSchema.safeParse({ title: "x".repeat(STUDIO_LIMITS.title + 1) })
        .success,
    ).toBe(false);
    // A project starts from a link or an upload; items and references are added as sources.
    expect(
      CreateStudioProjectRequestSchema.safeParse({ title: "T", source: { itemId: ids.item } })
        .success,
    ).toBe(false);
  });

  it("take exactly one kind of source", () => {
    for (const source of [
      { url: "https://www.instagram.com/reel/DAbc123/" },
      { assetId: ids.asset, title: "clip.mp4" },
      { itemId: ids.item },
      { kbEntryId: ids.entry },
    ]) {
      expect(CreateStudioSourceRequestSchema.safeParse(source).success).toBe(true);
    }
    for (const source of [
      {},
      { url: "https://www.instagram.com/reel/DAbc123/", itemId: ids.item },
      { assetId: ids.asset },
      { url: "ftp://example.com/x" },
    ]) {
      expect(CreateStudioSourceRequestSchema.safeParse(source).success).toBe(false);
    }
  });

  it("update a project with at least one field and never archive it there", () => {
    expect(UpdateStudioProjectRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateStudioProjectRequestSchema.safeParse({ brief: null }).success).toBe(true);
    expect(UpdateStudioProjectRequestSchema.safeParse({ status: "done" }).success).toBe(true);
    expect(UpdateStudioProjectRequestSchema.safeParse({ status: "archived" }).success).toBe(false);
  });

  it("change each stage once", () => {
    expect(
      SetStudioPipelineRequestSchema.safeParse({
        stages: [
          { key: "research", status: "done", skill: { name: "reverse-engineer-post" } },
          { key: "script", skill: null, note: "Build Ladder" },
        ],
      }).success,
    ).toBe(true);
    expect(
      SetStudioPipelineRequestSchema.safeParse({
        stages: [{ key: "research" }, { key: "research" }],
      }).success,
    ).toBe(false);
    expect(SetStudioPipelineRequestSchema.safeParse({ stages: [] }).success).toBe(false);
    expect(SetStudioPipelineRequestSchema.safeParse({ stages: [{ key: "edit" }] }).success).toBe(
      false,
    );
  });

  it("aim a comment at the project, a stage or a row", () => {
    const ok = (target: unknown) =>
      CreateStudioCommentRequestSchema.safeParse({ target, body: "Looks right." }).success;
    expect(ok({ type: "project" })).toBe(true);
    expect(ok({ type: "project", id: ids.item })).toBe(false);
    expect(ok({ type: "stage", id: "research" })).toBe(true);
    expect(ok({ type: "stage", id: "editing" })).toBe(false);
    expect(ok({ type: "artifact", id: ids.studioArtifact })).toBe(true);
    expect(ok({ type: "run" })).toBe(false);
    expect(
      CreateStudioCommentRequestSchema.safeParse({
        target: { type: "project" },
        body: "x".repeat(STUDIO_LIMITS.comment + 1),
      }).success,
    ).toBe(false);
  });

  it("cap a project upload at the studio asset size", () => {
    const upload = { filename: "facts.png", mime: "image/png", bytes: 1_000, sha256: SHA };
    expect(CreateStudioArtifactUploadRequestSchema.safeParse(upload).success).toBe(true);
    expect(ASSET_KIND_MAX_BYTES.studio).toBe(500 * 1024 * 1024);
    expect(
      CreateStudioArtifactUploadRequestSchema.safeParse({
        ...upload,
        bytes: ASSET_KIND_MAX_BYTES.studio + 1,
      }).success,
    ).toBe(false);
    expect(
      CreateStudioArtifactUploadRequestSchema.safeParse({ ...upload, mime: "application/zip" })
        .success,
    ).toBe(false);
  });

  it("page projects by status, stage and sort", () => {
    expect(
      PageStudioProjectsQuerySchema.parse({
        page: "2",
        pageSize: "15",
        status: "all",
        stage: "checks",
        sort: "-updated",
      }),
    ).toEqual({ page: 2, pageSize: 15, status: "all", stage: "checks", sort: "-updated" });
    expect(PageStudioProjectsQuerySchema.safeParse({ status: "deleted" }).success).toBe(false);
  });

  it("declare every studio route as a session route", () => {
    const names = Object.keys(routes).filter((name) => name.startsWith("studio."));
    expect(names.length).toBe(37);
    for (const name of names) {
      expect(routes[name as keyof typeof routes].auth, name).toBe("session");
    }
  });
});
