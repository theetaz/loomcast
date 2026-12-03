import { type Portfolio, PortfolioSchema, type Workspace } from "@loomcast/contracts";
import { contentProgress, postMetrics, scheduledPosts } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPortfolioService } from "../src/modules/portfolio";
import { createWorkspacesService } from "../src/modules/workspaces";
import {
  call,
  createPipelineHarness,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
} from "./pipeline-support";
import { insertChannel, insertPost, testKeyring } from "./publisher-support";

// The portfolio against posts, captures, items, channels and progress written straight to the
// database, read at a fixed "now".

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-03T16:00:00.000Z");
const RANGE = { from: "2026-11-04T00:00:00.000Z", to: "2026-12-04T00:00:00.000Z" };

let h: PipelineHarness;
const keyring = testKeyring();
let busy: Workspace;
let quiet: Workspace;
let archived: Workspace;
let portfolio: Portfolio;

const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

async function workspace(status: "active" | "archived" = "active"): Promise<Workspace> {
  const id = await insertWorkspace(h, status);
  const found = await createWorkspacesService(h.deps).get(id);
  if (found === null) throw new Error("workspace not found");
  return found;
}

beforeAll(async () => {
  h = await createPipelineHarness();
  busy = await workspace();
  quiet = await workspace();
  archived = await workspace("archived");

  const instagram = await insertChannel(h.db, keyring, {
    workspaceId: busy.id,
    platform: "instagram",
    connected: true,
    dryRun: false,
  });
  await insertChannel(h.db, keyring, {
    workspaceId: busy.id,
    platform: "facebook",
    displayName: "Busy on Facebook",
    status: "needs_reauth",
  });
  await insertChannel(h.db, keyring, { workspaceId: quiet.id, platform: "threads" });

  // Two live posts in the range (one measured twice, one never), one in the 30 days before it,
  // and one dry-run that never counts.
  const live = async (publishedAt: Date, dryRun = false) => {
    const item = await insertItem(h, {
      workspaceId: busy.id,
      title: "Published",
      state: "published",
      level: "render",
    });
    const postId = await insertPost(h.db, {
      itemId: item.itemId,
      versionId: item.versionId,
      channelId: instagram.id,
      scheduledAt: new Date(publishedAt.getTime() - 3 * DAY),
      dryRun,
    });
    await h.db
      .update(scheduledPosts)
      .set({ status: "published", publishedAt })
      .where(eq(scheduledPosts.id, postId));
    return postId;
  };
  const measured = await live(at(-2 * DAY));
  await h.db.insert(postMetrics).values([
    { postId: measured, capturedAt: at(-2 * DAY + HOUR), views: 100 },
    { postId: measured, capturedAt: at(-DAY), views: 900 },
  ]);
  await live(at(-1 * DAY));
  const before = await live(new Date("2026-10-20T10:00:00.000Z"));
  await h.db.insert(postMetrics).values({ postId: before, capturedAt: at(-30 * DAY), views: 50 });
  await live(at(-3 * HOUR), true);

  // Queued until two days from now; one failed post this week.
  for (const offset of [DAY, 2 * DAY]) {
    const item = await insertItem(h, {
      workspaceId: busy.id,
      title: "Queued",
      state: "scheduled",
      level: "render",
    });
    await insertPost(h.db, {
      itemId: item.itemId,
      versionId: item.versionId,
      channelId: instagram.id,
      scheduledAt: at(offset),
    });
  }
  const failing = await insertItem(h, {
    workspaceId: busy.id,
    title: "Tank tracks",
    state: "scheduled",
    level: "render",
  });
  const failedPost = await insertPost(h.db, {
    itemId: failing.itemId,
    versionId: failing.versionId,
    channelId: instagram.id,
    scheduledAt: at(-DAY),
  });
  await h.db
    .update(scheduledPosts)
    .set({
      status: "failed",
      lastError: { code: "rate_limited", retryable: false, message: "Request limit reached" },
    })
    .where(eq(scheduledPosts.id, failedPost));

  // The pipeline: three ideas, one in review, one rendering with a failed step.
  for (const title of ["Idea one", "Idea two", "Idea three"]) {
    await insertItem(h, { workspaceId: busy.id, title, state: "idea", level: "none" });
  }
  await insertItem(h, { workspaceId: busy.id, title: "Fog", state: "review", level: "render" });
  const rendering = await insertItem(h, {
    workspaceId: busy.id,
    title: "Radar",
    state: "render",
    level: "storyboard",
  });
  await h.db.insert(contentProgress).values({
    itemId: rendering.itemId,
    workspaceId: busy.id,
    source: "test",
    path: "/tmp/radar",
    steps: [
      { key: "script", status: "done", skill: null, tool: null, startedAt: null, finishedAt: null },
      {
        key: "render",
        status: "failed",
        skill: null,
        tool: null,
        startedAt: null,
        finishedAt: null,
      },
    ] as never,
    revision: 1,
    reportedAt: NOW,
  });

  portfolio = await createPortfolioService(h.db).get(RANGE, [busy, quiet, archived], NOW);
});

