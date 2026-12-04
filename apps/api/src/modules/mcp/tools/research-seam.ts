import type {
  AssetStatus,
  CreateResearchScanRequest,
  ExtractResearchPostsRequest,
  ExtractResearchPostsResponse,
  PostIntel,
  ProfileListing,
  PutWorkspaceNicheRequest,
  ResearchExtractPolicy,
  ResearchPage,
  ResearchPageDetail,
  ResearchPageSchedule,
  ResearchPagesQuery,
  ResearchPlatform,
  ResearchPost,
  ResearchPostDetail,
  ResearchPostsQuery,
  ResearchRefreshCadence,
  ResearchScan,
  ResearchSearchHit,
  ResearchTask,
  ResearchTaskKind,
  ResearchUsage,
  UploadInstructions,
  WorkspaceNiche,
} from "@loomcast/contracts";
import type { StudioActor } from "../../studio/actor";
import { McpToolError } from "./registry";
import type { RunRequestOrigin } from "./studio";

/**
 * The research task a job token's `research.run` job works on, as the ingest tools checked it:
 * the task exists, its `job_id` is the caller's job, its kind fits the tool and it has not ended.
 * The service re-checks the status under its own row lock before writing.
 */
export interface ResearchTaskRef {
  id: string;
  workspaceId: string;
  kind: ResearchTaskKind;
  /** The page (`research_accounts.id`) the task lists or whose post it extracts. */
  pageId: string;
  /** The post (`research_videos.id`) of an `extract` task; null for `list`. */
  postId: string | null;
  jobId: string;
}

export interface ResearchFrameUpload {
  frame: "cover" | "sprite";
  mime: "image/webp";
  bytes: number;
  sha256: string;
  width: number;
  height: number;
}

/**
 * What the phase 3 research tools need from the research service (workstream A,
 * `modules/research/**`). Every method works on rows the caller may already touch: the tools
 * resolve and bind the workspace (and, for ingest, the task) before calling.
 *
 * TODO(A): replace `researchIntelSeam` with the research service once A's pages, posts, tasks,
 * ingest, frames, niche, usage and research search land, and drop this file if A's service
 * exposes these calls under the same shapes.
 */
export interface ResearchIntelPort {
  addPage(
    workspaceId: string,
    request: {
      input: string;
      platform?: ResearchPlatform;
      refreshCadence?: ResearchRefreshCadence;
      extractPolicy?: ResearchExtractPolicy;
    },
    actor: StudioActor,
  ): Promise<{ page: ResearchPage; created: boolean }>;
  getPage(pageId: string): Promise<ResearchPageDetail | null>;
  listPages(workspaceId: string, query: ResearchPagesQuery): Promise<ResearchPage[]>;
  pageSchedule(pageId: string): Promise<ResearchPageSchedule | null>;
  scanPage(
    pageId: string,
    request: CreateResearchScanRequest,
    actor: StudioActor,
  ): Promise<ResearchScan>;
  searchPosts(
    workspaceId: string,
    query: ResearchPostsQuery,
  ): Promise<{ posts: ResearchPost[]; nextCursor: string | null }>;
  getPost(videoId: string): Promise<ResearchPostDetail | null>;
  /** The posts of one workspace; the tool has checked they all belong to it. */
  extractPosts(
    workspaceId: string,
    request: ExtractResearchPostsRequest,
    actor: StudioActor,
    /** Asked for in Chat (`conversationId` hears when the tasks end) or by an MCP client. */
    origin: RunRequestOrigin,
  ): Promise<ExtractResearchPostsResponse>;
  getTask(taskId: string): Promise<ResearchTask | null>;
  usage(workspaceId: string): Promise<ResearchUsage>;
  setNiche(
    workspaceId: string,
    niche: PutWorkspaceNicheRequest,
    actor: StudioActor,
  ): Promise<WorkspaceNiche>;
  /** `actor` is the job token's: the service checks it against the task again as it writes. */
  ingestListing(
    task: ResearchTaskRef,
    listing: ProfileListing,
    actor: StudioActor,
  ): Promise<{
    pageId: string;
    created: number;
    updated: number;
    snapshots: number;
    queuedExtractions: number;
  }>;
  ingestIntel(
    task: ResearchTaskRef,
    intel: PostIntel,
    actor: StudioActor,
  ): Promise<{ videoId: string; written: boolean }>;
  /** Refuses a sprite over the workspace's frames budget with `409 frames_budget`. */
  putFrame(
    task: ResearchTaskRef,
    frame: ResearchFrameUpload,
    actor: StudioActor,
  ): Promise<{ assetId: string; upload: UploadInstructions | null }>;
  finalizeFrames(
    task: ResearchTaskRef,
    assetIds: readonly string[],
    actor: StudioActor,
  ): Promise<{ frames: { assetId: string; frame: "cover" | "sprite"; status: AssetStatus }[] }>;
  /**
   * Research posts whose caption, hook or transcript match `q`, best first, within one workspace
   * or, when `workspaceId` is left out, every workspace. Hits carry their web address in `path`.
   */
  searchResearch(query: {
    q: string;
    workspaceId?: string;
    limit: number;
  }): Promise<ResearchSearchHit[]>;
}

/**
 * Stands in for the research service until workstream A serves pages, posts, tasks and ingest.
 * Every call answers `unavailable`, so a client is told plainly instead of getting empty data.
 *
 * TODO(A): once `researchCoreFor(deps)` lands, `tools/index.ts` wires
 * `researchIntelFromCore(researchCoreFor(deps))` in its place and this function goes.
 */
