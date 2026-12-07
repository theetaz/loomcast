import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpTools, STUDIO_LIMITS, studioTools } from "../src";
import { ids } from "./fixtures";

const SHA = "b".repeat(64);
const input = <N extends keyof typeof studioTools>(name: N) => studioTools[name].input;

describe("studio mcp tools", () => {
  it("are all served and bound to a workspace through their input, but the Macs' load", () => {
    for (const [name, tool] of Object.entries(studioTools)) {
      expect(mcpTools[name as keyof typeof mcpTools], name).toBe(tool);
      expect(tool.workspaceBinding, name).toBe(name === "device.capacity" ? "none" : "input");
      expect(() => z.toJSONSchema(tool.input, { io: "input" }), name).not.toThrow();
    }
  });

  it("keep outside runs, reviews and the chat to a project's own chat session among job tokens", () => {
    const policy = (value: string) =>
      Object.values(studioTools)
        .filter((tool) => tool.jobTokens === value)
        .map((tool) => tool.name);
    expect(policy("deny")).toEqual(["studio.send_to_library", "studio.post_message"]);
    expect(policy("project_chat")).toEqual([
      "studio.record_run",
      "studio.request_review",
      "studio.get_review",
      "studio.read_chat",
      "studio.set_plan",
      "studio.update_plan_step",
      "studio.get_plan",
      "studio.approve_from_chat",
    ]);
  });

  it("run only runnable tools, with their own arguments", () => {
    const run = input("studio.run_tool");
    const base = { studioProjectId: ids.studioProject, sourceId: ids.studioSource };
    expect(run.safeParse({ ...base, tool: "cm.analyze" }).success).toBe(true);
    expect(run.safeParse({ ...base, tool: "cm.analyze", args: { noOcr: true } }).success).toBe(
      true,
    );
    expect(run.safeParse({ ...base, tool: "cm.analyze", args: { deep: true } }).success).toBe(
      false,
    );
    expect(run.safeParse({ ...base, tool: "cm.post.schedule" }).success).toBe(false);
  });

  it("record any catalogue tool as an outside run", () => {
    const record = input("studio.record_run");
    const base = { studioProjectId: ids.studioProject, status: "succeeded" };
    expect(record.safeParse({ ...base, tool: "cm.voice.clone" }).success).toBe(true);
    expect(record.safeParse({ ...base, tool: "cm say" }).success).toBe(false);
    expect(record.safeParse({ ...base, tool: "CM.say" }).success).toBe(false);
  });

  it("add a source from a link or an asset, not both", () => {
    const add = input("studio.add_source");
    const base = { studioProjectId: ids.studioProject };
    expect(add.safeParse({ ...base, url: "https://youtu.be/abcdEFGHijk" }).success).toBe(true);
    expect(add.safeParse({ ...base, assetId: ids.asset, title: "clip.mp4" }).success).toBe(true);
    expect(add.safeParse(base).success).toBe(false);
    expect(
      add.safeParse({ ...base, url: "https://youtu.be/abcdEFGHijk", assetId: ids.asset }).success,
    ).toBe(false);
    expect(add.safeParse({ ...base, url: "https://example.com/video" }).success).toBe(false);
  });

  it("add an artifact as text or as an upload, within the caps", () => {
    const add = input("studio.add_artifact");
    const base = {
      studioProjectId: ids.studioProject,
      runId: ids.studioRun,
      kind: "document",
      role: "analysis.workflow",
      title: "Remake workflow",
    };
    const upload = { filename: "frame-001.jpg", mime: "image/jpeg", bytes: 1_000, sha256: SHA };
    expect(add.safeParse({ ...base, text: "# Workflow" }).success).toBe(true);
    expect(add.safeParse({ ...base, kind: "image", upload }).success).toBe(true);
    expect(add.safeParse(base).success).toBe(false);
    expect(add.safeParse({ ...base, text: "x", upload }).success).toBe(false);
    expect(
      add.safeParse({ ...base, text: "é".repeat(STUDIO_LIMITS.artifactText / 2 + 1) }).success,
    ).toBe(false);
    expect(
      add.safeParse({ ...base, upload: { ...upload, mime: "application/x-sh" } }).success,
    ).toBe(false);
  });

  it("bound the wait of studio.get_run", () => {
    const get = input("studio.get_run");
    expect(get.safeParse({ runId: ids.studioRun, waitSeconds: 50 }).success).toBe(true);
    expect(get.safeParse({ runId: ids.studioRun, waitSeconds: 51 }).success).toBe(false);
    expect(get.safeParse({ runId: ids.studioRun, waitSeconds: -1 }).success).toBe(false);
  });

  it("make projects idempotent by local path and update them with at least one field", () => {
    expect(
      input("studio.create_project").safeParse({
        workspaceId: "unfolded",
        title: "How a hole becomes a tunnel",
        sourceUrl: "https://www.instagram.com/reel/DAbc123/",
        localPath: "brands/unfolded/content/2026-12-01-tunnel",
      }).success,
    ).toBe(true);
    expect(
      input("studio.update_project").safeParse({ studioProjectId: ids.studioProject }).success,
    ).toBe(false);
    expect(
      input("studio.update_project").safeParse({
        studioProjectId: ids.studioProject,
        status: "archived",
      }).success,
    ).toBe(true);
  });
});
