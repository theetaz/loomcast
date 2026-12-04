import {
  assets,
  jobs,
  researchAccounts,
  researchPostIntel,
  researchVideos,
  studioArtifacts,
  studioRuns,
  studioSources,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import { createLogger } from "../src/lib/logger";
import { createToolRunHooks } from "../src/modules/jobs/handlers/tool-run";
import type { JobTypeHooks } from "../src/modules/jobs/hooks";
import { createRunExecutor } from "../src/modules/studio/executor";
import { createStudioService, type StudioService } from "../src/modules/studio/service";
import { intelFor, type ResearchHarness, researchHarness, tiktokListing } from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;
let studio: StudioService;
let hooks: JobTypeHooks;
let posts = 0;
/** The post the first analysis stored, with intel and a sprite. */
let analysed = { videoId: "", spriteId: "" };

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db);
  const logger = createLogger({ level: "silent" });
  const deps = { db: testDb.db, bus: h.bus, clock: h.clock, logger, assets: h.deps.assets };
  studio = createStudioService({
    ...deps,
    runExecutor: createRunExecutor({ ...deps, jobs: h.deps.jobs }),
  });
  hooks = createToolRunHooks({ ...deps, research: () => h.research });
});

afterAll(async () => {
  await testDb.drop();
});

/** A project on a TikTok post, with a `cm.analyze` run on it. */
async function analysis(handle: string) {
  posts += 1;
  const externalId = `74${String(posts).padStart(17, "0")}`;
  const url = `https://www.tiktok.com/@${handle}/video/${externalId}`;
  const { project, sourceId } = await studio.projects.create(
    h.workspaceId,
    { title: "How a hole becomes a tunnel", source: { url } },
    h.actor,
  );
  if (sourceId === null) throw new Error("no source");
  const { run } = await studio.runs.start(
    { studioProjectId: project.id, tool: "cm.analyze", sourceId },
    h.actor,
  );
  return { project, sourceId, run, url, externalId };
}

async function addText(runId: string, studioProjectId: string, role: string, text: string) {
  await testDb.db.insert(studioArtifacts).values({
    studioProjectId,
    workspaceId: h.workspaceId,
    runId,
    kind: "data",
    role,
    title: role,
    text,
    origin: "run",
  });
}

/** The keyframe sprite an analysis uploads, as a ready studio asset. */
async function addSprite(runId: string, studioProjectId: string, sha = "a".repeat(64)) {
  const [asset] = await testDb.db
    .insert(assets)
    .values({
      workspaceId: h.workspaceId,
      kind: "studio",
      status: "ready",
      bucket: "loomcast-media",
      storageKey: `studio/${h.workspaceId}/${sha}.webp`,
      filename: "keyframes.webp",
      mime: "image/webp",
      bytes: 120_000,
      sha256: sha,
    })
    .returning({ id: assets.id });
  const assetId = asset?.id ?? "";
  await testDb.db.insert(studioArtifacts).values({
    studioProjectId,
    workspaceId: h.workspaceId,
    runId,
    kind: "image",
    role: "analysis.keyframes",
    title: "keyframes.webp",
    assetId,
    origin: "run",
  });
  return assetId;
}

/** Ends the run's job well, as the agent's job.complete would. */
async function succeed(jobId: string | null) {
  const [job] = await testDb.db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId ?? ""));
  if (job === undefined) throw new Error("no job");
  await transaction(
    testDb.db,
    (tx) =>
      hooks.onSucceeded?.(tx, job, {
        summary: "cm analyze finished: 3 shots.",
        data: { shots: 3 },
        artifactIds: [],
        cmVersion: "0.21.0",
      }) ?? Promise.resolve(),
  );
}

async function runRow(id: string) {
  const [row] = await testDb.db.select().from(studioRuns).where(eq(studioRuns.id, id));
  if (row === undefined) throw new Error("no run");
  return row;
}

