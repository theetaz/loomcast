import {
  CreateProjectFromResearchIdeaRequestSchema,
  RESEARCH_IDEA_DEFAULTS,
  type ResearchIdea,
  type ResearchIdeaRun,
  type ResearchIdeaSettings,
  type ResearchIdeasResponse,
  type ResearchPost,
  routes,
  UpdateResearchIdeaRequestSchema,
  UpdateResearchIdeaSettingsRequestSchema,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { type MockDb, mockId, publish } from "./db";
import { mockResearchOf } from "./research-handlers";
import { mockStudioProject } from "./studio";
import { mockStudioOf } from "./studio-handlers";

// The mock API of Research > Ideas: one day of ideas per workspace, seeded from the research
// fixtures' posts, with the run, the settings and the actions.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

export interface MockIdeasStore {
  runs: Map<string, ResearchIdeaRun>;
  ideas: ResearchIdea[];
  settings: Map<string, ResearchIdeaSettings>;
  /** Ideas `Run now` produces for each workspace. */
  next: Map<string, ResearchIdea[]>;
}

const stores = new WeakMap<MockDb, MockIdeasStore>();

export function mockIdeasOf(db: MockDb): MockIdeasStore {
  let store = stores.get(db);
  if (!store) {
    store = { runs: new Map(), ideas: [], settings: new Map(), next: new Map() };
    stores.set(db, store);
  }
  return store;
}

export function defaultIdeaSettings(): ResearchIdeaSettings {
  return {
    perDay: RESEARCH_IDEA_DEFAULTS.perDay,
    windowDays: RESEARCH_IDEA_DEFAULTS.windowDays,
    outlierMin: RESEARCH_IDEA_DEFAULTS.outlierMin,
    minPages: RESEARCH_IDEA_DEFAULTS.minPages,
    runHour: RESEARCH_IDEA_DEFAULTS.runHour,
    reddit: { enabled: true, subreddits: [...RESEARCH_IDEA_DEFAULTS.reddit.subreddits] },
    hackernews: { enabled: true },
  };
}

export const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** A run of `day` that ranked and was refined. */
export function mockIdeaRun(workspaceId: string, day: string, at: string): ResearchIdeaRun {
  return {
    id: mockId(),
    workspaceId,
    day,
    status: "done",
    trigger: "schedule",
    method: "model",
    sources: {
      posts: { ok: true, read: 240, kept: 2, error: null },
      reddit: { ok: true, read: 412, kept: 6, error: null },
      hackernews: { ok: true, read: 108, kept: 1, error: null },
    },
    candidates: 9,
    refineJobId: null,
    refineNote: null,
    error: null,
    startedAt: at,
    finishedAt: at,
  };
}

/** Three ideas of a day: proven from the fixtures' posts, trending, and both. */
export function mockIdeas(
  workspaceId: string,
  runId: string,
  day: string,
  posts: readonly ResearchPost[],
  at: string,
): ResearchIdea[] {
  const evidence = posts.slice(0, 3).map((post) => ({
    kind: "post" as const,
    postId: post.id,
    pageId: post.accountId,
    handle: post.handle,
    platform: post.platform,
    url: post.url,
    caption: post.caption,
    views: post.views,
    outlier: post.outlierScore,
    postedAt: post.postedAt,
    coverUrl: post.thumbnailUrl ?? post.coverUrl,
  }));
  const thread = (id: string, community: string, title: string, score: number) => ({
    kind: "thread" as const,
    id,
    source: id.startsWith("reddit") ? ("reddit" as const) : ("hackernews" as const),
    community,
    title,
    url: `https://www.reddit.com/r/${community.replace("r/", "")}/comments/${id}/`,
    score,
    comments: Math.round(score / 8),
    postedAt: at,
    perHour: Math.round(score / 6),
  });
  const base = {
    workspaceId,
    runId,
    day,
    method: "model" as const,
    firstSeenOn: day,
    daysTrending: 1,
    status: "new" as const,
    studioProjectId: null,
    createdAt: at,
    updatedAt: at,
    nicheTerms: ["engine"],
  };
  const stats = {
    pages: 0,
    posts: 0,
    views: 0,
    bestOutlier: null,
    platforms: [],
    threads: 0,
    upvotes: 0,
    comments: 0,
    bestPerHour: null,
  };
  return [
    {
      ...base,
      id: mockId(),
      key: "car-engine+piston",
      rank: 1,
      type: "both",
      title: "How a car engine works",
      angle: "Build the engine one stroke at a time in 3D, starting from a single piston.",
      score: 86.4,
      reasons: [
        { label: "3 pages broke out with it", points: 21.1 },
        { label: "4.1M views on its posts", points: 20.3 },
        { label: "best post 47× its page's median", points: 16.7 },
        { label: "newest breakout 2 days ago", points: 9.3 },
        { label: "fits the niche", points: 5 },
        { label: "also trending: 700 upvotes an hour", points: 14 },
      ],
      stats: {
        ...stats,
        pages: 3,
        posts: evidence.length,
        views: 4_100_000,
        bestOutlier: 47,
        platforms: [...new Set(evidence.map((item) => item.platform))],
        threads: 1,
        upvotes: 4_200,
        comments: 525,
        bestPerHour: 700,
      },
      evidence: [
        ...evidence,
        thread("reddit:t3_eng", "r/askscience", "How does a car engine start?", 4_200),
      ],
    },
    {
      ...base,
      id: mockId(),
      key: "t:nuclear+reactor",
      rank: 2,
      type: "trending",
      title: "How a nuclear power plant makes electricity",
      angle: "Follow one neutron from fission to the plug, while everyone talks about reactors.",
      score: 71.2,
      reasons: [
        { label: "1.2K upvotes an hour on r/engineering", points: 41.2 },
        { label: "3K comments", points: 15 },
        { label: "fits the niche: nuclear", points: 15 },
      ],
      stats: { ...stats, threads: 1, upvotes: 7_400, comments: 925, bestPerHour: 1_233 },
      evidence: [
        thread(
          "reddit:t3_nuc",
          "r/engineering",
          "How a reactor stays cool when the power fails",
          7_400,
        ),
      ],
      nicheTerms: ["nuclear"],
    },
    {
      ...base,
      id: mockId(),
      key: "elevator+cable",
      rank: 3,
      type: "proven",
      title: "What happens if an elevator cable snaps",
      angle: "Drop the car in 3D and show each brake catching it.",
      score: 58.9,
      reasons: [
        { label: "2 pages broke out with it", points: 13.3 },
        { label: "1.3M views on its posts", points: 18.5 },
        { label: "best post 16× its page's median", points: 12 },
        { label: "newest breakout 6 days ago", points: 8 },
        { label: "fits the niche", points: 5 },
      ],
      stats: {
        ...stats,
        pages: 2,
        posts: Math.min(2, evidence.length),
        views: 1_300_000,
        bestOutlier: 16,
        platforms: [...new Set(evidence.slice(0, 2).map((item) => item.platform))],
      },
      evidence: evidence.slice(0, 2),
      nicheTerms: [],
    },
  ];
}

/** Today's ideas of `workspaceId` from its posts, and the same set for `Run now`. */
export function seedIdeas(
  db: MockDb,
  workspaceId: string,
  posts: readonly ResearchPost[],
  now = Date.now(),
) {
  const store = mockIdeasOf(db);
  const at = new Date(now).toISOString();
  const run = mockIdeaRun(workspaceId, today(now), at);
  store.runs.set(`${workspaceId}:${run.day}`, run);
  store.ideas.push(...mockIdeas(workspaceId, run.id, run.day, posts, at));
  store.next.set(workspaceId, mockIdeas(workspaceId, run.id, run.day, posts, at));
}

function response(db: MockDb, workspaceId: string, day: string | null): ResearchIdeasResponse {
  const store = mockIdeasOf(db);
  const now = today();
  const shown = day ?? now;
  const days = [...store.runs.values()]
    .filter((run) => run.workspaceId === workspaceId)
    .map((run) => ({
      day: run.day,
      ideas: store.ideas.filter((idea) => idea.runId === run.id).length,
    }))
    .sort((a, b) => b.day.localeCompare(a.day));
  const tracked = mockResearchOf(db).pages.filter(
    (page) =>
      page.workspaceId === workspaceId && (page.status === "active" || page.status === "paused"),
  ).length;
  return {
    day: shown,
    today: now,
    run: store.runs.get(`${workspaceId}:${shown}`) ?? null,
    ideas: store.ideas
      .filter((idea) => idea.workspaceId === workspaceId && idea.day === shown)
      .sort((a, b) => a.rank - b.rank),
    days,
    settings: store.settings.get(workspaceId) ?? defaultIdeaSettings(),
    nicheNamed: true,
    trackedPages: tracked,
    nextRunAt: new Date(Date.now() + 12 * 60 * 60_000).toISOString(),
  };
}

const notFound = () =>
  HttpResponse.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });

