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
import type { ResearchCore } from "../../research";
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
 * `researchIntelFromCore` serves it from the research core; tests put fakes in its place.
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

/** The part of the research core (`modules/research/core.ts`) the MCP tools use. */
export interface ResearchCoreForMcp {
  niche: Pick<ResearchCore["niche"], "put">;
  pages: Pick<ResearchCore["pages"], "list" | "add" | "detail" | "schedule">;
  posts: Pick<ResearchCore["posts"], "list" | "get" | "extract" | "search">;
  scans: Pick<ResearchCore["scans"], "create">;
  tasks: Pick<ResearchCore["tasks"], "get">;
  ingest: Pick<ResearchCore["ingest"], "listing" | "intel" | "putFrame" | "finalizeFrames">;
  usage: Pick<ResearchCore["usage"], "get">;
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
    // Chat's extractions are filed under its conversation, so it hears when their tasks end;
    // without one the core looks up the conversation of the caller's chat job.
    extractPosts: (_workspaceId, request, actor, origin) =>
      core.posts.extract(request, actor, {
        interactive: true,
        ...(origin.conversationId === undefined ? {} : { conversationId: origin.conversationId }),
      }),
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
