import {
  type ApiError,
  CreateProjectFromResearchPostRequestSchema,
  ExtractResearchPostsRequestSchema,
  type ExtractResearchPostsResponse,
  RESEARCH_PLATFORMS,
  type ResearchPage,
  type ResearchPost,
  type ResearchPostDetail,
  ResearchPostsQuerySchema,
  type ResearchTask,
  routes,
  type StudioProjectResearch,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { z } from "zod";
import { type MockDb, mockId, publish } from "./db";
import { mockKbEntry, mockReferenceDetail } from "./kb";
import { type MockResearch, mockResearchTask, researchSeed, toPageRef } from "./research";
import { mockStudioProject } from "./studio";
import { mockStudioOf } from "./studio-handlers";

// The mock API of Research > Posts and the post page (workstream E): the posts list with its
// filters and cursor, extraction one by one or in bulk with its four outcomes, a post's detail,
// "Save to Knowledge", "Start a project from this post" and a project's Research card. It keeps
// its own rows per db; the pages, Activity and the Landscape are served by the research shell's
// handlers.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json<ApiError>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");
const notFound = () => apiError(404, "not_found", "That post does not exist.");

function invalid(error: z.ZodError) {
  return apiError(
    400,
    "validation_failed",
    error.issues[0]?.message ?? "The request is not valid.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

/** What a post's page holds besides the post row, which lives in `posts`. */
export type MockPostFacts = Omit<ResearchPostDetail, "post" | "page">;

export interface MockResearchPosts {
  /** The pages the posts belong to (for workspace scoping and page refs). */
  pages: ResearchPage[];
  posts: ResearchPost[];
  /** By post id; a post without facts reads as listed only. */
  facts: Record<string, MockPostFacts>;
  /** Extraction tasks, newest last. */
  tasks: ResearchTask[];
  /** Knowledge entries made by "Save to Knowledge", by post id. */
  references: Record<string, string>;
  /** The Research card of each project, by project id. */
  projectResearch: Record<string, StudioProjectResearch>;
  /** "Start a project" answers by `clientRequestId`, so a repeat returns the first project. */
  projectRequests: Record<string, string>;
}

const statesByDb = new WeakMap<MockDb, MockResearchPosts>();

function emptyState(): MockResearchPosts {
  return {
    pages: [],
    posts: [],
    facts: {},
    tasks: [],
    references: {},
    projectResearch: {},
    projectRequests: {},
  };
}

/** The research post rows the mock API keeps for `db`; empty until a test or the demo seeds them. */
export function mockResearchPostsOf(db: MockDb): MockResearchPosts {
  let state = statesByDb.get(db);
  if (!state) {
    state = emptyState();
    statesByDb.set(db, state);
  }
  return state;
}

export function seedResearchPosts(db: MockDb, state: MockResearchPosts): MockResearchPosts {
  statesByDb.set(db, state);
  return state;
}

/** The posts of `researchSeed`, each with the facts of its state (5e). */
export function researchPostsFromSeed(seed: MockResearch): MockResearchPosts {
  const { posts, tasks } = seed;
  const listed = (task: ResearchTask | null = null): MockPostFacts => ({
    intel: null,
    shots: [],
    frames: [],
    sprite: null,
    snapshots: seed.postDetailListedOnly.snapshots,
    task,
  });
  const { post: _done, page: _page, ...done } = seed.postDetail;
  const { post: _warned, page: _page2, ...warned } = seed.postDetailWithoutSprite;
  const withPost = (task: ResearchTask, postId: string): ResearchTask => ({ ...task, postId });
  return {
    pages: Object.values(seed.pages),
    posts: Object.values(posts),
    facts: {
      [posts.listedOnly.id]: listed(),
      [posts.queued.id]: listed(tasks.waiting.busy),
      [posts.extracting.id]: listed(tasks.extractRunning),
      [posts.done.id]: done,
      [posts.doneWithWarnings.id]: warned,
      [posts.failedLogin.id]: listed(tasks.failed.login_required),
      [posts.failedNetwork.id]: listed(withPost(tasks.failed.network, posts.failedNetwork.id)),
      [posts.unavailable.id]: { ...done, task: null },
      [posts.image.id]: listed(),
      [posts.carouselNoCover.id]: listed(),
    },
    tasks: [],
    references: {},
    projectResearch: {},
    projectRequests: {},
  };
}

/** Mock mode: the fixture posts in the first workspace. */
export function seedResearchPostsDemo(db: MockDb, now = Date.now()) {
  const workspace = db.workspaces[0];
  if (workspace) seedResearchPosts(db, researchPostsFromSeed(researchSeed(workspace.id, now)));
}

function workspaceOf(state: MockResearchPosts, post: ResearchPost): string | null {
  return state.pages.find((page) => page.id === post.accountId)?.workspaceId ?? null;
}

function detailOf(state: MockResearchPosts, post: ResearchPost): ResearchPostDetail | null {
  const page = state.pages.find((entry) => entry.id === post.accountId);
  if (!page) return null;
  const facts = state.facts[post.id] ?? {
    intel: null,
    shots: [],
    frames: [],
    sprite: null,
    snapshots: [],
    task: null,
  };
  const newest = [...state.tasks].reverse().find((task) => task.postId === post.id);
  return { post, page: toPageRef(page), ...facts, task: newest ?? facts.task };
}

function storePost(db: MockDb, state: MockResearchPosts, post: ResearchPost) {
  state.posts = state.posts.map((entry) => (entry.id === post.id ? post : entry));
  publish(db, { type: "research.post.updated", payload: { post } });
}

function matches(text: string | null, words: string): boolean {
  return (text ?? "").toLowerCase().includes(words.toLowerCase());
}

const SORTS = {
  recent: (a: ResearchPost, b: ResearchPost) =>
    (b.postedAt ?? b.firstSeenAt).localeCompare(a.postedAt ?? a.firstSeenAt),
  outlier: (a: ResearchPost, b: ResearchPost) => (b.outlierScore ?? -1) - (a.outlierScore ?? -1),
  views: (a: ResearchPost, b: ResearchPost) => (b.views ?? -1) - (a.views ?? -1),
};

export function createResearchPostHandlers(db: MockDb) {
  const state = () => mockResearchPostsOf(db);

  return [
    http.get(path("research.posts.list"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const url = new URL(request.url);
      const parsed = ResearchPostsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return invalid(parsed.error);
      const query = parsed.data;
      const rows = state();
      const offset = query.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;
      const limit = query.limit ?? 50;
      const words = query.q;
      const matching = rows.posts
        .filter((post) => workspaceOf(rows, post) === params.workspaceId)
        .filter((post) => !query.pageId || post.accountId === query.pageId)
        .filter((post) => !query.platform || post.platform === query.platform)
        .filter((post) => !query.kind || post.kind === query.kind)
        .filter(
          (post) =>
            query.minOutlier === undefined ||
            (post.outlierScore !== null && post.outlierScore >= query.minOutlier),
        )
        .filter((post) => !query.since || (post.postedAt !== null && post.postedAt >= query.since))
        .filter((post) => query.extracted === undefined || post.hasIntel === query.extracted)
        .filter(
          (post) =>
            !words ||
            matches(post.caption, words) ||
            matches(post.hook, words) ||
            matches(rows.facts[post.id]?.intel?.transcript ?? null, words),
        )
        .sort(SORTS[query.sort ?? "recent"]);
      const items = matching.slice(offset, offset + limit);
      const next = offset + limit < matching.length ? String(offset + limit) : null;
      return HttpResponse.json({ items, nextCursor: next });
    }),

    http.post(path("research.posts.extract"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = ExtractResearchPostsRequestSchema.safeParse(await request.json());
      if (!parsed.success) return invalid(parsed.error);
      const rows = state();
      const posts = parsed.data.videoIds.map((id) => rows.posts.find((post) => post.id === id));
      if (posts.some((post) => post === undefined)) return notFound();
      const workspaces = new Set(posts.map((post) => post && workspaceOf(rows, post)));
      if (workspaces.size > 1) {
        return apiError(400, "validation_failed", "Pick posts of one workspace.");
      }
      const now = Date.now();
      const results: ExtractResearchPostsResponse["results"] = [];
      for (const post of posts as ResearchPost[]) {
        const current = detailOf(rows, post)?.task ?? null;
        if (post.kind === "image" || post.kind === "text" || post.extractStatus === "skipped") {
          results.push({ videoId: post.id, outcome: "skipped", task: null });
        } else if (post.extractStatus === "queued" || post.extractStatus === "running") {
          results.push({ videoId: post.id, outcome: "reused", task: current });
        } else if (post.extractStatus === "done" && !parsed.data.force) {
          results.push({ videoId: post.id, outcome: "already_done", task: null });
        } else {
          const task = mockResearchTask(
            {
              id: mockId(),
              workspaceId: workspaceOf(rows, post) ?? "",
              pageId: post.accountId,
              postId: post.id,
              label: `Extract ${post.externalId}`,
              status: "queued",
              wait: { reason: "busy", ahead: 0 },
              createdAt: new Date(now).toISOString(),
            },
            now,
          );
          rows.tasks.push(task);
          storePost(db, rows, {
            ...post,
            extractStatus: "queued",
            extractError: null,
            updatedAt: task.createdAt,
          });
          publish(db, { type: "research.task.updated", payload: { task } });
          results.push({ videoId: post.id, outcome: "queued", task });
        }
      }
      return HttpResponse.json({ results });
    }),

    http.get(path("research.posts.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = state();
      const post = rows.posts.find((entry) => entry.id === params.id);
      const detail = post ? detailOf(rows, post) : null;
      return detail ? HttpResponse.json(detail) : notFound();
    }),

    http.post(path("research.posts.toKnowledge"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const rows = state();
      const post = rows.posts.find((entry) => entry.id === params.id);
      const workspaceId = post ? workspaceOf(rows, post) : null;
      if (!post || !workspaceId) return notFound();
      const known = rows.references[post.id];
      if (known && db.kbEntries.some((entry) => entry.id === known)) {
        return HttpResponse.json({ entryId: known, created: false });
      }
      const platform = (RESEARCH_PLATFORMS as readonly string[]).includes(post.platform)
        ? post.platform
        : "other";
      const entry = mockKbEntry({
        workspaceId,
        kind: "reference",
        title: post.caption?.split("\n")[0]?.slice(0, 120) || `Post by @${post.handle}`,
        sourceUrl: post.url,
        bodyMd: post.caption ?? "",
        tags: ["research"],
        reference: mockReferenceDetail({
          url: post.url ?? "",
          platform,
          author: `@${post.handle}`,
        }),
      });
      db.kbEntries.push(entry);
      rows.references[post.id] = entry.id;
      return HttpResponse.json({ entryId: entry.id, created: true });
    }),

    http.post(path("research.posts.toProject"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = CreateProjectFromResearchPostRequestSchema.safeParse(await request.json());
      if (!parsed.success) return invalid(parsed.error);
      const rows = state();
      const post = rows.posts.find((entry) => entry.id === params.id);
      const workspaceId = post ? workspaceOf(rows, post) : null;
      if (!post || !workspaceId) return notFound();
      const studio = mockStudioOf(db);
      const { clientRequestId } = parsed.data;
      const earlier = clientRequestId ? rows.projectRequests[clientRequestId] : undefined;
      const reused = earlier
        ? studio.projects.find((project) => project.id === earlier)
        : undefined;
      if (reused) return HttpResponse.json({ project: reused, reused: true }, { status: 201 });
      const project = mockStudioProject({
        id: mockId(),
        workspaceId,
        title: parsed.data.title ?? `${post.kind ?? "Post"} in the style of @${post.handle}`,
        brief: parsed.data.brief ?? null,
        createdBy: db.user.id,
      });
      studio.projects.push(project);
      if (clientRequestId) rows.projectRequests[clientRequestId] = project.id;
      rows.projectResearch[project.id] = {
        inspiredBy: [post],
        related: rows.posts
          .filter((entry) => entry.id !== post.id && entry.accountId === post.accountId)
          .filter((entry) => entry.hasIntel)
          .slice(0, 5),
      };
      publish(db, { type: "studio.project.updated", payload: { project } });
      return HttpResponse.json({ project, reused: false }, { status: 201 });
    }),

    http.get(path("studio.projects.research"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const studio = mockStudioOf(db);
      if (!studio.projects.some((project) => project.id === params.id)) {
        return apiError(404, "not_found", "That project does not exist.");
      }
      return HttpResponse.json(
        state().projectResearch[String(params.id)] ?? { inspiredBy: [], related: [] },
      );
    }),
  ];
}
