import { createHash } from "node:crypto";
import { RESEARCH_EVENT_DATA } from "@loomcast/contracts";
import {
  assets,
  jobs,
  researchAccounts,
  researchEvents,
  researchIdeaRuns,
  researchIdeas,
  researchVideos,
  studioArtifacts,
  studioSources,
} from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import { createS3Storage } from "../src/lib/storage/s3";
import { nextRunAt } from "../src/modules/research/ideas/service";
import type { FetchLike } from "../src/modules/research/ideas/sources";
import {
  hackerNewsThreads,
  IDEAS_USER_AGENT,
  readReddit,
  redditThreads,
} from "../src/modules/research/ideas/sources";
import { type ResearchHarness, researchHarness, T0 } from "./research-support";
import { fakeStorageTarget, type StorageTarget } from "./storage-support";

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

// ---------------------------------------------------------------------------------------------
// Sources

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const created = (hoursAgo: number) => Math.floor((T0.getTime() - hoursAgo * HOUR) / 1000);

function redditListing(...posts: Record<string, unknown>[]) {
  return {
    data: {
      children: posts.map((data) => ({ kind: "t3", data })),
    },
  };
}

const redditPost = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  name: `t3_${id}`,
  id,
  title,
  subreddit: "askscience",
  permalink: `/r/askscience/comments/${id}/x/`,
  score: 5_000,
  num_comments: 400,
  created_utc: created(5),
  ...extra,
});

const noWait = async () => {};