describe("studio analyses as research", () => {
  it("store an analysis's intel with its post, a suggested page and the sprite", async () => {
    const { project, sourceId, run, url, externalId } = await analysis("studio.page");
    await addText(
      run.id,
      project.id,
      "analysis.intel",
      JSON.stringify(
        intelFor(
          { platform: "tiktok", externalId, url },
          { source: { platform: "tiktok", url, externalId, handle: "Studio.Page" } },
        ),
      ),
    );
    const spriteId = await addSprite(run.id, project.id);
    await succeed(run.jobId);

    const stored = await runRow(run.id);
    expect(stored.status).toBe("succeeded");
    expect(stored.data.warnings).toBeUndefined();
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(and(eq(researchVideos.workspaceId, h.workspaceId), eq(researchVideos.url, url)));
    expect(post).toMatchObject({ externalId, extractStatus: "done", source: "agent" });
    const [page] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, post?.accountId ?? ""));
    expect(page).toMatchObject({
      handle: "studio.page",
      status: "suggested",
      source: "discovered",
      nextRefreshAt: null,
    });
    const [intel] = await testDb.db
      .select()
      .from(researchPostIntel)
      .where(eq(researchPostIntel.videoId, post?.id ?? ""));
    expect(intel).toMatchObject({ studioRunId: run.id, depth: "full" });
    const [sprite] = await testDb.db
      .select()
      .from(assets)
      .where(eq(assets.id, intel?.spriteAssetId ?? ""));
    const [original] = await testDb.db.select().from(assets).where(eq(assets.id, spriteId));
    expect(sprite).toMatchObject({
      kind: "research_frame",
      status: "ready",
      storageKey: original?.storageKey,
    });
    const [source] = await testDb.db
      .select()
      .from(studioSources)
      .where(eq(studioSources.id, sourceId));
    expect(source?.researchVideoId).toBe(post?.id);
    // The post page reads it like an extraction.
    analysed = { videoId: post?.id ?? "", spriteId };
    const detail = await h.research.posts.get(post?.id ?? "");
    expect(detail?.intel?.studioRunId).toBe(run.id);
  });

  it("file an analysis under a page the workspace already follows", async () => {
    const followed = await h.research.pages.add(
      h.workspaceId,
      { input: "@followed.page", platform: "tiktok" },
      h.actor,
    );
    const { project, run, url, externalId } = await analysis("followed.page");
    await addText(
      run.id,
      project.id,
      "analysis.intel",
      JSON.stringify(intelFor({ platform: "tiktok", externalId, url })),
    );
    await succeed(run.jobId);
    const [post] = await testDb.db.select().from(researchVideos).where(eq(researchVideos.url, url));
    expect(post?.accountId).toBe(followed?.page.id);
    const [page] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, followed?.page.id ?? ""));
    expect(page?.status).toBe("active");
  });

  it("warn about an intel that does not parse, and still succeed the run", async () => {
    const { project, run, url } = await analysis("broken.intel");
    await addText(run.id, project.id, "analysis.intel", JSON.stringify({ intelVersion: 1 }));
    await succeed(run.jobId);
    const stored = await runRow(run.id);
    expect(stored.status).toBe("succeeded");
    expect(stored.data.warnings).toEqual([expect.objectContaining({ code: "intel_invalid" })]);
    expect(
      await testDb.db.select().from(researchVideos).where(eq(researchVideos.url, url)),
    ).toEqual([]);
  });

  it("store nothing for an analysis without intel", async () => {
    const { run, url } = await analysis("no.intel");
    await succeed(run.jobId);
    const stored = await runRow(run.id);
    expect(stored.status).toBe("succeeded");
    expect(stored.data.warnings).toBeUndefined();
    expect(
      await testDb.db.select().from(researchVideos).where(eq(researchVideos.url, url)),
    ).toEqual([]);
  });
});

describe("starting a project from a research post", () => {
  it("make a project with the post as its source, its breakdown and its sprite", async () => {
    const clientRequestId = "6f9d8c1e-3b2a-4c5d-9e8f-7a6b5c4d3e2f";
    const made = await h.research.posts.toProject(analysed.videoId, { clientRequestId }, h.actor);
    expect(made?.reused).toBe(false);
    expect(made?.project).toMatchObject({
      workspaceId: h.workspaceId,
      title: "Post in the style of @studio.page",
    });
    const projectId = made?.project.id ?? "";
    const [source] = await testDb.db
      .select()
      .from(studioSources)
      .where(eq(studioSources.studioProjectId, projectId));
    expect(source).toMatchObject({ kind: "link", researchVideoId: analysed.videoId });
    const artifacts = await testDb.db
      .select()
      .from(studioArtifacts)
      .where(eq(studioArtifacts.studioProjectId, projectId));
    const breakdown = artifacts.find((a) => a.role === "research.breakdown");
    expect(breakdown).toMatchObject({ kind: "document", title: "Research breakdown" });
    expect(breakdown?.text).toContain("## Hook");
    expect(breakdown?.text).toContain("If you dig a hole sideways");
    expect(breakdown?.text).toContain("## Shots");
    const sprite = artifacts.find((a) => a.role === "research.keyframes");
    const [image] = await testDb.db
      .select()
      .from(assets)
      .where(eq(assets.id, sprite?.assetId ?? ""));
    const [original] = await testDb.db
      .select()
      .from(assets)
      .where(eq(assets.id, analysed.spriteId));
    // The analysis's own studio asset holds the same object: it is shared, not copied.
    expect(image?.storageKey).toBe(original?.storageKey);

    // The same request again answers the same project.
    const again = await h.research.posts.toProject(analysed.videoId, { clientRequestId }, h.actor);
    expect(again).toMatchObject({ reused: true, project: { id: projectId } });

    const research = await h.research.posts.forProject(projectId);
    expect(research?.inspiredBy.map((post) => post.id)).toEqual([analysed.videoId]);
    expect(research?.related.map((post) => post.id)).not.toContain(analysed.videoId);
    expect(research?.related.length).toBeLessThanOrEqual(5);
    expect(await h.research.posts.forProject("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("make a project without a breakdown for a post that was only listed", async () => {
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "@listed.only", platform: "tiktok" },
      h.actor,
    );
    await h.research.listings.store(
      added?.page.id ?? "",
      tiktokListing(1, { handle: "listed.only", from: 600 }),
      { source: "agent" },
    );
    const [post] = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, added?.page.id ?? ""));
    const made = await h.research.posts.toProject(
      post?.id ?? "",
      { title: "Tunnels, the ladder way", brief: "Use the build ladder." },
      h.actor,
    );
    expect(made?.project).toMatchObject({
      title: "Tunnels, the ladder way",
      brief: "Use the build ladder.",
    });
    expect(
      await testDb.db
        .select()
        .from(studioArtifacts)
        .where(eq(studioArtifacts.studioProjectId, made?.project.id ?? "")),
    ).toEqual([]);
    expect(
      await h.research.posts.toProject("00000000-0000-4000-8000-000000000000", {}, h.actor),
    ).toBeNull();
  });
});