export function createResearchIdeasHandlers(db: MockDb) {
  const store = () => mockIdeasOf(db);
  return [
    http.get(path("research.ideas.list"), ({ params, request }) => {
      const day = new URL(request.url).searchParams.get("day");
      return HttpResponse.json(response(db, String(params.workspaceId), day));
    }),

    http.post(path("research.ideas.run"), ({ params }) => {
      const workspaceId = String(params.workspaceId);
      const rows = store();
      const at = new Date().toISOString();
      const run = mockIdeaRun(workspaceId, today(), at);
      rows.runs.set(`${workspaceId}:${run.day}`, run);
      rows.ideas = rows.ideas.filter(
        (idea) => !(idea.workspaceId === workspaceId && idea.day === run.day),
      );
      rows.ideas.push(
        ...(rows.next.get(workspaceId) ?? []).map((idea) => ({ ...idea, runId: run.id })),
      );
      publish(db, { type: "research.ideas.updated", payload: { workspaceId, day: run.day, run } });
      return HttpResponse.json(run, { status: 201 });
    }),

    http.patch(path("research.ideas.settings"), async ({ params, request }) => {
      const parsed = UpdateResearchIdeaSettingsRequestSchema.safeParse(await request.json());
      if (!parsed.success) {
        return HttpResponse.json(
          { error: { code: "validation_failed", message: "Invalid settings." } },
          { status: 400 },
        );
      }
      const workspaceId = String(params.workspaceId);
      const settings = {
        ...(store().settings.get(workspaceId) ?? defaultIdeaSettings()),
        ...parsed.data,
      };
      store().settings.set(workspaceId, settings);
      return HttpResponse.json(settings);
    }),

    http.patch(path("research.ideas.update"), async ({ params, request }) => {
      const parsed = UpdateResearchIdeaRequestSchema.safeParse(await request.json());
      const idea = store().ideas.find((entry) => entry.id === params.id);
      if (!idea) return notFound();
      if (!parsed.success) return notFound();
      if (idea.status === "made") {
        return HttpResponse.json(
          {
            error: { code: "conflict", message: "Already in Studio.", details: { reason: "made" } },
          },
          { status: 409 },
        );
      }
      idea.status = parsed.data.status;
      return HttpResponse.json(idea);
    }),

    http.post(path("research.ideas.toProject"), async ({ params, request }) => {
      const parsed = CreateProjectFromResearchIdeaRequestSchema.safeParse(await request.json());
      const idea = store().ideas.find((entry) => entry.id === params.id);
      if (!idea || !parsed.success) return notFound();
      const studio = mockStudioOf(db);
      const existing = studio.projects.find((project) => project.id === idea.studioProjectId);
      if (existing)
        return HttpResponse.json({ project: existing, idea, reused: true }, { status: 201 });
      const project = mockStudioProject({
        id: mockId(),
        workspaceId: idea.workspaceId,
        title: parsed.data.title ?? idea.title,
        brief: parsed.data.brief ?? idea.angle,
        createdBy: db.user.id,
      });
      studio.projects.push(project);
      idea.status = "made";
      idea.studioProjectId = project.id;
      publish(db, { type: "studio.project.updated", payload: { project } });
      return HttpResponse.json({ project, idea, reused: false }, { status: 201 });
    }),
  ];
}