export function researchIntelSeam(): ResearchIntelPort {
  const unavailable = (): never => {
    throw new McpToolError(
      "unavailable",
      "Research pages and posts are not served by this server yet.",
    );
  };
  return {
    addPage: async () => unavailable(),
    getPage: async () => unavailable(),
    listPages: async () => unavailable(),
    pageSchedule: async () => unavailable(),
    scanPage: async () => unavailable(),
    searchPosts: async () => unavailable(),
    getPost: async () => unavailable(),
    extractPosts: async () => unavailable(),
    getTask: async () => unavailable(),
    usage: async () => unavailable(),
    setNiche: async () => unavailable(),
    ingestListing: async () => unavailable(),
    ingestIntel: async () => unavailable(),
    putFrame: async () => unavailable(),
    finalizeFrames: async () => unavailable(),
    searchResearch: async () => unavailable(),
  };
}

type Maybe<T> = Promise<T | null>;

/**
 * The part of workstream A's `ResearchCore` (`modules/research/core.ts`, published in the phase 3
 * context) the MCP tools use, written structurally so this file does not import it before it
 * lands. TODO(A): replace with `Pick<ResearchCore, …>` once `ResearchCore` is exported.
 */
export interface ResearchCoreForMcp {
  niche: {
    put(
      workspaceId: string,
      input: PutWorkspaceNicheRequest,
      actor: StudioActor,
    ): Maybe<WorkspaceNiche>;
  };
  pages: {
    list(workspaceId: string, query?: ResearchPagesQuery): Maybe<ResearchPage[]>;
    add(
      workspaceId: string,
      input: {
        input: string;
        platform?: ResearchPlatform;
        refreshCadence?: ResearchRefreshCadence;
        extractPolicy?: ResearchExtractPolicy;
      },
      actor: StudioActor,
    ): Maybe<{ page: ResearchPage; created: boolean }>;
    detail(id: string): Maybe<ResearchPageDetail>;
    schedule(id: string): Maybe<ResearchPageSchedule>;
  };
  posts: {
    list(
      workspaceId: string,
      query: ResearchPostsQuery,
    ): Maybe<{ items: ResearchPost[]; nextCursor: string | null }>;
    get(id: string): Maybe<ResearchPostDetail>;
    extract(
      input: ExtractResearchPostsRequest,
      actor: StudioActor,
      options?: { interactive?: boolean },
    ): Promise<ExtractResearchPostsResponse>;
    search(input: {
      workspaceId?: string;
      query: string;
      limit?: number;
    }): Promise<ResearchSearchHit[]>;
  };
  scans: {
    create(
      pageId: string,
      input: CreateResearchScanRequest,
      actor: StudioActor,
    ): Maybe<ResearchScan>;
  };
  tasks: { get(id: string): Maybe<ResearchTask> };
  ingest: {
    listing(
      taskId: string,
      listing: ProfileListing,
      actor: StudioActor,
    ): ReturnType<ResearchIntelPort["ingestListing"]>;
    intel(
      taskId: string,
      intel: PostIntel,
      actor: StudioActor,
    ): ReturnType<ResearchIntelPort["ingestIntel"]>;
    putFrame(
      taskId: string,
      input: ResearchFrameUpload,
      actor: StudioActor,
    ): ReturnType<ResearchIntelPort["putFrame"]>;
    finalizeFrames(
      taskId: string,
      assetIds: string[],
      actor: StudioActor,
    ): ReturnType<ResearchIntelPort["finalizeFrames"]>;
  };
  usage: { get(workspaceId: string): Maybe<ResearchUsage> };
}

/** The research tools' port over A's research core. A null for a workspace is `not_found`. */
export function researchIntelFromCore(core: ResearchCoreForMcp): ResearchIntelPort {
  const workspaceMissing = (): never => {
    throw new McpToolError("not_found", "No workspace has that id or slug.");
  };
  const pageMissing = (): never => {
    throw new McpToolError("not_found", "No research page has that id.");
  };
  return {
    addPage: async (workspaceId, request, actor) =>
      (await core.pages.add(workspaceId, request, actor)) ?? workspaceMissing(),
    getPage: (pageId) => core.pages.detail(pageId),
    listPages: async (workspaceId, query) =>
      (await core.pages.list(workspaceId, query)) ?? workspaceMissing(),
    pageSchedule: (pageId) => core.pages.schedule(pageId),
    scanPage: async (pageId, request, actor) =>
      (await core.scans.create(pageId, request, actor)) ?? pageMissing(),
    async searchPosts(workspaceId, query) {
      const page = (await core.posts.list(workspaceId, query)) ?? workspaceMissing();
      return { posts: page.items, nextCursor: page.nextCursor };
    },
    getPost: (videoId) => core.posts.get(videoId),
    // TODO(A): the core takes no conversation yet; Chat's extractions should be filed under
    // `origin.conversationId` so the conversation hears when their tasks end.
    extractPosts: (_workspaceId, request, actor, _origin) =>
      core.posts.extract(request, actor, { interactive: true }),
    getTask: (taskId) => core.tasks.get(taskId),
    usage: async (workspaceId) => (await core.usage.get(workspaceId)) ?? workspaceMissing(),
    setNiche: async (workspaceId, niche, actor) =>
      (await core.niche.put(workspaceId, niche, actor)) ?? workspaceMissing(),
    ingestListing: (task, listing, actor) => core.ingest.listing(task.id, listing, actor),
    ingestIntel: (task, intel, actor) => core.ingest.intel(task.id, intel, actor),
    putFrame: (task, frame, actor) => core.ingest.putFrame(task.id, frame, actor),
    finalizeFrames: (task, assetIds, actor) =>
      core.ingest.finalizeFrames(task.id, [...assetIds], actor),
    searchResearch: ({ q, workspaceId, limit }) =>
      core.posts.search({ query: q, limit, ...(workspaceId === undefined ? {} : { workspaceId }) }),
  };
}
