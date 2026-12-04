import {
  type ApiError,
  CreateResearchPagesRequestSchema,
  CreateResearchScanRequestSchema,
  DropResearchFramesRequestSchema,
  ExtractResearchPostsRequestSchema,
  isActiveResearchScanStatus,
  isActiveStudioRunStatus,
  PutWorkspaceNicheRequestSchema,
  parseResearchProfile,
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_BREAKOUTS_PER_LISTING,
  RESEARCH_BUDGETS,
  type ResearchLandscape,
  type ResearchPage,
  type ResearchPageDetail,
  type ResearchPageHistory,
  type ResearchPageSchedule,
  ResearchPagesQuerySchema,
  type ResearchPost,
  ResearchPostsQuerySchema,
  type ResearchScan,
  type ResearchScanKind,
  type ResearchScanSummary,
  type ResearchScheduleCell,
  type ResearchTask,
  ResearchTasksQuerySchema,
  type ResearchUsage,
  type ResearchWeekChange,
  researchRelevance,
  routes,
  type StudioRunWait,
  UpdateResearchPageRequestSchema,
  UpdateResearchSettingsRequestSchema,
  type WorkspaceNiche,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { z } from "zod";
import { type MockDb, mockId, publish } from "./db";
import {
  type MockResearch,
  mockEmptyNiche,
  mockResearchPage,
  mockResearchTask,
  mockResearchUsage,
  researchSeed,
} from "./research";

// The mock API of Research (spec 9a) over the fixtures in `research.ts`: the niche, the
// landscape, pages with their profile, the posts a page profile lists, tasks, scans and usage.
// It answers like the API: `400 validation_failed` with a path, `409 conflict` with a reason, and
// the live events the server publishes after each write. The posts workstream adds the post page,
// "Save to Knowledge" and "Start a project" over the same rows (`mockResearchOf`).

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json<ApiError>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");
const notFound = (what: string) => apiError(404, "not_found", `No ${what} has that id.`);

function invalid(error: z.ZodError) {
  return apiError(
    400,
    "validation_failed",
    error.issues[0]?.message ?? "The request is not valid.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

function conflict(reason: string, message: string, details: Record<string, unknown> = {}) {
  return apiError(409, "conflict", message, { reason, ...details });
}

/** The research rows the mock API keeps for one db. */
export interface MockResearchStore {
  niches: Map<string, WorkspaceNiche>;
  pages: ResearchPage[];
  /** What a page profile shows beside the page, by page id. */
  details: Map<string, Omit<ResearchPageDetail, "page">>;
  histories: Map<string, ResearchPageHistory>;
  schedules: Map<string, ResearchPageSchedule>;
  posts: ResearchPost[];
  tasks: ResearchTask[];
  scans: ResearchScan[];
  usage: Map<string, ResearchUsage>;
  /** "This week" of the landscape, by workspace id. */
  thisWeek: Map<string, ResearchWeekChange[]>;
}

function emptyStore(): MockResearchStore {
  return {
    niches: new Map(),
    pages: [],
    details: new Map(),
    histories: new Map(),
    schedules: new Map(),
    posts: [],
    tasks: [],
    scans: [],
    usage: new Map(),
    thisWeek: new Map(),
  };
}

const researchByDb = new WeakMap<MockDb, MockResearchStore>();

/** The research rows behind the mock API of `db`; empty until a test or the demo seeds them. */
export function mockResearchOf(db: MockDb): MockResearchStore {
  let store = researchByDb.get(db);
  if (!store) {
    store = emptyStore();
    researchByDb.set(db, store);
  }
  return store;
}

/**
 * Puts the fixtures of `researchSeed` behind the mock API of `db`, in `workspaceId`: every page
 * state, the TikTok page's profile, posts, tasks and scans, and the usage.
 */
export function seedResearch(db: MockDb, workspaceId: string, seed: MockResearch) {
  const store = mockResearchOf(db);
  const pages = Object.values(seed.pages);
  store.niches.set(workspaceId, seed.niche);
  store.pages.push(...pages);
  const { page, ...detail } = seed.pageDetail;
  store.details.set(page.id, detail);
  store.histories.set(page.id, seed.history);
  store.schedules.set(page.id, seed.schedule);
  store.schedules.set(seed.scheduleWithoutTimes.pageId, seed.scheduleWithoutTimes);
  store.posts.push(...Object.values(seed.posts));
  store.tasks.push(
    ...Object.values(seed.tasks.waiting),
    ...Object.values(seed.tasks.failed),
    seed.tasks.listRunning,
    seed.tasks.extractRunning,
    seed.tasks.succeeded,
    seed.tasks.succeededWithWarning,
    seed.tasks.cancelled,
  );
  store.scans.push(seed.scans.active, seed.scans.done, seed.scans.partial);
  store.usage.set(workspaceId, seed.usage);
  store.thisWeek.set(workspaceId, seed.landscape.thisWeek);
  return store;
}

/** Mock mode: the research fixtures in the first workspace. */
export function seedResearchDemo(db: MockDb, now = Date.now()) {
  const workspace = db.workspaces[0];
  if (workspace) seedResearch(db, workspace.id, researchSeed(workspace.id, now));
}

/** Stores a page's new state and publishes it, like the API after every change of a page. */
export function saveMockResearchPage(db: MockDb, page: ResearchPage): ResearchPage {
  const store = mockResearchOf(db);
  const index = store.pages.findIndex((entry) => entry.id === page.id);
  if (index === -1) store.pages.push(page);
  else store.pages[index] = page;
  publish(db, { type: "research.page.updated", payload: { page } });
  return page;
}

export function saveMockResearchTask(db: MockDb, task: ResearchTask): ResearchTask {
  const store = mockResearchOf(db);
  const index = store.tasks.findIndex((entry) => entry.id === task.id);
  if (index === -1) store.tasks.unshift(task);
  else store.tasks[index] = task;
  publish(db, { type: "research.task.updated", payload: { task } });
  return task;
}

export function saveMockResearchScan(db: MockDb, scan: ResearchScan): ResearchScan {
  const store = mockResearchOf(db);
  const index = store.scans.findIndex((entry) => entry.id === scan.id);
  if (index === -1) store.scans.unshift(scan);
  else store.scans[index] = scan;
  publish(db, { type: "research.scan.updated", payload: { scan } });
  return scan;
}

export function saveMockResearchPost(db: MockDb, post: ResearchPost): ResearchPost {
  const store = mockResearchOf(db);
  const index = store.posts.findIndex((entry) => entry.id === post.id);
  if (index === -1) store.posts.push(post);
  else store.posts[index] = post;
  publish(db, { type: "research.post.updated", payload: { post } });
  return post;
}

export function scanSummary(scan: ResearchScan): ResearchScanSummary {
  return {
    id: scan.id,
    kind: scan.kind,
    status: scan.status,
    counts: scan.counts,
    createdAt: scan.createdAt,
  };
}

/** Pages a person sees on the map and in "Study first": tracked ones, paused included. */
function onMap(page: ResearchPage): boolean {
  return page.status === "active" || page.status === "paused";
}

/** The page's newest breakout, for "Study first". */
function lastBreakout(store: MockResearchStore, pageId: string): ResearchPost | null {
  return (
    store.posts
      .filter(
        (post) =>
          post.accountId === pageId && (post.outlierScore ?? 0) >= RESEARCH_BREAKOUT_OUTLIER,
      )
      .sort(
        (a, b) =>
          (b.postedAt ?? "").localeCompare(a.postedAt ?? "") ||
          (b.outlierScore ?? 0) - (a.outlierScore ?? 0),
      )[0] ?? null
  );
}

/** The landscape the API computes: the map, "Study first" by relevance × log(median views). */
export function mockLandscape(db: MockDb, workspaceId: string): ResearchLandscape {
  const store = mockResearchOf(db);
  const pages = store.pages.filter((page) => page.workspaceId === workspaceId && onMap(page));
  const ref = (page: ResearchPage) => ({
    id: page.id,
    platform: page.platform,
    handle: page.handle,
    displayName: page.displayName,
    profileUrl: page.profileUrl,
    followers: page.followers,
    medianViews: page.medianViews,
    status: page.status,
    listLimits: page.listLimits,
  });
  const studyFirst = pages
    .filter((page) => page.relevance !== null && (page.medianViews ?? 0) > 1)
    .map((page) => ({
      page: ref(page),
      score: (page.relevance ?? 0) * Math.log10(page.medianViews ?? 1),
      lastBreakout: lastBreakout(store, page.id),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  return {
    niche: store.niches.get(workspaceId) ?? mockEmptyNiche(workspaceId),
    points: pages.map((page) => ({
      page: ref(page),
      relevance: page.relevance,
      medianViews: page.medianViews,
      followers: page.followers,
      breakoutRate: page.breakoutRate,
      postsPerWeek: page.postsPerWeek,
      lastBreakoutAt: page.lastBreakoutAt,
    })),
    studyFirst,
    thisWeek: store.thisWeek.get(workspaceId) ?? [],
  };
}

/** Monday 0 to Sunday 6, from a UTC time. */
function weekday(at: string): number {
  return (new Date(at).getUTCDay() + 6) % 7;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** A schedule from the page's posts with times, in UTC, for pages the fixtures don't cover. */
function scheduleFromPosts(store: MockResearchStore, page: ResearchPage): ResearchPageSchedule {
  const timed = store.posts.filter(
    (post) => post.accountId === page.id && post.postedAt !== null && !post.postedAtApprox,
  );
  const outliers = new Map<string, number[]>();
  for (const post of timed) {
    const at = post.postedAt as string;
    const key = `${weekday(at)}:${new Date(at).getUTCHours()}`;
    outliers.set(key, [...(outliers.get(key) ?? []), post.outlierScore ?? 0]);
  }
  const cells: ResearchScheduleCell[][] = Array.from({ length: 7 }, (_, day) =>
    Array.from({ length: 24 }, (_, hour) => {
      const list = outliers.get(`${day}:${hour}`) ?? [];
      return { posts: list.length, medianOutlier: median(list) };
    }),
  );
  return {
    pageId: page.id,
    timeZone: "UTC",
    hasTimes: timed.length > 0,
    cells,
    postsPerWeek: page.postsPerWeek,
    typicalGapHours: null,
    breakoutRate: page.breakoutRate,
  };
}

/** Why a new task waits: for any Mac when one is online, for a Mac to connect otherwise. */
function newTaskWait(db: MockDb): StudioRunWait {
  return db.devices.some((device) => device.online && device.revokedAt === null)
    ? { reason: "busy", ahead: 0 }
    : { reason: "no_agent" };
}

/** A cursor that is the offset of the next row. */
function paginate<T>(rows: T[], cursor: string | undefined, limit = 50) {
  const start = cursor ? Number(cursor) || 0 : 0;
  const items = rows.slice(start, start + limit);
  const next = start + limit;
  return { items, nextCursor: next < rows.length ? String(next) : null };
}

function queryOf(request: Request): Record<string, string> {
  return Object.fromEntries(new URL(request.url).searchParams);
}

const PAGE_SORTS: Record<string, (page: ResearchPage) => number> = {
  relevance: (page) => page.relevance ?? -1,
  followers: (page) => page.followers ?? -1,
  median_views: (page) => page.medianViews ?? -1,
  posts_per_week: (page) => page.postsPerWeek ?? -1,
  last_listed: (page) => (page.lastListedAt ? Date.parse(page.lastListedAt) : -1),
};

export function createResearchHandlers(db: MockDb) {
  const store = () => mockResearchOf(db);
  const findWorkspace = (id: unknown) => db.workspaces.find((workspace) => workspace.id === id);
  const findPage = (id: unknown) => store().pages.find((page) => page.id === id);
  const findTask = (id: unknown) => store().tasks.find((task) => task.id === id);
  const findScan = (id: unknown) => store().scans.find((scan) => scan.id === id);
  const workspaceOfPost = (post: ResearchPost) => findPage(post.accountId)?.workspaceId;
  const usageOf = (workspaceId: string) => {
    const usage = store().usage.get(workspaceId) ?? mockResearchUsage();
    store().usage.set(workspaceId, usage);
    return usage;
  };
  const setUsage = (workspaceId: string, usage: ResearchUsage) => {
    store().usage.set(workspaceId, usage);
    publish(db, { type: "research.usage.changed", payload: { workspaceId, usage } });
    return usage;
  };

  /** Starts a scan or a refresh: its listing task is queued and the page shows it. */
  const startScan = (
    page: ResearchPage,
    kind: ResearchScanKind,
    requested: ResearchScan["requested"],
  ) => {
    const now = new Date().toISOString();
    const scan = saveMockResearchScan(db, {
      id: mockId(),
      workspaceId: page.workspaceId,
      pageId: page.id,
      kind,
      status: "listing",
      requested,
      counts: { listed: 0, picked: 0, extracted: 0, failed: 0 },
      reportEntryId: null,
      error: null,
      createdAt: now,
      finishedAt: null,
    });
    saveMockResearchTask(
      db,
      mockResearchTask({
        id: mockId(),
        workspaceId: page.workspaceId,
        pageId: page.id,
        scanId: scan.id,
        kind: "list",
        label: `List @${page.handle}`,
        status: "queued",
        wait: newTaskWait(db),
        createdAt: now,
      }),
    );
    saveMockResearchPage(db, { ...page, activeScan: scanSummary(scan), updatedAt: now });
    return scan;
  };

  return [
    // Niche
    http.get(path("niche.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      return HttpResponse.json(store().niches.get(id) ?? mockEmptyNiche(id));
    }),

    http.put(path("niche.put"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      const parsed = PutWorkspaceNicheRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const niche: WorkspaceNiche = {
        workspaceId: id,
        statement: parsed.data.statement || null,
        keywords: parsed.data.keywords,
        topics: parsed.data.topics,
        audience: parsed.data.audience || null,
        exclusions: parsed.data.exclusions,
        updatedBy: db.user.id,
        updatedAt: new Date().toISOString(),
      };
      store().niches.set(id, niche);
      return HttpResponse.json(niche);
    }),

    http.get(path("research.landscape"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      return HttpResponse.json(mockLandscape(db, id));
    }),

    // Pages
    http.get(path("research.pages.list"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = ResearchPagesQuerySchema.safeParse(queryOf(request));
      if (!parsed.success) return invalid(parsed.error);
      const { status, platform, q, sort = "relevance" } = parsed.data;
      const text = q?.toLowerCase();
      const by = PAGE_SORTS[sort] ?? PAGE_SORTS.relevance;
      const items = store()
        .pages.filter(
          (page) =>
            page.workspaceId === params.workspaceId &&
            (status === undefined || page.status === status) &&
            (platform === undefined || page.platform === platform) &&
            (text === undefined ||
              page.handle.includes(text) ||
              (page.displayName ?? "").toLowerCase().includes(text)),
        )
        .sort((a, b) => (by ? by(b) - by(a) : 0) || a.handle.localeCompare(b.handle));
      return HttpResponse.json({ items });
    }),

    http.post(path("research.pages.create"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const workspace = findWorkspace(params.workspaceId);
      if (!workspace) return notFound("workspace");
      const parsed = CreateResearchPagesRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const existing = store().pages.filter((page) => page.workspaceId === workspace.id);
      const profiles = parsed.data.pages.map(
        (line) =>
          parseResearchProfile(line.input, line.platform) as NonNullable<
            ReturnType<typeof parseResearchProfile>
          >,
      );
      const seen = new Set(existing.map((page) => `${page.platform}:${page.handle}`));
      for (const [index, profile] of profiles.entries()) {
        const key = `${profile.platform}:${profile.handle}`;
        if (seen.has(key)) {
          return conflict("duplicate", `The workspace already has @${profile.handle}.`, { index });
        }
        seen.add(key);
      }
      if (existing.length + profiles.length > RESEARCH_BUDGETS.pagesPerWorkspace) {
        return conflict(
          "limit",
          `A workspace keeps at most ${RESEARCH_BUDGETS.pagesPerWorkspace} pages.`,
        );
      }
      const now = new Date().toISOString();
      const pages = profiles.map((profile) => {
        const page = saveMockResearchPage(
          db,
          mockResearchPage({
            id: mockId(),
            workspaceId: workspace.id,
            platform: profile.platform,
            handle: profile.handle,
            profileUrl: profile.profileUrl,
            displayName: null,
            verified: null,
            followers: null,
            following: null,
            postsCount: null,
            refreshCadence: parsed.data.refreshCadence ?? "weekly",
            extractPolicy: parsed.data.extractPolicy ?? "breakouts",
            nextRefreshAt: profile.platform === "facebook" ? null : now,
            lastListedAt: null,
            listSource: null,
            lastListedDevice: null,
            postsPerWeek: null,
            medianViews: null,
            medianLikes: null,
            engagementRate: null,
            breakoutRate: null,
            breakouts90d: 0,
            lastBreakoutAt: null,
            followersTrend: [],
            relevance: null,
            relevanceParts: {
              topics: null,
              keywords: null,
              formats: null,
              judged: null,
              reason: null,
            },
            postCount: 0,
            createdAt: now,
            updatedAt: now,
          }),
        );
        // Facebook gives no listing: its posts are pasted as links.
        if (page.platform !== "facebook") {
          saveMockResearchTask(
            db,
            mockResearchTask({
              id: mockId(),
              workspaceId: workspace.id,
              pageId: page.id,
              kind: "list",
              label: `List @${page.handle}`,
              status: "queued",
              wait: newTaskWait(db),
              createdAt: now,
            }),
          );
        }
        return page;
      });
      const usage = usageOf(workspace.id);
      setUsage(workspace.id, { ...usage, pages: usage.pages + pages.length });
      return HttpResponse.json({ pages }, { status: 201 });
    }),

    http.get(path("research.pages.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      const detail = store().details.get(page.id) ?? {
        followersChange30d: null,
        formats: [],
        lengths: [],
        latestReportEntryId: null,
      };
      return HttpResponse.json({ page, ...detail });
    }),

    http.patch(path("research.pages.update"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      const parsed = UpdateResearchPageRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const { judged, ...rest } = parsed.data;
      let next: ResearchPage = { ...page, updatedAt: new Date().toISOString() };
      for (const [key, value] of Object.entries(rest)) {
        if (value !== undefined) next = { ...next, [key]: value };
      }
      if (judged !== undefined) {
        const relevanceParts = { ...page.relevanceParts, judged };
        next = {
          ...next,
          relevanceParts,
          relevancePinned: judged !== null,
          relevance: researchRelevance(relevanceParts),
        };
      }
      if (next.status === "paused" || next.status === "archived") next.nextRefreshAt = null;
      return HttpResponse.json(saveMockResearchPage(db, next));
    }),

    http.delete(path("research.pages.delete"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      const rows = store();
      for (const task of rows.tasks) {
        if (task.pageId === page.id && isActiveStudioRunStatus(task.status)) {
          saveMockResearchTask(db, {
            ...task,
            status: "cancelled",
            wait: null,
            finishedAt: new Date().toISOString(),
          });
        }
      }
      rows.pages = rows.pages.filter((entry) => entry.id !== page.id);
      rows.posts = rows.posts.filter((post) => post.accountId !== page.id);
      const usage = usageOf(page.workspaceId);
      setUsage(page.workspaceId, { ...usage, pages: Math.max(0, usage.pages - 1) });
      return new HttpResponse(null, { status: 204 });
    }),

    http.get(path("research.pages.history"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      return HttpResponse.json(
        store().histories.get(page.id) ?? {
          pageId: page.id,
          startsOn: null,
          snapshots: [],
          weeks: [],
        },
      );
    }),

    http.get(path("research.pages.schedule"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      return HttpResponse.json(store().schedules.get(page.id) ?? scheduleFromPosts(store(), page));
    }),

    http.post(path("research.pages.scan"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      const parsed = CreateResearchScanRequestSchema.safeParse(
        await request.json().catch(() => ({})),
      );
      if (!parsed.success) return invalid(parsed.error);
      if (page.activeScan && isActiveResearchScanStatus(page.activeScan.status)) {
        return conflict("scan_in_progress", "This page is already being scanned.");
      }
      if (page.platform === "facebook" && !parsed.data.links) {
        return apiError(400, "validation_failed", "Paste links to the Facebook posts to scan.", [
          { path: "links", message: "Paste links to the Facebook posts to scan." },
        ]);
      }
      const scan = startScan(page, "scan", parsed.data);
      return HttpResponse.json(scan, { status: 201 });
    }),

    http.post(path("research.pages.refresh"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const page = findPage(params.id);
      if (!page) return notFound("page");
      if (page.activeScan && isActiveResearchScanStatus(page.activeScan.status)) {
        return conflict("scan_in_progress", "This page is already being scanned.");
      }
      if (page.platform === "facebook") {
        return conflict("manual_source", "Facebook pages are not listed; paste links instead.");
      }
      const scan = startScan(page, "refresh", {
        topN: RESEARCH_BREAKOUTS_PER_LISTING,
        depth: "full",
      });
      return HttpResponse.json(scan, { status: 201 });
    }),

    // Posts: the list a page profile shows, and extraction.
    http.get(path("research.posts.list"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = ResearchPostsQuerySchema.safeParse(queryOf(request));
      if (!parsed.success) return invalid(parsed.error);
      const query = parsed.data;
      const text = query.q?.toLowerCase();
      const rows = store()
        .posts.filter(
          (post) =>
            workspaceOfPost(post) === params.workspaceId &&
            (query.pageId === undefined || post.accountId === query.pageId) &&
            (query.platform === undefined || post.platform === query.platform) &&
            (query.kind === undefined || post.kind === query.kind) &&
            (query.minOutlier === undefined || (post.outlierScore ?? 0) >= query.minOutlier) &&
            (query.since === undefined || (post.postedAt ?? "") >= query.since) &&
            (query.extracted === undefined || post.hasIntel === query.extracted) &&
            (text === undefined ||
              (post.caption ?? "").toLowerCase().includes(text) ||
              (post.hook ?? "").toLowerCase().includes(text)),
        )
        .sort((a, b) => {
          if (query.sort === "outlier") return (b.outlierScore ?? -1) - (a.outlierScore ?? -1);
          if (query.sort === "views") return (b.views ?? -1) - (a.views ?? -1);
          return (b.postedAt ?? "").localeCompare(a.postedAt ?? "");
        });
      return HttpResponse.json(paginate(rows, query.cursor, query.limit));
    }),

    http.post(path("research.posts.extract"), async ({ request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = ExtractResearchPostsRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const posts = parsed.data.videoIds.map((id) => store().posts.find((post) => post.id === id));
      const missing = posts.indexOf(undefined);
      if (missing !== -1) return notFound("post");
      const now = new Date().toISOString();
      const results = (posts as ResearchPost[]).map((post) => {
        const active = store().tasks.find(
          (task) =>
            task.postId === post.id &&
            task.kind === "extract" &&
            isActiveStudioRunStatus(task.status),
        );
        if (active) return { videoId: post.id, outcome: "reused" as const, task: active };
        if (post.kind === "image" || post.kind === "text") {
          return { videoId: post.id, outcome: "skipped" as const, task: null };
        }
        if (post.extractStatus === "done" && !parsed.data.force) {
          return { videoId: post.id, outcome: "already_done" as const, task: null };
        }
        const page = findPage(post.accountId);
        const task = saveMockResearchTask(
          db,
          mockResearchTask({
            id: mockId(),
            workspaceId: page?.workspaceId ?? "",
            pageId: post.accountId,
            postId: post.id,
            kind: "extract",
            label: `Extract ${post.externalId}`,
            status: "queued",
            wait: newTaskWait(db),
            createdAt: now,
          }),
        );
        saveMockResearchPost(db, { ...post, extractStatus: "queued", extractError: null });
        return { videoId: post.id, outcome: "queued" as const, task };
      });
      return HttpResponse.json({ results });
    }),

    // Tasks and scans
    http.get(path("research.tasks.list"), ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const parsed = ResearchTasksQuerySchema.safeParse(queryOf(request));
      if (!parsed.success) return invalid(parsed.error);
      const query = parsed.data;
      const rows = store()
        .tasks.filter(
          (task) =>
            task.workspaceId === params.workspaceId &&
            (query.status === undefined || task.status === query.status) &&
            (query.kind === undefined || task.kind === query.kind) &&
            (query.deviceId === undefined || task.device?.id === query.deviceId) &&
            (query.pageId === undefined || task.pageId === query.pageId) &&
            (query.scanId === undefined || task.scanId === query.scanId),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return HttpResponse.json(paginate(rows, query.cursor, query.limit));
    }),

    http.get(path("research.tasks.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const task = findTask(params.id);
      return task ? HttpResponse.json(task) : notFound("task");
    }),

    http.post(path("research.tasks.cancel"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const task = findTask(params.id);
      if (!task) return notFound("task");
      if (!isActiveStudioRunStatus(task.status)) {
        return conflict("not_active", "This task has already finished.");
      }
      return HttpResponse.json(
        saveMockResearchTask(db, {
          ...task,
          status: "cancelled",
          wait: null,
          finishedAt: new Date().toISOString(),
        }),
      );
    }),

    http.post(path("research.tasks.retryNow"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const task = findTask(params.id);
      if (!task) return notFound("task");
      if (task.status !== "queued" || task.wait?.reason !== "backoff") {
        return conflict("not_waiting", "This task is not waiting to be retried.");
      }
      return HttpResponse.json(
        saveMockResearchTask(db, { ...task, wait: { reason: "busy", ahead: 0 } }),
      );
    }),

    http.get(path("research.scans.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const scan = findScan(params.id);
      if (!scan) return notFound("scan");
      const tasks = store()
        .tasks.filter((task) => task.scanId === scan.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return HttpResponse.json({ scan, tasks });
    }),

    http.post(path("research.scans.cancel"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const scan = findScan(params.id);
      if (!scan) return notFound("scan");
      if (!isActiveResearchScanStatus(scan.status)) {
        return conflict("not_active", "This scan has already finished.");
      }
      const now = new Date().toISOString();
      for (const task of store().tasks) {
        if (task.scanId === scan.id && isActiveStudioRunStatus(task.status)) {
          saveMockResearchTask(db, { ...task, status: "cancelled", wait: null, finishedAt: now });
        }
      }
      const cancelled = saveMockResearchScan(db, { ...scan, status: "cancelled", finishedAt: now });
      const page = findPage(scan.pageId);
      if (page?.activeScan?.id === scan.id) {
        saveMockResearchPage(db, { ...page, activeScan: null, updatedAt: now });
      }
      return HttpResponse.json(cancelled);
    }),

    // Usage and settings
    http.get(path("research.usage"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      return HttpResponse.json(usageOf(id));
    }),

    http.patch(path("research.settings"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      const parsed = UpdateResearchSettingsRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return invalid(parsed.error);
      const usage = usageOf(id);
      return HttpResponse.json(
        setUsage(id, {
          ...usage,
          limits: {
            ...usage.limits,
            ...(parsed.data.listingsPerDay === undefined
              ? {}
              : { listingsPerDay: parsed.data.listingsPerDay }),
            ...(parsed.data.extractionsPerDay === undefined
              ? {}
              : { extractionsPerDay: parsed.data.extractionsPerDay }),
          },
        }),
      );
    }),

    http.post(path("research.frames.drop"), async ({ params, request }) => {
      if (!db.signedIn) return unauthorized();
      const id = String(params.workspaceId);
      if (!findWorkspace(id)) return notFound("workspace");
      const parsed = DropResearchFramesRequestSchema.safeParse(
        await request.json().catch(() => ({})),
      );
      if (!parsed.success) return invalid(parsed.error);
      const usage = usageOf(id);
      const target = Math.floor(usage.limits.framesBytes * 0.9);
      const freedBytes = Math.max(
        0,
        Math.min(usage.framesBytes, parsed.data.freeBytes ?? usage.framesBytes - target),
      );
      const next = setUsage(id, { ...usage, framesBytes: usage.framesBytes - freedBytes });
      // Sprites are at most 250 KiB each.
      return HttpResponse.json({
        droppedSprites: Math.ceil(freedBytes / (250 * 1024)),
        freedBytes,
        usage: next,
      });
    }),
  ];
}