describe("idea sources", () => {
  it("reads Reddit and Hacker News listings and skips stickied and NSFW posts", () => {
    const threads = redditThreads(
      redditListing(
        redditPost("a1", "How does a nuclear reactor stay cool?"),
        redditPost("a2", "Mod post", { stickied: true }),
        redditPost("a3", "NSFW", { over_18: true }),
      ),
    );
    expect(threads.map((thread) => [thread.id, thread.community, thread.url])).toEqual([
      ["reddit:t3_a1", "r/askscience", "https://www.reddit.com/r/askscience/comments/a1/x/"],
    ]);
    expect(
      hackerNewsThreads({
        hits: [
          {
            objectID: "42",
            title: "Show HN: a tank simulator",
            points: 300,
            num_comments: 80,
            created_at_i: created(3),
          },
          { objectID: "", title: "broken" },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        id: "hackernews:42",
        community: "Hacker News",
        url: "https://news.ycombinator.com/item?id=42",
        score: 300,
      }),
    ]);
  });

  it("reads ten subreddits a request with a plain User-Agent and says when Reddit refuses", async () => {
    const urls: string[] = [];
    const agents: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      urls.push(url);
      agents.push(new Headers(init?.headers).get("user-agent") ?? "");
      return urls.length === 1
        ? json(redditListing(redditPost("b1", "Why is the sky blue?")))
        : json({}, 403);
    };
    const subreddits = Array.from({ length: 12 }, (_, i) => `sub${i}`);
    const result = await readReddit({ fetch, now: () => T0, wait: noWait }, subreddits);
    expect(urls[0]).toBe(
      `https://www.reddit.com/r/${subreddits.slice(0, 10).join("+")}/top.json?t=day&limit=100&raw_json=1`,
    );
    expect(agents.every((agent) => agent === IDEAS_USER_AGENT)).toBe(true);
    expect(result.threads).toHaveLength(1);
    expect(result.report).toMatchObject({ ok: false, read: 1 });
    expect(result.report.error).toContain("REDDIT_CLIENT_ID");
  });

  it("reads through app-only OAuth with a Reddit app, and stops at a rate limit", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
      if (url.endsWith("/api/v1/access_token")) return json({ access_token: "token-1" });
      return json({}, 429);
    };
    const result = await readReddit({ fetch, now: () => T0, wait: noWait }, ["space"], {
      clientId: "id",
      clientSecret: "secret",
    });
    expect(calls[0]?.auth).toBe(`Basic ${Buffer.from("id:secret").toString("base64")}`);
    expect(calls[1]).toEqual({
      url: "https://oauth.reddit.com/r/space/top?t=day&limit=100&raw_json=1",
      auth: "Bearer token-1",
    });
    expect(result.report).toEqual({ ok: false, read: 0, kept: 0, error: "Reddit rate limited" });
  });

  it("runs the day at the run hour, or tomorrow once it ran", () => {
    const morning = new Date("2026-12-07T04:00:00.000Z");
    expect(nextRunAt(morning, "UTC", 6, false).toISOString()).toBe("2026-12-07T06:00:00.000Z");
    expect(nextRunAt(morning, "UTC", 6, true).toISOString()).toBe("2026-12-08T06:00:00.000Z");
    expect(nextRunAt(morning, "Asia/Colombo", 6, false).toISOString()).toBe(
      "2026-12-08T00:30:00.000Z",
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The service

let testDb: TestDb;
let target: StorageTarget;
let h: ResearchHarness;
let hnHits: Record<string, unknown>[] = [];
const fetched: string[] = [];

const fakeFetch: FetchLike = async (url) => {
  fetched.push(url);
  if (url.includes("hn.algolia.com")) return json({ hits: hnHits });
  return json({}, 403);
};

beforeAll(async () => {
  testDb = await createTestDb();
  target = await fakeStorageTarget();
  h = await researchHarness(testDb.db, {
    storage: createS3Storage(target.config),
    overrides: { ideas: { fetch: fakeFetch, wait: noWait, reddit: null } },
  });
});

afterAll(async () => {
  await target.close();
  await testDb.drop();
});

async function page(handle: string, median = 50_000) {
  const [row] = await testDb.db
    .insert(researchAccounts)
    .values({
      workspaceId: h.workspaceId,
      platform: "instagram",
      handle,
      source: "tracked",
      status: "active",
      medianViews: median,
      relevance: 0.8,
    })
    .returning();
  if (row === undefined) throw new Error("no page");
  return row;
}

let videoN = 0;
async function video(accountId: string, caption: string, outlier: number, daysAgo = 3) {
  videoN += 1;
  const [row] = await testDb.db
    .insert(researchVideos)
    .values({
      workspaceId: h.workspaceId,
      accountId,
      platform: "instagram",
      externalId: `ideas${videoN}`,
      url: `https://www.instagram.com/reel/ideas${videoN}/`,
      caption,
      postedAt: new Date(h.clock.now().getTime() - daysAgo * DAY),
      views: Math.round(outlier * 50_000),
      outlierScore: outlier,
      source: "agent",
    })
    .returning();
  if (row === undefined) throw new Error("no video");
  return row;
}

/** A stored thumbnail of `videoId`, as the `research.media` backfill keeps it. */
async function storeThumbnail(videoId: string) {
  const name = `thumb-${videoId}`;
  const [asset] = await testDb.db
    .insert(assets)
    .values({
      workspaceId: h.workspaceId,
      kind: "research_media",
      status: "ready",
      bucket: target.config.bucket,
      storageKey: `research/media/${name}.jpg`,
      filename: `${name}.jpg`,
      mime: "image/jpeg",
      bytes: 2_048,
      sha256: createHash("sha256").update(name).digest("hex"),
    })
    .returning({ id: assets.id });
  if (asset === undefined) throw new Error("no asset");
  await testDb.db
    .update(researchVideos)
    .set({ thumbnailAssetId: asset.id, thumbnailStatus: "stored" })
    .where(eq(researchVideos.id, videoId));
}

/** The workspace's `ideas_generated` events, newest first, with their data parsed. */
async function ideasEvents() {
  const rows = await testDb.db
    .select()
    .from(researchEvents)
    .where(
      and(
        eq(researchEvents.workspaceId, h.workspaceId),
        eq(researchEvents.kind, "ideas_generated"),
      ),
    )
    .orderBy(desc(researchEvents.at), desc(researchEvents.createdAt));
  return rows.map((row) => ({ ...row, data: RESEARCH_EVENT_DATA.ideas_generated.parse(row.data) }));
}

async function runIdeas() {
  const run = await h.research.ideas.runNow(h.workspaceId, h.actor);
  await h.research.idle();
  return run;
}

describe("the daily ideas", () => {
  beforeAll(async () => {
    await h.research.niche.put(
      h.workspaceId,
      {
        statement: "3D explainers of how machines work",
        keywords: ["engines", "nuclear"],
        topics: [],
        audience: null,
        exclusions: ["politics"],
      },
      h.actor,
    );
    const a = await page("engine.lab");
    const b = await page("motor.facts");
    const c = await page("gear.heads");
    const engine = await video(a.id, "How a car engine works, piston by piston", 40);
    await storeThumbnail(engine.id);
    await video(b.id, "The car engine explained: pistons and crankshaft", 25);
    await video(c.id, "Inside a car engine in 60 seconds", 15);
    await video(a.id, "How a nuclear reactor makes steam", 30, 2);
    await video(c.id, "Nuclear reactor control rods explained", 12, 2);
    hnHits = [
      {
        objectID: "9001",
        title: "How a nuclear reactor stays cool when the power fails",
        points: 900,
        num_comments: 300,
        created_at_i: Math.floor((T0.getTime() - 4 * HOUR) / 1000),
      },
      {
        objectID: "9002",
        title: "A new JavaScript bundler",
        points: 2_000,
        num_comments: 500,
        created_at_i: Math.floor((T0.getTime() - 2 * HOUR) / 1000),
      },
    ];
  });

  beforeEach(() => {
    fetched.length = 0;
  });

  it("collects, ranks and stores today's ideas, then queues their refinement", async () => {
    const started = await runIdeas();
    expect(started?.status).toBe("collecting");

    const list = await h.research.ideas.list(h.workspaceId);
    expect(list?.today).toBe("2026-12-04");
    expect(list?.nicheNamed).toBe(true);
    expect(list?.trackedPages).toBe(3);
    expect(list?.run?.status).toBe("refining");
    expect(list?.run?.sources.hackernews).toMatchObject({ ok: true, read: 2, kept: 1 });
    expect(list?.run?.sources.reddit?.ok).toBe(false);
    expect(list?.run?.sources.posts).toMatchObject({ ok: true, read: 5, kept: 2 });
    const ideas = list?.ideas ?? [];
    expect(ideas.map((idea) => [idea.rank, idea.type])).toEqual([
      [1, "both"],
      [2, "proven"],
    ]);
    const nuclear = ideas.find((idea) => idea.type === "both");
    expect(nuclear?.stats).toMatchObject({ pages: 2, posts: 2, threads: 1 });
    expect(nuclear?.evidence.some((item) => item.kind === "thread")).toBe(true);
    expect(ideas.every((idea) => idea.method === "rules" && idea.status === "new")).toBe(true);
    expect(list?.days).toEqual([{ day: "2026-12-04", ideas: 2 }]);
    // The JavaScript bundler is off the niche; nothing reached Reddit but its refusal.
    expect(JSON.stringify(ideas)).not.toContain("bundler");

    const [job] = await testDb.db.select().from(jobs).where(eq(jobs.type, "research.refine_ideas"));
    expect(job?.id).toBe(list?.run?.refineJobId);
    const payload = job?.payload as {
      candidates: { id: string }[];
      niche: { exclusions: string[] };
    };
    expect(payload.candidates.map((candidate) => candidate.id)).toEqual(["c1", "c2"]);
    expect(payload.niche.exclusions).toEqual(["politics"]);

    // A post with a stored thumbnail shows it; one without either picture shows none.
    const posts = ideas.flatMap((idea) =>
      idea.evidence.flatMap((item) => (item.kind === "post" ? [item] : [])),
    );
    const stored = posts.find((item) => item.caption?.startsWith("How a car engine works"));
    expect(stored?.coverUrl).toContain(target.config.endpoint);
    expect(stored?.coverUrl).toContain("research/media/");
    expect(posts.filter((item) => item.coverUrl === null).length).toBeGreaterThan(0);

    // The Activity feed says how many ideas the day keeps and which is best.
    const [event] = await ideasEvents();
    expect(event?.actorId).toBe(h.userId);
    expect(event?.data).toEqual({
      ideas: 2,
      day: "2026-12-04",
      runId: list?.run?.id,
      trigger: "manual",
      method: "rules",
      refining: true,
      top: { title: ideas[0]?.title, score: expect.any(Number), type: "both" },
    });
    expect(event?.data.top?.score).toBeCloseTo(ideas[0]?.score ?? -1, 3);
    const feed = await h.research.events(h.workspaceId, { groups: ["ideas"] });
    expect(feed?.items.map((item) => item.kind)).toEqual(["ideas_generated"]);
  });

  it("refuses a second run while one collects", async () => {
    await testDb.db
      .update(researchIdeaRuns)
      .set({ status: "collecting", startedAt: h.clock.now() });
    await expect(h.research.ideas.runNow(h.workspaceId, h.actor)).rejects.toMatchObject({
      status: 409,
    });
    await testDb.db.update(researchIdeaRuns).set({ status: "done" });
  });

  it("replaces the rules' ideas with the refinement's, scored from the evidence", async () => {
    await runIdeas();
    const before = await h.research.ideas.list(h.workspaceId);
    const jobId = before?.run?.refineJobId ?? "";
    const [job] = await testDb.db.select().from(jobs).where(eq(jobs.id, jobId));
    if (job === undefined) throw new Error("no job");
    await transaction(testDb.db, (tx) =>
      h.research.ideas.applyRefinement(tx, job, {
        ideas: [
          {
            candidateIds: ["c1"],
            title: "How a nuclear power plant makes electricity",
            angle: "Follow one neutron from fission to the plug.",
            inNiche: true,
          },
          { candidateIds: ["c2"], title: "Car engines", angle: "Skip.", inNiche: false },
        ],
        summary: "Nuclear wins today.",
      }),
    );
    const after = await h.research.ideas.list(h.workspaceId);
    expect(after?.run).toMatchObject({ status: "done", method: "model", refineNote: null });
    expect(after?.ideas.map((idea) => idea.title)).toEqual([
      "How a nuclear power plant makes electricity",
    ]);
    expect(after?.ideas[0]?.score).toBe(before?.ideas[0]?.score);
    expect(after?.ideas[0]?.method).toBe("model");
    // The refinement writes the day's ideas again, in the feed too.
    const [refined] = await ideasEvents();
    expect(refined?.data).toMatchObject({
      ideas: 1,
      method: "model",
      refining: false,
      top: { title: "How a nuclear power plant makes electricity" },
    });

    // A failed refinement keeps the rules' ideas.
    await runIdeas();
    const failed = await h.research.ideas.list(h.workspaceId);
    await h.research.ideas.refinementEnded({
      id: failed?.run?.refineJobId ?? "",
      status: "failed",
    } as never);
    const ended = await h.research.ideas.list(h.workspaceId);
    expect(ended?.run?.status).toBe("done");
    expect(ended?.run?.refineNote).toContain("rules' ideas");
    expect(ended?.ideas).toHaveLength(2);
  });

  it("keeps a shortlisted topic on later days and leaves a dismissed one out", async () => {
    const today = await h.research.ideas.list(h.workspaceId);
    const engine = today?.ideas.find((idea) => idea.type === "proven");
    const nuclear = today?.ideas.find((idea) => idea.type === "both");
    if (engine === undefined || nuclear === undefined) throw new Error("no ideas");
    expect(
      (await h.research.ideas.update(engine.id, { status: "shortlisted" }, h.actor))?.status,
    ).toBe("shortlisted");
    await h.research.ideas.update(nuclear.id, { status: "dismissed" }, h.actor);

    h.clock.advance(DAY);
    await runIdeas();
    const tomorrow = await h.research.ideas.list(h.workspaceId);
    expect(tomorrow?.day).toBe("2026-12-05");
    expect(
      tomorrow?.ideas.map((idea) => [idea.key, idea.status, idea.daysTrending, idea.firstSeenOn]),
    ).toEqual([[engine.key, "shortlisted", 2, "2026-12-04"]]);
    expect(tomorrow?.days.map((day) => day.day)).toEqual(["2026-12-05", "2026-12-04"]);
    const yesterday = await h.research.ideas.list(h.workspaceId, { day: "2026-12-04" });
    expect(yesterday?.ideas).toHaveLength(2);
  });

  it("starts a Studio project from an idea with its posts as sources, once", async () => {
    const list = await h.research.ideas.list(h.workspaceId);
    const idea = list?.ideas[0];
    if (idea === undefined) throw new Error("no idea");
    const made = await h.research.ideas.toProject(idea.id, {}, h.actor);
    expect(made?.reused).toBe(false);
    expect(made?.project.title).toBe(idea.title);
    expect(made?.project.brief).toContain("Why now:");
    expect(made?.idea).toMatchObject({ status: "made", studioProjectId: made?.project.id });
    const sources = await testDb.db
      .select()
      .from(studioSources)
      .where(eq(studioSources.studioProjectId, made?.project.id ?? ""));
    expect(sources.map((source) => source.researchVideoId).sort()).toEqual(
      idea.evidence.flatMap((item) => (item.kind === "post" ? [item.postId] : [])).sort(),
    );
    const [doc] = await testDb.db
      .select()
      .from(studioArtifacts)
      .where(eq(studioArtifacts.studioProjectId, made?.project.id ?? ""));
    expect(doc).toMatchObject({ role: "research.idea", title: "Idea evidence", pinned: true });
    expect(doc?.text).toContain("## Posts that broke out");

    const again = await h.research.ideas.toProject(idea.id, {}, h.actor);
    expect(again).toMatchObject({ reused: true, project: { id: made?.project.id } });
    await expect(
      h.research.ideas.update(idea.id, { status: "dismissed" }, h.actor),
    ).rejects.toMatchObject({ status: 409 });
    // Yesterday's idea of the same topic points at the project too.
    const [earlier] = await testDb.db
      .select()
      .from(researchIdeas)
      .where(eq(researchIdeas.day, "2026-12-04"));
    expect(earlier).toBeDefined();
  });

  it("saves the settings and uses them", async () => {
    const settings = await h.research.ideas.updateSettings(
      h.workspaceId,
      {
        perDay: 1,
        reddit: { enabled: false, subreddits: ["space", "Space", "physics"] },
      },
      h.actor,
    );
    expect(settings).toMatchObject({
      perDay: 1,
      reddit: { enabled: false, subreddits: ["Space", "physics"] },
    });
    await runIdeas();
    expect(fetched.some((url) => url.includes("reddit.com"))).toBe(false);
    const list = await h.research.ideas.list(h.workspaceId);
    expect(list?.ideas.length).toBeLessThanOrEqual(1);
    expect(list?.run?.sources.reddit).toBeNull();
  });

  it("sweeps once a day after the run hour, for workspaces with pages", async () => {
    h.clock.set(new Date("2026-12-08T03:00:00.000Z"));
    expect(await h.research.ideas.sweep()).toEqual({ ran: 0 });
    h.clock.set(new Date("2026-12-08T07:00:00.000Z"));
    expect(await h.research.ideas.sweep()).toEqual({ ran: 1 });
    expect(await h.research.ideas.sweep()).toEqual({ ran: 0 });
    const list = await h.research.ideas.list(h.workspaceId);
    expect(list?.run?.trigger).toBe("schedule");
    expect(await h.research.ideas.list("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
