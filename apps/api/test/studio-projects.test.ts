import { createHash, randomUUID } from "node:crypto";
import {
  type OffsetPage,
  type SkillFile,
  type StudioProject,
  type StudioProjectDetail,
  skillChecksumInput,
} from "@loomcast/contracts";
import { skills, skillVersions, studioComments, studioRuns } from "@loomcast/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  LINK,
  type PipelineHarness,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

async function publishSkill(name: string, meta: Record<string, unknown>) {
  const skillId = randomUUID();
  const versionId = randomUUID();
  const files: SkillFile[] = [{ path: "SKILL.md", content: `# ${name}\n` }];
  const checksum = createHash("sha256").update(skillChecksumInput(files), "utf8").digest("hex");
  await h.db.transaction(async (tx) => {
    await tx
      .insert(skills)
      .values({ id: skillId, name, kind: "recipe", currentVersionId: versionId, meta });
    await tx.insert(skillVersions).values({ id: versionId, skillId, version: 1, files, checksum });
  });
}

function page(id: string, query = "") {
  return call(h, "GET", `/api/workspaces/${id}/studio/projects${query}`);
}

describe("studio projects", () => {
  it("creates a project with ten pending stages, and with a first source", async () => {
    const plain = await createProject(h, workspaceId, { brief: "Build Ladder on tunnels." });
    expect(plain).toMatchObject({
      workspaceId,
      status: "active",
      brief: "Build Ladder on tunnels.",
      stage: "idea",
      health: "idle",
      itemIds: [],
      format: null,
      cover: null,
      activeRun: null,
      createdVia: "ui",
      createdBy: h.userId,
    });
    expect(plain.pipeline.map((stage) => [stage.status, stage.statusSource])).toEqual(
      Array(10).fill(["pending", "manual"]),
    );

    const withSource = await createProject(h, workspaceId, {
      title: "From a link",
      source: { url: "https://instagram.com/reel/DAbcTunnel1/?igsh=abc" },
    });
    expect(withSource.counts.sources).toBe(1);
    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${withSource.id}`),
    );
    expect(detail.sources).toMatchObject([
      { kind: "link", url: LINK.replace("www.", ""), platform: "instagram" },
    ]);
    expect(detail.runs).toEqual([]);
  });

  it("refuses an unknown or archived workspace, a foreign series and a bad link", async () => {
    expect(
      (await call(h, "POST", `/api/workspaces/${randomUUID()}/studio/projects`, { title: "x" }))
        .status,
    ).toBe(404);
    const archived = await insertWorkspace(h, "archived");
    expect(
      (await call(h, "POST", `/api/workspaces/${archived}/studio/projects`, { title: "x" })).status,
    ).toBe(409);
    const other = await insertWorkspace(h);
    const format = await json<{ id: string }>(
      await call(h, "POST", `/api/workspaces/${other}/formats`, { name: "Other" }),
    );
    const foreign = await json<{ id: string }>(
      await call(h, "POST", `/api/workspaces/${other}/series`, {
        name: "Other",
        formatId: format.id,
      }),
    );
    const refused = await call(h, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
      title: "x",
      seriesId: foreign.id,
    });
    expect(refused.status).toBe(400);
    const badLink = await call(h, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
      title: "x",
      source: { url: "https://vimeo.com/1" },
    });
    expect(badLink.status).toBe(400);
  });

  it("fills a skill's declared stages and keeps it as the recipe", async () => {
    await publishSkill("tunnel-explainer-reel", { stages: ["research", "script", "voice"] });
    const project = await createProject(h, workspaceId, {
      title: "With a recipe",
      skill: { name: "tunnel-explainer-reel" },
    });
    expect(project.recipe).toEqual({ name: "tunnel-explainer-reel", version: null });
    expect(
      project.pipeline.filter((stage) => stage.skill !== null).map((stage) => stage.key),
    ).toEqual(["research", "script", "voice"]);
    const unknown = await call(h, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
      title: "x",
      skill: { name: "no-such-skill" },
    });
    expect(unknown.status).toBe(400);
  });

  it("pages by search, status and stage with totals", async () => {
    const ws = await insertWorkspace(h);
    const names = ["Alpha tunnels", "Beta bridges", "Gamma tunnels", "Delta dams"];
    const created: StudioProject[] = [];
    for (const title of names) created.push(await createProject(h, ws, { title }));
    const [alpha, beta, gamma] = created;
    await call(h, "PATCH", `/api/studio/projects/${beta?.id}`, { status: "done" });
    await call(h, "POST", `/api/studio/projects/${gamma?.id}/archive`);

    const active = await json<OffsetPage<StudioProject>>(await page(ws, "?sort=title"));
    expect(active.items.map((project) => project.title)).toEqual(["Alpha tunnels", "Delta dams"]);
    expect(active.total).toBe(2);

    const all = await json<OffsetPage<StudioProject>>(
      await page(ws, "?status=all&q=tunnel&sort=title"),
    );
    expect(all.items.map((project) => project.title)).toEqual(["Alpha tunnels", "Gamma tunnels"]);

    const done = await json<OffsetPage<StudioProject>>(await page(ws, "?status=done"));
    expect(done.items.map((project) => project.id)).toEqual([beta?.id]);

    const paged = await json<OffsetPage<StudioProject>>(
      await page(ws, "?status=all&pageSize=3&page=2&sort=title"),
    );
    expect(paged).toMatchObject({ total: 4, page: 2, pageSize: 3, pageCount: 2 });
    expect(paged.items.map((project) => project.title)).toEqual(["Gamma tunnels"]);

    const idea = await json<OffsetPage<StudioProject>>(await page(ws, "?stage=idea&status=all"));
    expect(idea.total).toBe(4);
    const research = await json<OffsetPage<StudioProject>>(await page(ws, "?stage=research"));
    expect(research.total).toBe(0);
    expect(alpha?.title).toBe("Alpha tunnels");

    expect((await page(randomUUID())).status).toBe(404);
    expect((await page(ws, "?status=deleted")).status).toBe(400);
  });

  it("updates, archives and restores, and keeps an archived project read-only", async () => {
    const project = await createProject(h, workspaceId, { title: "Before" });
    const updated = await json<StudioProject>(
      await call(h, "PATCH", `/api/studio/projects/${project.id}`, {
        title: "After",
        brief: "New brief",
        status: "done",
      }),
    );
    expect(updated).toMatchObject({ title: "After", brief: "New brief", status: "done" });
    expect(updated.updatedAt >= project.updatedAt).toBe(true);

    const archived = await json<StudioProject>(
      await call(h, "POST", `/api/studio/projects/${project.id}/archive`),
    );
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).not.toBeNull();
    const refused = await call(h, "PATCH", `/api/studio/projects/${project.id}`, { title: "x" });
    expect(refused.status).toBe(409);
    expect((await call(h, "POST", `/api/studio/projects/${project.id}/archive`)).status).toBe(200);

    const restored = await json<StudioProject>(
      await call(h, "POST", `/api/studio/projects/${project.id}/restore`),
    );
    expect(restored).toMatchObject({ status: "active", archivedAt: null });
  });

  it("answers 404 for an unknown project", async () => {
    expect((await call(h, "GET", `/api/studio/projects/${randomUUID()}`)).status).toBe(404);
    expect((await call(h, "GET", "/api/studio/projects/not-an-id")).status).toBe(404);
    expect(
      (await call(h, "PATCH", `/api/studio/projects/${randomUUID()}`, { title: "x" })).status,
    ).toBe(404);
  });

  it("counts sources, runs and open comments and shows the newest active run", async () => {
    const project = await createProject(h, workspaceId, {
      title: "Counted",
      source: { url: "https://youtu.be/abcdEFGHijk" },
    });
    const base = {
      studioProjectId: project.id,
      workspaceId,
      tool: "cm.analyze",
      executor: "agent" as const,
      requestedVia: "ui" as const,
    };
    await h.db.insert(studioRuns).values({ ...base, status: "succeeded" });
    const [running] = await h.db
      .insert(studioRuns)
      .values({
        ...base,
        tool: "cm.decode",
        status: "running",
        progress: { phase: "frames", fraction: 0.5 },
      })
      .returning();
    await h.db
      .insert(studioComments)
      .values({ studioProjectId: project.id, targetType: "project", body: "Open" });
    await h.db.insert(studioComments).values({
      studioProjectId: project.id,
      targetType: "project",
      body: "Done",
      resolvedAt: new Date(),
    });
    const detail = await json<StudioProjectDetail>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(detail.project.counts).toEqual({
      sources: 1,
      runs: 2,
      activeRuns: 1,
      artifacts: 0,
      notes: 0,
      openComments: 1,
    });
    expect(detail.project.activeRun).toMatchObject({
      id: running?.id,
      tool: "cm.decode",
      toolLabel: "Decode",
      status: "running",
      progress: { phase: "frames", fraction: 0.5 },
    });
    expect(detail.runs.map((run) => run.tool)).toEqual(["cm.decode", "cm.analyze"]);
    expect(detail.comments.map((comment) => comment.body)).toEqual(["Open", "Done"]);
  });
});
