import { describe, expect, it } from "vitest";
import { catalogTools, mcpTools, STUDIO_LIMITS, studioTools } from "../src";
import { at, devicesCapacity, ids, skillDraft, studioRun } from "./fixtures";

describe("phase 2 studio mcp tools", () => {
  it("chain the eye review and make run_tool safe to send twice", () => {
    const run = studioTools["studio.run_tool"].input;
    const base = { studioProjectId: ids.studioProject, sourceId: ids.studioSource };
    expect(
      run.safeParse({
        ...base,
        tool: "cm.analyze",
        clientRequestId: ids.message,
        followUps: ["review"],
      }).success,
    ).toBe(true);
    expect(run.safeParse({ ...base, tool: "cm.decode", followUps: ["review"] }).success).toBe(
      false,
    );
    const output = studioTools["studio.run_tool"].output;
    expect(output.parse({ run: studioRun })).toEqual({ run: studioRun, reused: false });
    expect(output.parse({ run: studioRun, reused: true }).reused).toBe(true);
  });

  it("review an analysis run and run a stage's skill", () => {
    expect(studioTools["studio.review_run"].input.parse({ runId: ids.studioRun })).toEqual({
      runId: ids.studioRun,
    });
    const skill = studioTools["studio.run_skill"].input;
    const request = {
      studioProjectId: ids.studioProject,
      stage: "script",
      skill: { name: "build-ladder", version: 7 },
      instruction: "Make the hook a question.",
    };
    expect(skill.parse(request)).toEqual(request);
    expect(skill.safeParse({ ...request, purpose: "stage" }).success).toBe(true);
    expect(
      skill.safeParse({ ...request, instruction: "x".repeat(STUDIO_LIMITS.instruction + 1) })
        .success,
    ).toBe(false);
    expect(skill.safeParse({ ...request, stage: "launch" }).success).toBe(false);
  });

  it("send an artifact to the library without scheduling, for people's tokens only", () => {
    const tool = studioTools["studio.send_to_library"];
    expect([tool.scope, tool.jobTokens]).toEqual(["mcp:write", "deny"]);
    expect(
      tool.input.parse({ artifactId: ids.studioArtifact, format: "reel", title: "Tunnel" }),
    ).toEqual({ artifactId: ids.studioArtifact, format: "reel", title: "Tunnel" });
    expect(tool.input.shape).not.toHaveProperty("scheduledAt");
    expect(tool.input.shape).not.toHaveProperty("channelIds");
  });

  it("read the Macs' load as the REST route answers it", () => {
    const tool = studioTools["device.capacity"];
    expect([tool.scope, tool.jobTokens, tool.workspaceBinding]).toEqual([
      "mcp:read",
      "allow",
      "none",
    ]);
    expect(tool.output.parse(devicesCapacity)).toEqual(devicesCapacity);
  });
});

describe("skill draft mcp tools", () => {
  it("let agents draft, read and save, and only the owner's admin token publish", () => {
    const access = Object.fromEntries(
      [
        "skill.create_draft",
        "skill.get_draft",
        "skill.list_drafts",
        "skill.save_draft",
        "skill.publish_draft",
      ].map((name) => {
        const tool = catalogTools[name as keyof typeof catalogTools];
        expect(mcpTools[name as keyof typeof mcpTools], name).toBe(tool);
        return [name, [tool.scope, tool.jobTokens, tool.workspaceBinding]];
      }),
    );
    expect(access).toEqual({
      "skill.create_draft": ["mcp:write", "allow", "input"],
      "skill.get_draft": ["mcp:read", "allow", "input"],
      "skill.list_drafts": ["mcp:read", "allow", "input"],
      "skill.save_draft": ["mcp:write", "allow", "input"],
      "skill.publish_draft": ["mcp:admin", "deny", "input"],
    });
  });

  it("draft from a project's artifacts with a valid name", () => {
    const create = catalogTools["skill.create_draft"].input;
    const request = {
      studioProjectId: ids.studioProject,
      name: "unfolded-hole-ladder-style",
      makes: "script",
      sourceArtifactIds: [ids.studioArtifact],
    };
    expect(create.parse(request)).toEqual(request);
    expect(create.safeParse({ ...request, name: "Hole Ladder" }).success).toBe(false);
    expect(create.safeParse({ ...request, sourceArtifactIds: [] }).success).toBe(false);
    expect(create.safeParse({ ...request, makes: "audio" }).success).toBe(false);
    expect(
      catalogTools["skill.create_draft"].output.parse({ draft: skillDraft, run: studioRun }),
    ).toEqual({ draft: skillDraft, run: studioRun });
  });

  it("save valid files and answer the checks", () => {
    const save = catalogTools["skill.save_draft"].input;
    const files = [{ path: "SKILL.md", content: "# Style\n" }];
    expect(save.parse({ draftId: ids.skillDraft, files, expectedUpdatedAt: at })).toEqual({
      draftId: ids.skillDraft,
      files,
      expectedUpdatedAt: at,
    });
    expect(save.safeParse({ draftId: ids.skillDraft, files: [] }).success).toBe(false);
    expect(
      save.safeParse({ draftId: ids.skillDraft, files: [{ path: "../x", content: "" }] }).success,
    ).toBe(false);
    const checks = [{ id: "manifest", level: "ok", message: "skill.json is valid" }];
    expect(
      catalogTools["skill.get_draft"].output.parse({
        draft: skillDraft,
        untrusted: true,
        checks,
        canPublish: true,
      }),
    ).toMatchObject({ untrusted: true, canPublish: true });
  });
});
