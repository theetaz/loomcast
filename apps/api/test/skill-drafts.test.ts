import { randomUUID } from "node:crypto";
import type { SkillDraft, SkillDraftChecks, SkillFile } from "@loomcast/contracts";
import {
  apiTokens,
  jobs,
  studioArtifacts,
  studioRuns,
  toolCatalogs,
  workspaces,
} from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { skillDraftsServiceFor } from "../src/modules/skill-drafts";
import type { StudioActor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  type PipelineHarness,
  publishTestSkill,
  studioOf,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;
let slug: string;

const SOURCE_LINE =
  "If you dig a hole sideways in soft ground you have a cave and the roof falls in";

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
  const [workspace] = await h.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  slug = workspace?.slug ?? "";
  await publishTestSkill(h, "skill-author", { produces: { type: "setup", label: "Skill" } });
  await publishTestSkill(h, "taken-elsewhere", {});
  await h.db.insert(toolCatalogs).values({
    source: "content-machine",
    version: "0.20.0",
    checksum: "a".repeat(64),
    // Only the ids matter to the checks.
    catalog: { tools: [{ id: "cm.say" }, { id: "cm.analyze" }] } as never,
  });
});

afterAll(async () => {
  await h?.close();
});

function files(
  name: string,
  extra: { tools?: string[]; skillMd?: string; more?: SkillFile[] } = {},
) {
  return [
    {
      path: "SKILL.md",
      content:
        extra.skillMd ??
        `---\nname: ${name}\ndescription: A ladder.\n---\n\n# ${name}\nHook first.\n`,
    },
    {
      path: "skill.json",
      content: JSON.stringify({
        name,
        kind: "skill",
        description: "A Build Ladder script.",
        produces: { type: "script", label: "Script" },
        tools: extra.tools ?? ["cm.say"],
      }),
    },
    ...(extra.more ?? []),
  ];
}

/** A project with an analysis whose text is third-party. */
async function projectWithAnalysis() {
  const project = await createProject(h, workspaceId);
  const [artifact] = await h.db
    .insert(studioArtifacts)
    .values({
      studioProjectId: project.id,
      workspaceId,
      kind: "document",
      role: "analysis.script",
      title: "SCRIPT.md",
      text: `[0:03] ${SOURCE_LINE}.`,
      origin: "run",
    })
    .returning();
  if (artifact === undefined) throw new Error("not inserted");
  return { project, artifactId: artifact.id };
}

/** Ends the skill runs earlier tests left queued, so the workspace's cap of three does not bite. */
async function clearSkillRuns() {
  await h.db
    .update(studioRuns)
    .set({ status: "cancelled", finishedAt: new Date() })
    .where(and(eq(studioRuns.kind, "skill"), eq(studioRuns.status, "queued")));
}

async function createDraft(name: string) {
  await clearSkillRuns();
  const { project, artifactId } = await projectWithAnalysis();
  const response = await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
    name,
    studioProjectId: project.id,
    makes: "script",
    sourceArtifactIds: [artifactId],
    instruction: "Keep the hook a question.",
  });
  expect(response.status).toBe(201);
  return { draft: await json<SkillDraft>(response), project, artifactId };
}

/** Ends the draft's author run as succeeded, as its job's hooks do. */
async function authorDone(draft: SkillDraft) {
  const service = skillDraftsServiceFor(h.deps);
  await h.db.transaction(async (tx) => {
    const [run] = await tx
      .update(studioRuns)
      .set({ status: "succeeded", finishedAt: new Date() })
      .where(eq(studioRuns.id, draft.runId ?? ""))
      .returning();
    if (run !== undefined) await service.runEnded(tx, run);
  });
  return json<SkillDraft>(await call(h, "GET", `/api/skill-drafts/${draft.id}`));
}

async function jobTokenOf(jobId: string): Promise<StudioActor> {
  const [token] = await h.db
    .insert(apiTokens)
    .values({
      userId: h.userId,
      kind: "job",
      name: "job token",
      tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      prefix: randomUUID().slice(0, 8),
      scopes: ["mcp:read", "mcp:write"],
      workspaceId,
      jobId,
    })
    .returning();
  if (token === undefined) throw new Error("token was not inserted");
  return { kind: "token", tokenId: token.id, userId: h.userId, jobId };
}

