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
  ingestListing(
    task: ResearchTaskRef,
    listing: ProfileListing,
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
  ): Promise<{ videoId: string; written: boolean }>;
  /** Refuses a sprite over the workspace's frames budget with `409 frames_budget`. */
  putFrame(
    task: ResearchTaskRef,
    frame: ResearchFrameUpload,
  ): Promise<{ assetId: string; upload: UploadInstructions | null }>;
  finalizeFrames(
    task: ResearchTaskRef,
    assetIds: readonly string[],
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
 * TODO(A): delete once `researchIntelFor(deps)` (or its equivalent) exists; `tools/index.ts`
 * wires the real service in its place.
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