afterAll(async () => {
  await h.close();
});

function entry(id: string) {
  const found = portfolio.workspaces.find((candidate) => candidate.workspace.id === id);
  if (found === undefined) throw new Error(`no entry for ${id}`);
  return found;
}

describe("portfolio service", () => {
  it("matches the contract and buckets the month by day", () => {
    expect(PortfolioSchema.parse(portfolio)).toEqual(portfolio);
    expect(portfolio.generatedAt).toBe(NOW.toISOString());
    expect(portfolio.granularity).toBe("day");
    expect(portfolio.buckets).toHaveLength(30);
  });

  it("counts live posts and the latest capture of each", () => {
    const busyEntry = entry(busy.id);
    expect(busyEntry.published).toMatchObject({ allTime: 3, items: 3, inRange: 2, previous: 1 });
    expect(busyEntry.views).toEqual({ inRange: 900, previous: 50, measuredPosts: 1 });
    expect(busyEntry.series.posts.reduce((a, b) => a + b, 0)).toBe(2);
    expect(busyEntry.series.views.reduce((a, b) => a + b, 0)).toBe(900);
    const day = portfolio.buckets.indexOf("2026-12-01");
    expect(busyEntry.series.views[day]).toBe(900);
  });

  it("reports the schedule, the pipeline and the channels", () => {
    const busyEntry = entry(busy.id);
    expect(busyEntry.runway).toMatchObject({
      mode: "planned",
      openPosts: 2,
      openItems: 2,
      nextPostAt: at(DAY).toISOString(),
      scheduledUntil: at(2 * DAY).toISOString(),
    });
    expect(busyEntry.pipeline).toEqual({
      ideas: 3,
      inProduction: 1,
      review: 1,
      approved: 0,
      scheduled: 3,
    });
    expect(busyEntry.channels).toMatchObject({ total: 2, needsReauth: 1 });
  });

  it("derives health and tasks, most severe first", () => {
    const busyEntry = entry(busy.id);
    expect(busyEntry.health).toBe("at_risk");
    expect(busyEntry.tasks.map((task) => `${task.kind}:${task.severity}`)).toEqual([
      "failed-posts:critical",
      "reconnect:warning",
      "runway:warning",
      "approvals:warning",
      "production:warning",
      "ideas-low:warning",
    ]);
    const failed = busyEntry.tasks[0];
    expect(failed?.subject).toMatchObject({
      itemTitle: "Tank tracks",
      platform: "instagram",
      error: "Request limit reached",
    });
    const production = busyEntry.tasks.find((task) => task.kind === "production");
    expect(production?.subject).toMatchObject({ itemTitle: "Radar", stepKey: "render" });
  });

  it("marks empty and archived workspaces and leaves archived ones out of the totals", () => {
    expect(entry(quiet.id)).toMatchObject({ health: "not_set_up", published: { allTime: 0 } });
    expect(entry(quiet.id).tasks.map((task) => task.kind)).toEqual(["no-content"]);
    expect(entry(archived.id)).toMatchObject({ health: "archived", tasks: [] });
    expect(portfolio.totals).toMatchObject({
      active: 2,
      archived: 1,
      posting: 1,
      posts: 2,
      postsAllTime: 3,
      views: 900,
      openPosts: 2,
      ideas: 3,
      review: 1,
      tasks: 7,
    });
    expect(portfolio.totals.health).toMatchObject({ at_risk: 1, not_set_up: 1, archived: 1 });
  });
});

describe("GET /api/portfolio", () => {
  it("answers with the portfolio of every workspace", async () => {
    const response = await call(h, "GET", `/api/portfolio?from=${RANGE.from}&to=${RANGE.to}`);
    expect(response.status).toBe(200);
    const body = PortfolioSchema.parse(await response.json());
    expect(body.workspaces.map((item) => item.workspace.id)).toEqual(
      expect.arrayContaining([busy.id, quiet.id, archived.id]),
    );
  });

  it("refuses a missing, reversed or too long range", async () => {
    for (const query of [
      `from=${RANGE.from}`,
      `from=${RANGE.to}&to=${RANGE.from}`,
      "from=2026-01-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z",
    ]) {
      const response = await call(h, "GET", `/api/portfolio?${query}`);
      expect(response.status, query).toBe(400);
    }
  });
});