describe("skill drafts", () => {
  it("drafts from a project's analysis with an author run", async () => {
    const { draft, project, artifactId } = await createDraft(`${slug}-hole-ladder-style`);
    expect(draft).toMatchObject({
      workspaceId,
      studioProjectId: project.id,
      name: `${slug}-hole-ladder-style`,
      kind: "skill",
      files: [],
      status: "drafting",
      sourceArtifactIds: [artifactId],
      basedOn: null,
      publishedSkill: null,
      createdBy: { kind: "user", userId: h.userId },
    });
    const detail = await studioOf(h).runs.get(draft.runId ?? "");
    expect(detail?.run).toMatchObject({
      kind: "skill",
      skill: { name: "skill-author", version: 1 },
      args: { purpose: "skill_draft", contextArtifactIds: [artifactId] },
    });
    const [job] = await h.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, detail?.run.jobId ?? ""));
    expect(job?.payload).toMatchObject({
      purpose: "skill_draft",
      draftId: draft.id,
      skill: { name: "skill-author" },
    });
    expect(String((job?.payload as { instruction?: string } | undefined)?.instruction)).toContain(
      "Keep the hook a question.",
    );
    const list = await json<{ items: { id: string; fileCount: number }[] }>(
      await call(h, "GET", `/api/workspaces/${workspaceId}/skill-drafts`),
    );
    expect(list.items.find((item) => item.id === draft.id)).toMatchObject({ fileCount: 0 });
  });

  it("lets only its own author run save it, then becomes ready", async () => {
    const { draft } = await createDraft(`${slug}-gears-style`);
    const service = skillDraftsServiceFor(h.deps);
    const run = await studioOf(h).runs.get(draft.runId ?? "");
    const author = await jobTokenOf(run?.run.jobId ?? "");
    const [otherJob] = await h.db
      .insert(jobs)
      .values({ type: "studio.run_skill", workspaceId, payload: {}, createdBy: h.userId })
      .returning();
    const stranger = await jobTokenOf(otherJob?.id ?? "");
    const name = `${slug}-gears-style`;
    await expect(service.save(draft.id, { files: files(name) }, stranger)).rejects.toMatchObject({
      status: 403,
    });
    const saved = await service.save(draft.id, { files: files(name) }, author);
    expect(saved).toMatchObject({ status: "drafting", files: files(name) });
    const ready = await authorDone(saved);
    expect(ready.status).toBe("ready");
    // Once the run ended its token cannot save any more.
    await expect(service.save(draft.id, { files: files(name) }, author)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("saves a person's edit with the time it was read, and refuses a stale or invalid one", async () => {
    const name = `${slug}-saw-style`;
    const { draft } = await createDraft(name);
    const ready = await authorDone(draft);
    const edit = (body: Record<string, unknown>) =>
      call(h, "PATCH", `/api/skill-drafts/${draft.id}`, body);
    const saved = await edit({ expectedUpdatedAt: ready.updatedAt, files: files(name) });
    expect(saved.status).toBe(200);
    const after = await json<SkillDraft>(saved);
    expect(after.files).toEqual(files(name));
    const stale = await edit({ expectedUpdatedAt: ready.updatedAt, files: files(name) });
    expect(stale.status).toBe(409);
    const bad = await edit({
      expectedUpdatedAt: after.updatedAt,
      files: [...files(name).slice(0, 1), { path: "skill.json", content: "{ not json" }],
    });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("invalid_manifest");
  });

  it("keeps one live draft per name and the published names of other workspaces", async () => {
    const name = `${slug}-drill-style`;
    await createDraft(name);
    const { project, artifactId } = await projectWithAnalysis();
    const again = await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
      name,
      studioProjectId: project.id,
      makes: "script",
      sourceArtifactIds: [artifactId],
    });
    expect(again.status).toBe(409);
    const taken = await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
      name: "taken-elsewhere",
      studioProjectId: project.id,
      makes: "script",
      sourceArtifactIds: [artifactId],
    });
    expect(taken.status).toBe(400);
    // Another project's artifacts cannot be learned from.
    const other = await createProject(h, workspaceId);
    const foreign = await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
      name: `${slug}-other-style`,
      studioProjectId: other.id,
      makes: "script",
      sourceArtifactIds: [artifactId],
    });
    expect(foreign.status).toBe(400);
  });

  it("checks the files, the tools, the samples and the words of the source", async () => {
    const name = `${slug}-crane-style`;
    const { draft } = await createDraft(name);
    const ready = await authorDone(draft);
    const service = skillDraftsServiceFor(h.deps);
    await service.update(
      draft.id,
      {
        expectedUpdatedAt: ready.updatedAt,
        files: files(name, {
          tools: ["cm.say", "cm.teleport", "blender"],
          skillMd: `# No front matter\n\nSay: ${SOURCE_LINE.toLowerCase()}!\n`,
        }),
      },
      studioUser(h),
    );
    const { checks, canPublish } = await json<SkillDraftChecks>(
      await call(h, "GET", `/api/skill-drafts/${draft.id}/checks`),
    );
    const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
    expect(canPublish).toBe(false);
    expect(byId.manifest?.level).toBe("ok");
    expect(byId.skill_md?.level).toBe("error");
    expect(byId.name?.level).toBe("ok");
    expect(byId.tools).toMatchObject({
      level: "error",
      message: expect.stringContaining("cm.teleport"),
    });
    expect(byId.samples?.level).toBe("ok");
    expect(byId.source_match).toMatchObject({
      level: "warning",
      lines: [{ path: "SKILL.md", line: 3 }],
    });

    const fixed = await service.save(draft.id, { files: files(name) }, studioUser(h));
    const good = await service.checks(fixed.id);
    expect(good.canPublish).toBe(true);
    expect(good.checks.map((check) => check.level)).toEqual(Array(7).fill("ok"));
  });

  it("revises with another author run, and discards a draft and its run", async () => {
    const name = `${slug}-lathe-style`;
    const { draft } = await createDraft(name);
    expect(
      (await call(h, "POST", `/api/skill-drafts/${draft.id}/revise`, { instruction: "x" })).status,
    ).toBe(409);
    const ready = await authorDone(draft);
    const revised = await call(h, "POST", `/api/skill-drafts/${draft.id}/revise`, {
      instruction: "Shorter rungs.",
    });
    expect(revised.status).toBe(200);
    const again = await json<SkillDraft>(revised);
    expect(again).toMatchObject({ status: "drafting" });
    expect(again.runId).not.toBe(ready.runId);
    expect((await call(h, "DELETE", `/api/skill-drafts/${draft.id}`)).status).toBe(204);
    const discarded = await json<SkillDraft>(await call(h, "GET", `/api/skill-drafts/${draft.id}`));
    expect(discarded.status).toBe("discarded");
    // Its name is free again.
    await createDraft(name);
  });

  it("fails when its author run fails, and can be tried again", async () => {
    const { draft } = await createDraft(`${slug}-kiln-style`);
    const service = skillDraftsServiceFor(h.deps);
    await h.db.transaction(async (tx) => {
      const [run] = await tx
        .update(studioRuns)
        .set({ status: "failed", finishedAt: new Date() })
        .where(eq(studioRuns.id, draft.runId ?? ""))
        .returning();
      if (run !== undefined) await service.runEnded(tx, run);
    });
    expect((await service.get(draft.id))?.status).toBe("failed");
    const { draft: again, run } = await service.revise(draft.id, "Try again.", studioUser(h));
    expect(again.status).toBe("drafting");
    expect(run?.id).toBe(again.runId);
  });

  it("fails when its author run is cancelled, as the drafts page's Cancel does", async () => {
    const { draft } = await createDraft(`${slug}-forge-style`);
    const response = await call(h, "POST", `/api/studio/runs/${draft.runId}/cancel`);
    expect(response.status).toBe(200);
    // The queued job ends at once; its hooks end the run, then settle the draft.
    await vi.waitFor(async () => {
      const read = await json<SkillDraft>(await call(h, "GET", `/api/skill-drafts/${draft.id}`));
      expect(read).toMatchObject({ status: "failed", runId: draft.runId });
    });
    expect((await studioOf(h).runs.get(draft.runId ?? ""))?.run.status).toBe("cancelled");
  });

  it("forks a published skill into a ready draft", async () => {
    await publishTestSkill(h, `${slug}-fork-base`, {}, files(`${slug}-fork-base`));
    const response = await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
      name: `${slug}-fork-base`,
      basedOn: { name: `${slug}-fork-base` },
    });
    expect(response.status).toBe(201);
    expect(await json<SkillDraft>(response)).toMatchObject({
      status: "ready",
      basedOn: { name: `${slug}-fork-base`, version: 1 },
      files: files(`${slug}-fork-base`),
      runId: null,
    });
  });
});
