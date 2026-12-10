import { z } from "zod";
import { IdSchema } from "../common";
import { type OAuthProvider, OAuthProviderSchema } from "../enums";
import { PostFormatsOutputSchema } from "../mcp/post-tools";
import { ContentProgressSchema } from "../pipeline/progress";
import { SkillNameSchema } from "../pipeline/skills";
import { ResearchEventSchema } from "../research/events";
import {
  CreateProjectFromResearchIdeaRequestSchema,
  CreateProjectFromResearchIdeaResponseSchema,
  ResearchIdeaRunSchema,
  ResearchIdeaSchema,
  ResearchIdeaSettingsSchema,
  ResearchIdeasQuerySchema,
  ResearchIdeasResponseSchema,
  UpdateResearchIdeaRequestSchema,
  UpdateResearchIdeaSettingsRequestSchema,
} from "../research/ideas";
import { ResearchUsageSchema, UpdateResearchSettingsRequestSchema } from "../research/limits";
import { PutWorkspaceNicheRequestSchema, WorkspaceNicheSchema } from "../research/niche";
import { ResearchPageSchema } from "../research/page";
import { ResearchPostDetailSchema, ResearchPostSchema } from "../research/post";
import {
  CreateResearchScanRequestSchema,
  ResearchScanDetailSchema,
  ResearchScanSchema,
} from "../research/scan";
import { ResearchTaskSchema } from "../research/task";
import { StudioArtifactDetailSchema, StudioArtifactSchema } from "../studio/artifact";
import { StudioCommentSchema } from "../studio/comment";
import { StudioNoteSchema } from "../studio/note";
import { StopStudioPlanRequestSchema, StudioPlanSchema } from "../studio/plan";
import { StudioProjectSchema } from "../studio/project";
import { StudioRunSchema } from "../studio/run";
import { SkillDraftSchema, SkillDraftSummarySchema } from "../studio/skill-draft";
import { StudioSourceSchema } from "../studio/source";
import { StudioStageReviewSchema } from "../studio/stage-review";
import {
  AnalyticsOverviewQuerySchema,
  AnalyticsOverviewSchema,
  ItemAnalyticsSchema,
  PostAnalyticsSchema,
  SeriesAnalyticsQuerySchema,
  SeriesAnalyticsSchema,
} from "./analytics";
import {
  ApiClientSchema,
  CreateApiClientRequestSchema,
  CreateApiClientResponseSchema,
  UpdateApiClientRequestSchema,
} from "./api-clients";
import {
  ApiPostMetricsSchema,
  ApiPostSchema,
  ApiPostWithUploadsSchema,
  ApiV1ChannelSchema,
  ApiV1MeSchema,
  CreateApiPostRequestSchema,
  FinalizeApiPostRequestSchema,
  ListApiPostsQuerySchema,
  RescheduleApiPostRequestSchema,
} from "./api-v1";
import {
  ArchivePreviewSchema,
  ArchiveRunSchema,
  ArchiveRunsQuerySchema,
  ArchiveSettingsSchema,
  ArchiveStorageSchema,
  DiscardAssetRequestSchema,
  DiscardItemMediaRequestSchema,
  DriveBackupStatusSchema,
  DriveCallbackQuerySchema,
  DriveStatusSchema,
  KeptAssetsRequestSchema,
  KeptDeleteResponseSchema,
  KeptPageSchema,
  KeptQuerySchema,
  StartArchiveRunRequestSchema,
  UpdateArchiveSettingsRequestSchema,
  UpdateDriveBackupsRequestSchema,
} from "./archive";
import {
  AssetDetailSchema,
  AssetSchema,
  AssetUrlQuerySchema,
  AssetUrlSchema,
  CreateUploadRequestSchema,
  CreateUploadResponseSchema,
  FinalizeAssetRequestSchema,
  ListItemAssetsQuerySchema,
} from "./assets";
import {
  ChangePasswordRequestSchema,
  LoginRequestSchema,
  MeSchema,
  UpdateClocksRequestSchema,
} from "./auth";
import {
  ApprovalItemsPageSchema,
  ApprovalsInboxSchema,
  ApprovalsPageQuerySchema,
  ApprovalsQuerySchema,
  CalendarQuerySchema,
  CalendarResponseSchema,
  CreatePostRequestSchema,
  MissedPostsPageSchema,
  ReschedulePostRequestSchema,
  ScheduledPostSchema,
} from "./calendar";
import {
  ChannelSchema,
  CreateChannelRequestSchema,
  SeriesChannelsSchema,
  UpdateChannelRequestSchema,
  UpdateSeriesChannelsRequestSchema,
} from "./channels";
import { CursorPageQuerySchema, cursorPageSchema, listSchema, offsetPageSchema } from "./common";
import {
  CompetitorScanSchema,
  CompetitorSchema,
  CreateCompetitorRequestSchema,
  CreateCompetitorScanRequestSchema,
  UpdateCompetitorRequestSchema,
} from "./competitors";
import {
  ContentActionRequestSchema,
  ContentCountsSchema,
  ContentFilterQuerySchema,
  ContentItemDetailSchema,
  ContentItemSchema,
  ContentVersionSchema,
  ContentVersionSummarySchema,
  CreateContentItemRequestSchema,
  EditVersionRequestSchema,
  EditVersionResponseSchema,
  ListContentQuerySchema,
  PageContentQuerySchema,
  SubmitContentRequestSchema,
  UpdateContentItemRequestSchema,
} from "./content";
import {
  ConversationSchema,
  CreateConversationSchema,
  MessageSchema,
  PostMessageRequestSchema,
  PostMessageResponseSchema,
} from "./conversations";
import {
  DeviceSchema,
  DevicesCapacitySchema,
  PairingCodeSchema,
  PairRequestSchema,
  PairResponseSchema,
} from "./devices";
import {
  CreateFormatRequestSchema,
  FormatSchema,
  FormatVersionSchema,
  UpdateFormatRequestSchema,
} from "./formats";
import { JobSummarySchema } from "./jobs";
import {
  CaptureConversationSchema,
  CreateKbEntrySchema,
  KbEntryDetailSchema,
  KbEntrySchema,
  KbSearchHitSchema,
  KbSearchQuerySchema,
  KbTagCountSchema,
  ListKbQuerySchema,
  PageKbQuerySchema,
  UpdateKbEntrySchema,
} from "./kb";
import {
  AcceptConnectionResponseSchema,
  AcceptConnectionSchema,
  CandidateAccountIdSchema,
  ConnectionCandidatesSchema,
  OAuthCallbackQuerySchema,
  type OAuthStartQuery,
  OAuthStartQuerySchema,
} from "./oauth";
import { PortfolioQuerySchema, PortfolioSchema } from "./portfolio";
import { PublishAttemptSchema, PublisherStatusSchema } from "./publisher";
import {
  CreateProjectFromResearchPostRequestSchema,
  CreateProjectFromResearchPostResponseSchema,
  CreateResearchPagesRequestSchema,
  CreateResearchPagesResponseSchema,
  DropResearchFramesRequestSchema,
  DropResearchFramesResponseSchema,
  ExtractResearchPostsRequestSchema,
  ExtractResearchPostsResponseSchema,
  ResearchEventsQuerySchema,
  ResearchLandscapeQuerySchema,
  ResearchLandscapeSchema,
  ResearchPageDetailSchema,
  ResearchPageHistorySchema,
  ResearchPageScheduleSchema,
  ResearchPagesQuerySchema,
  ResearchPostReferenceResponseSchema,
  ResearchPostsPageQuerySchema,
  ResearchPostsPageSchema,
  ResearchPostsQuerySchema,
  ResearchTasksQuerySchema,
  StudioProjectResearchSchema,
  UpdateResearchPageRequestSchema,
} from "./research";
import {
  CreateReviewRequestSchema,
  CreateReviewResponseSchema,
  ReviewQueuePageQuerySchema,
  ReviewQueueQuerySchema,
  ReviewSchema,
} from "./reviews";
import {
  ListScheduledTasksQuerySchema,
  PageScheduledTasksQuerySchema,
  ScheduledTaskSchema,
} from "./scheduler";
import {
  CreateSeriesRequestSchema,
  ListSeriesQuerySchema,
  SeriesSchema,
  UpdateSeriesRequestSchema,
} from "./series";
import {
  CreateSkillDraftRequestSchema,
  ListSkillDraftsQuerySchema,
  PublishSkillDraftRequestSchema,
  PublishSkillDraftResponseSchema,
  ReviseSkillDraftRequestSchema,
  SkillDraftChecksSchema,
  UpdateSkillDraftRequestSchema,
} from "./skill-drafts";
import {
  GetSkillQuerySchema,
  ListSkillsQuerySchema,
  SkillCatalogEntrySchema,
  SkillSamplesQuerySchema,
  SkillSamplesSchema,
  SkillUsageItemSchema,
  SkillUsageSchema,
  SkillVersionDetailSchema,
  SkillVersionSummarySchema,
  WorkspaceSkillsSchema,
} from "./skills";
import {
  ApproveStudioReviewRequestSchema,
  CreateStudioArtifactUploadRequestSchema,
  CreateStudioCommentRequestSchema,
  CreateStudioLibraryItemRequestSchema,
  CreateStudioNoteRequestSchema,
  CreateStudioProjectRequestSchema,
  CreateStudioRunRequestSchema,
  CreateStudioRunResponseSchema,
  CreateStudioSkillRunRequestSchema,
  CreateStudioSourceRequestSchema,
  CreateStudioTextArtifactRequestSchema,
  PageStudioProjectsQuerySchema,
  RequestStudioChangesRequestSchema,
  RequestStudioReviewRequestSchema,
  SetStudioPipelineRequestSchema,
  StudioArtifactUploadSchema,
  StudioProjectDetailSchema,
  StudioRunDetailSchema,
  UpdateStudioArtifactRequestSchema,
  UpdateStudioNoteRequestSchema,
  UpdateStudioProjectRequestSchema,
} from "./studio";
import { SystemFeaturesSchema } from "./system";
import { AccessTokenSchema, CreateTokenRequestSchema, CreateTokenResponseSchema } from "./tokens";
import { ToolCatalogQuerySchema, ToolCatalogResponseSchema } from "./tools";
import {
  InspectPasswordTokenRequestSchema,
  InviteUserRequestSchema,
  InviteUserResponseSchema,
  PasswordTokenInfoSchema,
  ResetLinkResponseSchema,
  SetPasswordRequestSchema,
  UserSummarySchema,
} from "./users";
import {
  CreateWorkspaceSchema,
  ListWorkspacesQuerySchema,
  SetWorkspaceIconSchema,
  UpdateWorkspaceSchema,
  WorkspaceSchema,
} from "./workspaces";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * `session`: cookie session, plus the CSRF checks on unsafe methods.
 * `none`: public (rate-limited where it matters).
 * `api_key`: the machine API under `/api/v1`: an API client's key (`Authorization: Bearer
 * lc_api_…`) only. Cookies are never read there and no CSRF check applies.
 */
export type RouteAuth = "session" | "none" | "api_key";

export interface RouteDefinition {
  readonly method: HttpMethod;
  /** Hono-style path with `:name` parameters. */
  readonly path: string;
  readonly auth: RouteAuth;
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  readonly body?: z.ZodType;
  /**
   * Schema of the success body, or `null` for `204 No Content`, `302 Found` and an image body
   * (`image`).
   */
  readonly response: z.ZodType | null;
  /**
   * The success body is an image for an `<img>` element, never JSON: the web app puts the path in
   * `src` and never calls it with `fetch`.
   */
  readonly image?: true;
  /**
   * `302`: a browser navigation that answers with a redirect, such as a sign-in with a platform.
   * Open it with a full-page navigation, never with `fetch`.
   */
  readonly status: 200 | 201 | 204 | 302;
}

function route<const R extends RouteDefinition>(definition: R): R {
  return definition;
}

const IdParamsSchema = z.object({ id: IdSchema });
const WorkspaceIdParamsSchema = z.object({ workspaceId: IdSchema });
const IdOrSlugParamsSchema = z.object({ idOrSlug: z.string().min(1).max(64) });
const VersionParamsSchema = z.object({ id: IdSchema, versionId: IdSchema });
const SkillNameParamsSchema = z.object({ name: SkillNameSchema });
const StudioProjectItemParamsSchema = z.object({ id: IdSchema, itemId: IdSchema });
const OAuthProviderParamsSchema = z.object({ provider: OAuthProviderSchema });
const ConnectionAccountParamsSchema = z.object({
  id: IdSchema,
  accountId: CandidateAccountIdSchema,
});

/**
 * Every REST route of the API. The web client and the API both build on this map.
 *
 * `kb.search` (`/api/kb/search`) must be registered before the `/api/kb/:id` routes, and
 * `content.page` and `content.counts` before `/api/content/:id`, and every `*Page` route before
 * the routes beside it that take an id.
 */
export const routes = {
  "auth.login": route({
    method: "POST",
    path: "/api/auth/login",
    auth: "none",
    body: LoginRequestSchema,
    response: MeSchema,
    status: 200,
  }),
  "auth.logout": route({
    method: "POST",
    path: "/api/auth/logout",
    auth: "session",
    response: null,
    status: 204,
  }),
  "auth.me": route({
    method: "GET",
    path: "/api/auth/me",
    auth: "session",
    response: MeSchema,
    status: 200,
  }),
  /** Replaces the signed-in user's extra clock time zones; answers the updated user. */
  "auth.updateClocks": route({
    method: "PUT",
    path: "/api/auth/me/clocks",
    auth: "session",
    body: UpdateClocksRequestSchema,
    response: MeSchema,
    status: 200,
  }),
  "auth.changePassword": route({
    method: "POST",
    path: "/api/auth/password",
    auth: "session",
    body: ChangePasswordRequestSchema,
    response: null,
    status: 204,
  }),
  /** Public: shows who a set-password link is for. Unknown, used and expired tokens are 404. */
  "auth.inspectPasswordToken": route({
    method: "POST",
    path: "/api/auth/password-tokens/inspect",
    auth: "none",
    body: InspectPasswordTokenRequestSchema,
    response: PasswordTokenInfoSchema,
    status: 200,
  }),
  /** Public: consumes a set-password link. The user signs in afterwards. */
  "auth.setPassword": route({
    method: "POST",
    path: "/api/auth/set-password",
    auth: "none",
    body: SetPasswordRequestSchema,
    response: null,
    status: 204,
  }),

  /** The user routes are owner-only. */
  "users.list": route({
    method: "GET",
    path: "/api/users",
    auth: "session",
    response: listSchema(UserSummarySchema),
    status: 200,
  }),
  "users.invite": route({
    method: "POST",
    path: "/api/users/invitations",
    auth: "session",
    body: InviteUserRequestSchema,
    response: InviteUserResponseSchema,
    status: 201,
  }),
  "users.resetLink": route({
    method: "POST",
    path: "/api/users/:id/reset-link",
    auth: "session",
    params: IdParamsSchema,
    response: ResetLinkResponseSchema,
    status: 201,
  }),
  "users.disable": route({
    method: "POST",
    path: "/api/users/:id/disable",
    auth: "session",
    params: IdParamsSchema,
    response: UserSummarySchema,
    status: 200,
  }),

  "workspaces.list": route({
    method: "GET",
    path: "/api/workspaces",
    auth: "session",
    query: ListWorkspacesQuerySchema,
    response: listSchema(WorkspaceSchema),
    status: 200,
  }),
  "workspaces.create": route({
    method: "POST",
    path: "/api/workspaces",
    auth: "session",
    body: CreateWorkspaceSchema,
    response: WorkspaceSchema,
    status: 201,
  }),
  "workspaces.get": route({
    method: "GET",
    path: "/api/workspaces/:idOrSlug",
    auth: "session",
    params: IdOrSlugParamsSchema,
    response: WorkspaceSchema,
    status: 200,
  }),
  "workspaces.update": route({
    method: "PATCH",
    path: "/api/workspaces/:idOrSlug",
    auth: "session",
    params: IdOrSlugParamsSchema,
    body: UpdateWorkspaceSchema,
    response: WorkspaceSchema,
    status: 200,
  }),
  "workspaces.archive": route({
    method: "POST",
    path: "/api/workspaces/:id/archive",
    auth: "session",
    params: IdParamsSchema,
    response: WorkspaceSchema,
    status: 200,
  }),
  /** The workspace's icon image. `404 not_found` when it has none. */
  "workspaces.icon": route({
    method: "GET",
    path: "/api/workspaces/:id/icon",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    image: true,
    status: 200,
  }),
  /**
   * Sets the icon from an uploaded image or from a channel's profile picture. `422` when the image
   * is too large or not a PNG, JPEG or WebP, or the channel belongs to another workspace.
   */
  "workspaces.setIcon": route({
    method: "PUT",
    path: "/api/workspaces/:id/icon",
    auth: "session",
    params: IdParamsSchema,
    body: SetWorkspaceIconSchema,
    response: WorkspaceSchema,
    status: 200,
  }),
  "workspaces.clearIcon": route({
    method: "DELETE",
    path: "/api/workspaces/:id/icon",
    auth: "session",
    params: IdParamsSchema,
    response: WorkspaceSchema,
    status: 200,
  }),

  "conversations.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/conversations",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(ConversationSchema),
    status: 200,
  }),
  "conversations.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/conversations",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateConversationSchema,
    response: ConversationSchema,
    status: 201,
  }),
  "conversations.get": route({
    method: "GET",
    path: "/api/conversations/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ConversationSchema,
    status: 200,
  }),
  "messages.list": route({
    method: "GET",
    path: "/api/conversations/:id/messages",
    auth: "session",
    params: IdParamsSchema,
    query: CursorPageQuerySchema,
    response: cursorPageSchema(MessageSchema),
    status: 200,
  }),
  "messages.post": route({
    method: "POST",
    path: "/api/conversations/:id/messages",
    auth: "session",
    params: IdParamsSchema,
    body: PostMessageRequestSchema,
    response: PostMessageResponseSchema,
    status: 201,
  }),

  "jobs.get": route({
    method: "GET",
    path: "/api/jobs/:id",
    auth: "session",
    params: IdParamsSchema,
    response: JobSummarySchema,
    status: 200,
  }),
  "jobs.cancel": route({
    method: "POST",
    path: "/api/jobs/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: JobSummarySchema,
    status: 200,
  }),

  "competitors.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/competitors",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(CompetitorSchema),
    status: 200,
  }),
  /** `409 conflict` (`reason: "duplicate"`) when the workspace already follows the profile. */
  "competitors.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/competitors",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateCompetitorRequestSchema,
    response: CompetitorSchema,
    status: 201,
  }),
  "competitors.get": route({
    method: "GET",
    path: "/api/competitors/:id",
    auth: "session",
    params: IdParamsSchema,
    response: CompetitorSchema,
    status: 200,
  }),
  "competitors.update": route({
    method: "PATCH",
    path: "/api/competitors/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateCompetitorRequestSchema,
    response: CompetitorSchema,
    status: 200,
  }),
  /** Stops following the competitor. Its analysed references and reports stay in the knowledge base. */
  "competitors.delete": route({
    method: "DELETE",
    path: "/api/competitors/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  /** The competitor's scans, newest first. */
  "competitors.scans": route({
    method: "GET",
    path: "/api/competitors/:id/scans",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(CompetitorScanSchema),
    status: 200,
  }),
  /** Always `409 conflict` with `reason: "moved_to_research"`: scan the research page instead. */
  "competitors.scan": route({
    method: "POST",
    path: "/api/competitors/:id/scans",
    auth: "session",
    params: IdParamsSchema,
    body: CreateCompetitorScanRequestSchema,
    response: CompetitorScanSchema,
    status: 201,
  }),
  "competitorScans.get": route({
    method: "GET",
    path: "/api/competitor-scans/:id",
    auth: "session",
    params: IdParamsSchema,
    response: CompetitorScanSchema,
    status: 200,
  }),
  /** Cancels the scan's queued and running jobs. */
  "competitorScans.cancel": route({
    method: "POST",
    path: "/api/competitor-scans/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: CompetitorScanSchema,
    status: 200,
  }),

  // Research (spec 9a). Pages are `research_accounts` rows and posts `research_videos` rows.
  "niche.get": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/niche",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: WorkspaceNicheSchema,
    status: 200,
  }),
  /** Replaces the niche and queues `research.recompute`. */
  "niche.put": route({
    method: "PUT",
    path: "/api/workspaces/:workspaceId/niche",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: PutWorkspaceNicheRequestSchema,
    response: WorkspaceNicheSchema,
    status: 200,
  }),
  "research.landscape": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/landscape",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchLandscapeQuerySchema,
    response: ResearchLandscapeSchema,
    status: 200,
  }),
  /** Research > Ideas: a day's ranked ideas (today by default) with its run and the history. */
  "research.ideas.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/ideas",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchIdeasQuerySchema,
    response: ResearchIdeasResponseSchema,
    status: 200,
  }),
  /**
   * "Run now": starts today's run again (its ideas are replaced, their statuses kept). `409` with
   * `reason: "running"` while a run is collecting.
   */
  "research.ideas.run": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/research/ideas/run",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: ResearchIdeaRunSchema,
    status: 201,
  }),
  "research.ideas.settings": route({
    method: "PATCH",
    path: "/api/workspaces/:workspaceId/research/ideas/settings",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: UpdateResearchIdeaSettingsRequestSchema,
    response: ResearchIdeaSettingsSchema,
    status: 200,
  }),
  /** Shortlists, dismisses or resets an idea. `409` for an idea already `made`. */
  "research.ideas.update": route({
    method: "PATCH",
    path: "/api/research/ideas/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateResearchIdeaRequestSchema,
    response: ResearchIdeaSchema,
    status: 200,
  }),
  /**
   * "Start a Studio project": the idea as the brief, its posts as link sources and an "Idea
   * evidence" document. A second call answers the same project (`reused`).
   */
  "research.ideas.toProject": route({
    method: "POST",
    path: "/api/research/ideas/:id/project",
    auth: "session",
    params: IdParamsSchema,
    body: CreateProjectFromResearchIdeaRequestSchema,
    response: CreateProjectFromResearchIdeaResponseSchema,
    status: 201,
  }),
  "research.pages.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/pages",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchPagesQuerySchema,
    response: listSchema(ResearchPageSchema),
    status: 200,
  }),
  /** See `CreateResearchPagesRequestSchema` for the refusals. */
  "research.pages.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/research/pages",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateResearchPagesRequestSchema,
    response: CreateResearchPagesResponseSchema,
    status: 201,
  }),
  "research.pages.get": route({
    method: "GET",
    path: "/api/research/pages/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchPageDetailSchema,
    status: 200,
  }),
  "research.pages.update": route({
    method: "PATCH",
    path: "/api/research/pages/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateResearchPageRequestSchema,
    response: ResearchPageSchema,
    status: 200,
  }),
  /** Cancels the page's tasks, then deletes it with its posts, intel and frames. */
  "research.pages.delete": route({
    method: "DELETE",
    path: "/api/research/pages/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  "research.pages.history": route({
    method: "GET",
    path: "/api/research/pages/:id/history",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchPageHistorySchema,
    status: 200,
  }),
  "research.pages.schedule": route({
    method: "GET",
    path: "/api/research/pages/:id/schedule",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchPageScheduleSchema,
    status: 200,
  }),
  /** "Scan now". See `CreateResearchScanRequestSchema` for the refusals. */
  "research.pages.scan": route({
    method: "POST",
    path: "/api/research/pages/:id/scans",
    auth: "session",
    params: IdParamsSchema,
    body: CreateResearchScanRequestSchema,
    response: ResearchScanSchema,
    status: 201,
  }),
  /** "Refresh now": a scan of kind `refresh`; `409 scan_in_progress` while one is active. */
  "research.pages.refresh": route({
    method: "POST",
    path: "/api/research/pages/:id/refresh",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchScanSchema,
    status: 201,
  }),
  "research.posts.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/posts",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchPostsQuerySchema,
    response: cursorPageSchema(ResearchPostSchema),
    status: 200,
  }),
  /** The posts in numbered pages with a total; registered before `research.posts.get`. */
  "research.posts.page": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/posts/paged",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchPostsPageQuerySchema,
    response: ResearchPostsPageSchema,
    status: 200,
  }),
  /** Registered before `research.posts.get`. See `ExtractResearchPostsRequestSchema`. */
  "research.posts.extract": route({
    method: "POST",
    path: "/api/research/posts/extract",
    auth: "session",
    body: ExtractResearchPostsRequestSchema,
    response: ExtractResearchPostsResponseSchema,
    status: 200,
  }),
  "research.posts.get": route({
    method: "GET",
    path: "/api/research/posts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchPostDetailSchema,
    status: 200,
  }),
  /** "Save to Knowledge": a reference entry for the post, or the one already made. */
  "research.posts.toKnowledge": route({
    method: "POST",
    path: "/api/research/posts/:id/reference",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchPostReferenceResponseSchema,
    status: 200,
  }),
  /** "Start a project from this post". */
  "research.posts.toProject": route({
    method: "POST",
    path: "/api/research/posts/:id/project",
    auth: "session",
    params: IdParamsSchema,
    body: CreateProjectFromResearchPostRequestSchema,
    response: CreateProjectFromResearchPostResponseSchema,
    status: 201,
  }),
  "research.tasks.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/tasks",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchTasksQuerySchema,
    response: cursorPageSchema(ResearchTaskSchema),
    status: 200,
  }),
  /** The activity feed, newest first. See `ResearchEventsQuerySchema`. */
  "research.events.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/events",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ResearchEventsQuerySchema,
    response: cursorPageSchema(ResearchEventSchema),
    status: 200,
  }),
  "research.tasks.get": route({
    method: "GET",
    path: "/api/research/tasks/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchTaskSchema,
    status: 200,
  }),
  "research.tasks.cancel": route({
    method: "POST",
    path: "/api/research/tasks/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchTaskSchema,
    status: 200,
  }),
  /** Runs a task waiting for an automatic retry (`backoff`) now; `409` for any other status. */
  "research.tasks.retryNow": route({
    method: "POST",
    path: "/api/research/tasks/:id/retry-now",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchTaskSchema,
    status: 200,
  }),
  "research.scans.get": route({
    method: "GET",
    path: "/api/research/scans/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchScanDetailSchema,
    status: 200,
  }),
  /** Cancels the scan's queued and running tasks. */
  "research.scans.cancel": route({
    method: "POST",
    path: "/api/research/scans/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: ResearchScanSchema,
    status: 200,
  }),
  "research.usage": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/research/usage",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: ResearchUsageSchema,
    status: 200,
  }),
  /** The two daily caps, within `RESEARCH_BUDGET_MAX`. */
  "research.settings": route({
    method: "PATCH",
    path: "/api/workspaces/:workspaceId/research/settings",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: UpdateResearchSettingsRequestSchema,
    response: ResearchUsageSchema,
    status: 200,
  }),
  "research.frames.drop": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/research/frames/drop-oldest",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: DropResearchFramesRequestSchema,
    response: DropResearchFramesResponseSchema,
    status: 200,
  }),
  /** The research posts a studio project started from, and the five most relevant others. */
  "studio.projects.research": route({
    method: "GET",
    path: "/api/studio/projects/:id/research",
    auth: "session",
    params: IdParamsSchema,
    response: StudioProjectResearchSchema,
    status: 200,
  }),

  "kb.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/kb",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ListKbQuerySchema,
    response: cursorPageSchema(KbEntrySchema),
    status: 200,
  }),
  /** The same entries in numbered pages with a total, for the knowledge list. */
  "kb.page": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/kb/pages",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: PageKbQuerySchema,
    response: offsetPageSchema(KbEntrySchema),
    status: 200,
  }),
  "kb.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/kb",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateKbEntrySchema,
    response: KbEntryDetailSchema,
    status: 201,
  }),
  "kb.capture": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/kb/capture",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CaptureConversationSchema,
    response: KbEntryDetailSchema,
    status: 201,
  }),
  "kb.tags": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/kb/tags",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(KbTagCountSchema),
    status: 200,
  }),
  "kb.search": route({
    method: "GET",
    path: "/api/kb/search",
    auth: "session",
    query: KbSearchQuerySchema,
    response: listSchema(KbSearchHitSchema),
    status: 200,
  }),
  "kb.get": route({
    method: "GET",
    path: "/api/kb/:id",
    auth: "session",
    params: IdParamsSchema,
    response: KbEntryDetailSchema,
    status: 200,
  }),
  /** `409 conflict` when `expectedUpdatedAt` is not the entry's current `updatedAt`. */
  "kb.update": route({
    method: "PATCH",
    path: "/api/kb/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateKbEntrySchema,
    response: KbEntryDetailSchema,
    status: 200,
  }),
  "kb.delete": route({
    method: "DELETE",
    path: "/api/kb/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  /** Queues `kb.analyze_reference` for a reference that has a transcript or uploaded media. */
  "kb.analyze": route({
    method: "POST",
    path: "/api/kb/:id/analyze",
    auth: "session",
    params: IdParamsSchema,
    response: JobSummarySchema,
    status: 201,
  }),

  "formats.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/formats",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(FormatSchema),
    status: 200,
  }),
  "formats.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/formats",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateFormatRequestSchema,
    response: FormatSchema,
    status: 201,
  }),
  "formats.get": route({
    method: "GET",
    path: "/api/formats/:id",
    auth: "session",
    params: IdParamsSchema,
    response: FormatSchema,
    status: 200,
  }),
  /** Stores a new version. `409 conflict` when `baseVersionId` is not the current version. */
  "formats.update": route({
    method: "PATCH",
    path: "/api/formats/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateFormatRequestSchema,
    response: FormatSchema,
    status: 200,
  }),
  /** Every version, newest first. */
  "formats.versions": route({
    method: "GET",
    path: "/api/formats/:id/versions",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(FormatVersionSchema),
    status: 200,
  }),

  "series.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/series",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ListSeriesQuerySchema,
    response: listSchema(SeriesSchema),
    status: 200,
  }),
  "series.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/series",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateSeriesRequestSchema,
    response: SeriesSchema,
    status: 201,
  }),
  "series.get": route({
    method: "GET",
    path: "/api/series/:id",
    auth: "session",
    params: IdParamsSchema,
    response: SeriesSchema,
    status: 200,
  }),
  "series.update": route({
    method: "PATCH",
    path: "/api/series/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateSeriesRequestSchema,
    response: SeriesSchema,
    status: 200,
  }),
  "series.pause": route({
    method: "POST",
    path: "/api/series/:id/pause",
    auth: "session",
    params: IdParamsSchema,
    response: SeriesSchema,
    status: 200,
  }),
  "series.resume": route({
    method: "POST",
    path: "/api/series/:id/resume",
    auth: "session",
    params: IdParamsSchema,
    response: SeriesSchema,
    status: 200,
  }),
  "series.archive": route({
    method: "POST",
    path: "/api/series/:id/archive",
    auth: "session",
    params: IdParamsSchema,
    response: SeriesSchema,
    status: 200,
  }),

  /** The series' channels, enabled or not. */
  "series.channels": route({
    method: "GET",
    path: "/api/series/:id/channels",
    auth: "session",
    params: IdParamsSchema,
    response: SeriesChannelsSchema,
    status: 200,
  }),
  /** Replaces the series' channel links; channels left out are unlinked. */
  "series.setChannels": route({
    method: "PUT",
    path: "/api/series/:id/channels",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateSeriesChannelsRequestSchema,
    response: SeriesChannelsSchema,
    status: 200,
  }),

  "content.list": route({
    method: "GET",
    path: "/api/content",
    auth: "session",
    query: ListContentQuerySchema,
    response: cursorPageSchema(ContentItemSchema),
    status: 200,
  }),
  /** The same list in numbered pages with a total and a column sort, for the library table. */
  "content.page": route({
    method: "GET",
    path: "/api/content/pages",
    auth: "session",
    query: PageContentQuerySchema,
    response: offsetPageSchema(ContentItemSchema),
    status: 200,
  }),
  /** How many items the filters match, in all and per state, for the board's columns. */
  "content.counts": route({
    method: "GET",
    path: "/api/content/counts",
    auth: "session",
    query: ContentFilterQuerySchema,
    response: ContentCountsSchema,
    status: 200,
  }),
  "content.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/content",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateContentItemRequestSchema,
    response: ContentItemDetailSchema,
    status: 201,
  }),
  "content.get": route({
    method: "GET",
    path: "/api/content/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ContentItemDetailSchema,
    status: 200,
  }),
  /** The production progress reported for an item; 404 when none was reported. */
  "progress.get": route({
    method: "GET",
    path: "/api/content/:id/progress",
    auth: "session",
    params: IdParamsSchema,
    response: ContentProgressSchema,
    status: 200,
  }),
  /** Every item of the workspace with reported progress, most recently updated first. */
  "progress.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/progress",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(ContentProgressSchema),
    status: 200,
  }),
  "content.update": route({
    method: "PATCH",
    path: "/api/content/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateContentItemRequestSchema,
    response: ContentItemSchema,
    status: 200,
  }),
  /** Every version, newest first. */
  "content.versions.list": route({
    method: "GET",
    path: "/api/content/:id/versions",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(ContentVersionSummarySchema),
    status: 200,
  }),
  "content.versions.get": route({
    method: "GET",
    path: "/api/content/:id/versions/:versionId",
    auth: "session",
    params: VersionParamsSchema,
    response: ContentVersionSchema,
    status: 200,
  }),
  /** `409 conflict` when `baseVersionId` is stale; `409 invalid_transition` when refused. */
  "content.versions.edit": route({
    method: "POST",
    path: "/api/content/:id/versions",
    auth: "session",
    params: IdParamsSchema,
    body: EditVersionRequestSchema,
    response: EditVersionResponseSchema,
    status: 201,
  }),
  /** Starts production work and returns its job. */
  "content.actions": route({
    method: "POST",
    path: "/api/content/:id/actions",
    auth: "session",
    params: IdParamsSchema,
    body: ContentActionRequestSchema,
    response: JobSummarySchema,
    status: 201,
  }),
  /**
   * Sends the current version to review: a studio render, or a composed post whose media fit its
   * format. `409 conflict` for a stale `versionId`; `409 invalid_transition` when refused.
   */
  "content.submit": route({
    method: "POST",
    path: "/api/content/:id/submit",
    auth: "session",
    params: IdParamsSchema,
    body: SubmitContentRequestSchema,
    response: ContentItemSchema,
    status: 200,
  }),
  "content.archive": route({
    method: "POST",
    path: "/api/content/:id/archive",
    auth: "session",
    params: IdParamsSchema,
    response: ContentItemSchema,
    status: 200,
  }),
  /** Brings an archived item back as an idea. */
  "content.restore": route({
    method: "POST",
    path: "/api/content/:id/restore",
    auth: "session",
    params: IdParamsSchema,
    response: ContentItemSchema,
    status: 200,
  }),
  /** The item's producer conversation, created on first use. */
  "content.conversation": route({
    method: "POST",
    path: "/api/content/:id/conversation",
    auth: "session",
    params: IdParamsSchema,
    response: ConversationSchema,
    status: 200,
  }),
  /** The item's assets, newest first, such as every voice take. */
  "content.assets": route({
    method: "GET",
    path: "/api/content/:id/assets",
    auth: "session",
    params: IdParamsSchema,
    query: ListItemAssetsQuerySchema,
    response: listSchema(AssetSchema),
    status: 200,
  }),

  "reviews.create": route({
    method: "POST",
    path: "/api/content/:id/reviews",
    auth: "session",
    params: IdParamsSchema,
    body: CreateReviewRequestSchema,
    response: CreateReviewResponseSchema,
    status: 201,
  }),
  /** The item's reviews, newest first. */
  "reviews.list": route({
    method: "GET",
    path: "/api/content/:id/reviews",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(ReviewSchema),
    status: 200,
  }),
  "reviews.queue": route({
    method: "GET",
    path: "/api/reviews/queue",
    auth: "session",
    query: ReviewQueueQuerySchema,
    response: cursorPageSchema(ContentItemSchema),
    status: 200,
  }),
  /** The review queue in numbered pages with a total. */
  "reviews.queuePage": route({
    method: "GET",
    path: "/api/reviews/queue/pages",
    auth: "session",
    query: ReviewQueuePageQuerySchema,
    response: offsetPageSchema(ContentItemSchema),
    status: 200,
  }),

  /**
   * Answers `upload: null` when a ready asset with the same kind and SHA-256 already exists for
   * the same item (or, without `itemId`, among the workspace's workspace-level media).
   */
  "assets.createUpload": route({
    method: "POST",
    path: "/api/assets/uploads",
    auth: "session",
    body: CreateUploadRequestSchema,
    response: CreateUploadResponseSchema,
    status: 201,
  }),
  "assets.finalize": route({
    method: "POST",
    path: "/api/assets/:id/finalize",
    auth: "session",
    params: IdParamsSchema,
    body: FinalizeAssetRequestSchema,
    response: AssetSchema,
    status: 200,
  }),
  "assets.get": route({
    method: "GET",
    path: "/api/assets/:id",
    auth: "session",
    params: IdParamsSchema,
    response: AssetDetailSchema,
    status: 200,
  }),
  /** A presigned GET URL for a ready asset. */
  "assets.url": route({
    method: "GET",
    path: "/api/assets/:id/url",
    auth: "session",
    params: IdParamsSchema,
    query: AssetUrlQuerySchema,
    response: AssetUrlSchema,
    status: 200,
  }),
  /**
   * Downloads the file (any workspace member). A ready asset redirects to a presigned URL; an
   * archived one streams from Google Drive with `Content-Disposition: attachment`. `HEAD` checks
   * the Drive copy is reachable. 409 `archive_unavailable` when Drive is not connected here.
   * Open it with a navigation or an `<a download>`, never with `fetch`.
   */
  "assets.download": route({
    method: "GET",
    path: "/api/assets/:id/download",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 302,
  }),
  /**
   * Owner and admins: puts an archived file back on the server from Google Drive (a task). The
   * Drive copy stays. 409 `archive_unavailable`, 409 `restore_in_progress`, 409 `not_archived`.
   */
  "assets.restore": route({
    method: "POST",
    path: "/api/assets/:id/restore",
    auth: "session",
    params: IdParamsSchema,
    response: AssetDetailSchema,
    status: 200,
  }),
  /**
   * Owner only: stops offering an archived file. With `deleteFromDrive` the Drive file is deleted
   * for good, after checking it is in this environment's folder (409 `outside_root`).
   */
  "assets.discard": route({
    method: "POST",
    path: "/api/assets/:id/discard",
    auth: "session",
    params: IdParamsSchema,
    body: DiscardAssetRequestSchema,
    response: AssetDetailSchema,
    status: 200,
  }),
  /** Owner only: discards every archived file of an item, as `assets.discard` does. */
  "content.discardMedia": route({
    method: "POST",
    path: "/api/content/:id/discard-media",
    auth: "session",
    params: IdParamsSchema,
    body: DiscardItemMediaRequestSchema,
    response: listSchema(AssetDetailSchema),
    status: 200,
  }),

  /** The catalogue: what each skill produces, its stages, tools and scope. */
  "skills.list": route({
    method: "GET",
    path: "/api/skills",
    auth: "session",
    query: ListSkillsQuerySchema,
    response: listSchema(SkillCatalogEntrySchema),
    status: 200,
  }),
  "skills.get": route({
    method: "GET",
    path: "/api/skills/:name",
    auth: "session",
    params: SkillNameParamsSchema,
    query: GetSkillQuerySchema,
    response: SkillVersionDetailSchema,
    status: 200,
  }),
  /** Every published version, newest first. */
  "skills.versions": route({
    method: "GET",
    path: "/api/skills/:name/versions",
    auth: "session",
    params: SkillNameParamsSchema,
    response: listSchema(SkillVersionSummarySchema),
    status: 200,
  }),
  /** The items whose reported progress used the skill, in every workspace, most recent first. */
  "skills.usage": route({
    method: "GET",
    path: "/api/skills/:name/usage",
    auth: "session",
    params: SkillNameParamsSchema,
    response: listSchema(SkillUsageItemSchema),
    status: 200,
  }),
  /** The items a skill produced and the samples its manifest declares. */
  "skills.samples": route({
    method: "GET",
    path: "/api/skills/:name/samples",
    auth: "session",
    params: SkillNameParamsSchema,
    query: SkillSamplesQuerySchema,
    response: SkillSamplesSchema,
    status: 200,
  }),
  /** Every skill name used in reported progress, in every workspace, most recently used first. */
  "skills.usageAll": route({
    method: "GET",
    path: "/api/skill-usage",
    auth: "session",
    response: listSchema(SkillUsageSchema),
    status: 200,
  }),
  /** The skills and tools a workspace's reported progress used, and its formats' recipes. */
  "skills.workspace": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/skills",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: WorkspaceSkillsSchema,
    status: 200,
  }),

  /** The tools catalogue published from Content Machine; `catalog` is null before the first. */
  "tools.catalog": route({
    method: "GET",
    path: "/api/tools",
    auth: "session",
    query: ToolCatalogQuerySchema,
    response: ToolCatalogResponseSchema,
    status: 200,
  }),

  // Studio projects. Every route answers 404 for a project of a workspace the user cannot see and
  // 409 conflict for a write to an archived project.
  "studio.projects.page": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/studio/projects",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: PageStudioProjectsQuerySchema,
    response: offsetPageSchema(StudioProjectSchema),
    status: 200,
  }),
  "studio.projects.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/studio/projects",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateStudioProjectRequestSchema,
    response: StudioProjectSchema,
    status: 201,
  }),
  "studio.projects.get": route({
    method: "GET",
    path: "/api/studio/projects/:id",
    auth: "session",
    params: IdParamsSchema,
    response: StudioProjectDetailSchema,
    status: 200,
  }),
  "studio.projects.update": route({
    method: "PATCH",
    path: "/api/studio/projects/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateStudioProjectRequestSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  /** A reported stage's status is refused with 409 conflict. */
  "studio.projects.setPipeline": route({
    method: "PUT",
    path: "/api/studio/projects/:id/pipeline",
    auth: "session",
    params: IdParamsSchema,
    body: SetStudioPipelineRequestSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  "studio.projects.archive": route({
    method: "POST",
    path: "/api/studio/projects/:id/archive",
    auth: "session",
    params: IdParamsSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  "studio.projects.restore": route({
    method: "POST",
    path: "/api/studio/projects/:id/restore",
    auth: "session",
    params: IdParamsSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  /** Links a Library item as an output. An item belongs to at most one project (409 conflict). */
  "studio.projects.linkItem": route({
    method: "PUT",
    path: "/api/studio/projects/:id/items/:itemId",
    auth: "session",
    params: StudioProjectItemParamsSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  "studio.projects.unlinkItem": route({
    method: "DELETE",
    path: "/api/studio/projects/:id/items/:itemId",
    auth: "session",
    params: StudioProjectItemParamsSchema,
    response: StudioProjectSchema,
    status: 200,
  }),
  /** A link that is not a public post link answers 422 validation_failed. */
  "studio.sources.create": route({
    method: "POST",
    path: "/api/studio/projects/:id/sources",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioSourceRequestSchema,
    response: StudioSourceSchema,
    status: 201,
  }),
  /** Its runs stay, without a source. */
  "studio.sources.delete": route({
    method: "DELETE",
    path: "/api/studio/sources/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  /**
   * Queues a tool run. Bad args or an unknown tool answer 422 validation_failed; a source a tool
   * cannot run on yet answers 422 unsupported_source; a sixth active run of the project answers
   * 409 conflict. A request whose `clientRequestId` the project has seen, or the same tool and args
   * on a source while such a run is queued or running, answers 200 with that run and
   * `reused: true`; no second job is queued.
   */
  "studio.runs.create": route({
    method: "POST",
    path: "/api/studio/projects/:id/runs",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioRunRequestSchema,
    response: CreateStudioRunResponseSchema,
    status: 201,
  }),
  "studio.runs.get": route({
    method: "GET",
    path: "/api/studio/runs/:id",
    auth: "session",
    params: IdParamsSchema,
    response: StudioRunDetailSchema,
    status: 200,
  }),
  "studio.runs.cancel": route({
    method: "POST",
    path: "/api/studio/runs/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: StudioRunSchema,
    status: 200,
  }),
  /**
   * Queues the eye review of a succeeded `cm.analyze` run, on the Mac that holds the analysis.
   * Any other run answers 400 validation_failed; an active review of it is answered (200).
   */
  "studio.runs.review": route({
    method: "POST",
    path: "/api/studio/runs/:id/review",
    auth: "session",
    params: IdParamsSchema,
    response: StudioRunSchema,
    status: 201,
  }),
  /** Clears the `not_before` of a run that waits to be retried ("Try now"); 409 otherwise. */
  "studio.runs.retryNow": route({
    method: "POST",
    path: "/api/studio/runs/:id/retry-now",
    auth: "session",
    params: IdParamsSchema,
    response: StudioRunSchema,
    status: 200,
  }),
  /**
   * Runs a text stage's skill on the project's artifacts. A skill that does not produce text
   * answers 422; a fourth active skill run of the workspace answers 409 conflict.
   */
  "studio.skillRuns.create": route({
    method: "POST",
    path: "/api/studio/projects/:id/skill-runs",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioSkillRunRequestSchema,
    response: StudioRunSchema,
    status: 201,
  }),
  "studio.artifacts.get": route({
    method: "GET",
    path: "/api/studio/artifacts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: StudioArtifactDetailSchema,
    status: 200,
  }),
  /** Starts uploading a file to the project; finalize it once the bytes are PUT. */
  "studio.artifacts.createUpload": route({
    method: "POST",
    path: "/api/studio/projects/:id/artifacts",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioArtifactUploadRequestSchema,
    response: StudioArtifactUploadSchema,
    status: 201,
  }),
  "studio.artifacts.finalize": route({
    method: "POST",
    path: "/api/studio/artifacts/:id/finalize",
    auth: "session",
    params: IdParamsSchema,
    response: StudioArtifactSchema,
    status: 200,
  }),
  "studio.artifacts.update": route({
    method: "PATCH",
    path: "/api/studio/artifacts/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateStudioArtifactRequestSchema,
    response: StudioArtifactSchema,
    status: 200,
  }),
  "studio.artifacts.delete": route({
    method: "DELETE",
    path: "/api/studio/artifacts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  /** A text artifact written in the app, such as a script version (origin `user`). */
  "studio.artifacts.createText": route({
    method: "POST",
    path: "/api/studio/projects/:id/artifacts/text",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioTextArtifactRequestSchema,
    response: StudioArtifactSchema,
    status: 201,
  }),
  /**
   * Marks a `script.draft` version final: pins a `script.final` copy (the answer) and sets the
   * `script` stage done unless that stage is reported. Any other role answers 422.
   */
  "studio.artifacts.markFinal": route({
    method: "POST",
    path: "/api/studio/artifacts/:id/final",
    auth: "session",
    params: IdParamsSchema,
    response: StudioArtifactSchema,
    status: 201,
  }),
  /**
   * Makes a draft Library item from a `video` or `image` artifact, on the same stored object, and
   * links it to the project. Any other kind answers 422. Nothing is scheduled.
   */
  "studio.artifacts.toLibrary": route({
    method: "POST",
    path: "/api/studio/artifacts/:id/library-item",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioLibraryItemRequestSchema,
    response: ContentItemSchema,
    status: 201,
  }),
  /** The project's Chat conversation, created on first call. */
  "studio.projects.conversation": route({
    method: "POST",
    path: "/api/studio/projects/:id/conversation",
    auth: "session",
    params: IdParamsSchema,
    response: ConversationSchema,
    status: 200,
  }),
  /**
   * Stops the project chat's plan: one step (`stepId`) or, without it, the whole plan and the chat
   * turn that runs it. A queued step is cancelled at once; a running one is marked
   * `cancelRequested` and the studio agent stops its worker. 409 when the project has no plan.
   */
  "studio.projects.stopPlan": route({
    method: "POST",
    path: "/api/studio/projects/:id/plan/stop",
    auth: "session",
    params: IdParamsSchema,
    body: StopStudioPlanRequestSchema,
    response: StudioPlanSchema,
    status: 200,
  }),
  "studio.notes.create": route({
    method: "POST",
    path: "/api/studio/projects/:id/notes",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioNoteRequestSchema,
    response: StudioNoteSchema,
    status: 201,
  }),
  "studio.notes.update": route({
    method: "PATCH",
    path: "/api/studio/notes/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateStudioNoteRequestSchema,
    response: StudioNoteSchema,
    status: 200,
  }),
  "studio.notes.delete": route({
    method: "DELETE",
    path: "/api/studio/notes/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  /** A target that is not part of the project answers 422 validation_failed. */
  "studio.comments.create": route({
    method: "POST",
    path: "/api/studio/projects/:id/comments",
    auth: "session",
    params: IdParamsSchema,
    body: CreateStudioCommentRequestSchema,
    response: StudioCommentSchema,
    status: 201,
  }),
  "studio.comments.resolve": route({
    method: "POST",
    path: "/api/studio/comments/:id/resolve",
    auth: "session",
    params: IdParamsSchema,
    response: StudioCommentSchema,
    status: 200,
  }),
  "studio.comments.reopen": route({
    method: "POST",
    path: "/api/studio/comments/:id/reopen",
    auth: "session",
    params: IdParamsSchema,
    response: StudioCommentSchema,
    status: 200,
  }),
  /** Every stage review of the project, newest first. */
  "studio.reviews.list": route({
    method: "GET",
    path: "/api/studio/projects/:id/reviews",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(StudioStageReviewSchema),
    status: 200,
  }),
  /**
   * Asks for a stage review. A stage with an open review has it asked again (200 with the same
   * review); an artifact outside the project answers 400 validation_failed.
   */
  "studio.reviews.request": route({
    method: "POST",
    path: "/api/studio/projects/:id/reviews",
    auth: "session",
    params: IdParamsSchema,
    body: RequestStudioReviewRequestSchema,
    response: StudioStageReviewSchema,
    status: 201,
  }),
  /** Approves an open review; a decided one answers 409 conflict (`review_decided`). */
  "studio.reviews.approve": route({
    method: "POST",
    path: "/api/studio/reviews/:id/approve",
    auth: "session",
    params: IdParamsSchema,
    body: ApproveStudioReviewRequestSchema,
    response: StudioStageReviewSchema,
    status: 200,
  }),
  /** Asks for changes on an open review (a note is required); a decided one answers 409. */
  "studio.reviews.requestChanges": route({
    method: "POST",
    path: "/api/studio/reviews/:id/request-changes",
    auth: "session",
    params: IdParamsSchema,
    body: RequestStudioChangesRequestSchema,
    response: StudioStageReviewSchema,
    status: 200,
  }),

  // Skill drafts: drafted from a project, edited and published in the app. 404 for a draft of a
  // workspace the user cannot see; 409 conflict for a write to a published or discarded draft.
  "skillDrafts.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/skill-drafts",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    query: ListSkillDraftsQuerySchema,
    response: listSchema(SkillDraftSummarySchema),
    status: 200,
  }),
  "skillDrafts.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/skill-drafts",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateSkillDraftRequestSchema,
    response: SkillDraftSchema,
    status: 201,
  }),
  "skillDrafts.get": route({
    method: "GET",
    path: "/api/skill-drafts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: SkillDraftSchema,
    status: 200,
  }),
  "skillDrafts.update": route({
    method: "PATCH",
    path: "/api/skill-drafts/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateSkillDraftRequestSchema,
    response: SkillDraftSchema,
    status: 200,
  }),
  /** Discards the draft (it stays, as `discarded`) and cancels its active author run. */
  "skillDrafts.delete": route({
    method: "DELETE",
    path: "/api/skill-drafts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  "skillDrafts.checks": route({
    method: "GET",
    path: "/api/skill-drafts/:id/checks",
    auth: "session",
    params: IdParamsSchema,
    response: SkillDraftChecksSchema,
    status: 200,
  }),
  "skillDrafts.revise": route({
    method: "POST",
    path: "/api/skill-drafts/:id/revise",
    auth: "session",
    params: IdParamsSchema,
    body: ReviseSkillDraftRequestSchema,
    response: SkillDraftSchema,
    status: 200,
  }),
  /** A person's session only; a draft with an error check answers 422. */
  "skillDrafts.publish": route({
    method: "POST",
    path: "/api/skill-drafts/:id/publish",
    auth: "session",
    params: IdParamsSchema,
    body: PublishSkillDraftRequestSchema,
    response: PublishSkillDraftResponseSchema,
    status: 200,
  }),

  /** The workspace's channels. */
  "channels.list": route({
    method: "GET",
    path: "/api/workspaces/:workspaceId/channels",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    response: listSchema(ChannelSchema),
    status: 200,
  }),
  /** Adds a planning channel to the workspace: disconnected, dry-run on. */
  "channels.create": route({
    method: "POST",
    path: "/api/workspaces/:workspaceId/channels",
    auth: "session",
    params: WorkspaceIdParamsSchema,
    body: CreateChannelRequestSchema,
    response: ChannelSchema,
    status: 201,
  }),
  /** `409 dry_run_locked` when `dryRun: false` is not allowed yet. */
  "channels.update": route({
    method: "PATCH",
    path: "/api/channels/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateChannelRequestSchema,
    response: ChannelSchema,
    status: 200,
  }),
  /**
   * Wipes the channel's stored credentials and sets it `disconnected` with dry-run on. The channel,
   * its series links and its posts stay; open posts only dry-run until it is connected again.
   */
  "channels.disconnect": route({
    method: "DELETE",
    path: "/api/channels/:id/connection",
    auth: "session",
    params: IdParamsSchema,
    response: ChannelSchema,
    status: 200,
  }),
  /**
   * The channel's profile picture, fetched from the platform and passed through as an image.
   * `404 not_found` when the channel has none or the platform no longer serves it.
   */
  "channels.picture": route({
    method: "GET",
    path: "/api/channels/:id/picture",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    image: true,
    status: 200,
  }),

  /**
   * Starts a sign-in with the provider: a full-page navigation that redirects to the platform's
   * consent dialog (`oauthStartPath`). The sign-in is bound to the session's user, lasts
   * `OAUTH_STATE_TTL_MS` and is used once. A provider the server cannot use (no app credentials,
   * or `x` while `xPublishing` is off) redirects to the connect page with `error=not_configured`.
   */
  "oauth.start": route({
    method: "GET",
    path: "/api/oauth/:provider/start",
    auth: "session",
    params: OAuthProviderParamsSchema,
    query: OAuthStartQuerySchema,
    response: null,
    status: 302,
  }),
  /**
   * Where the platform sends the browser back; this URL is the redirect URI registered with the
   * platform. It checks the sign-in belongs to the session's user, exchanges the code for
   * long-lived credentials, stores them encrypted in a pending connection, and redirects to
   * `OAUTH_CONNECT_PAGE_PATH` with `?connection=<id>`, or with `?error=<OAuthConnectError>`.
   */
  "oauth.callback": route({
    method: "GET",
    path: "/api/oauth/:provider/callback",
    auth: "session",
    params: OAuthProviderParamsSchema,
    query: OAuthCallbackQuerySchema,
    response: null,
    status: 302,
  }),
  /** The accounts of a pending connection. `410 connection_expired` once expired or used. */
  "oauth.connection": route({
    method: "GET",
    path: "/api/oauth/connections/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ConnectionCandidatesSchema,
    status: 200,
  }),
  /**
   * The profile picture of one account of a pending connection, as an image, like
   * `channels.picture`. `410 connection_expired` once expired or used.
   */
  "oauth.connectionPicture": route({
    method: "GET",
    path: "/api/oauth/connections/:id/accounts/:accountId/picture",
    auth: "session",
    params: ConnectionAccountParamsSchema,
    response: null,
    image: true,
    status: 200,
  }),
  /** Connects the chosen accounts. `410 connection_expired` once expired or used. */
  "oauth.accept": route({
    method: "POST",
    path: "/api/oauth/connections/:id/accept",
    auth: "session",
    params: IdParamsSchema,
    body: AcceptConnectionSchema,
    response: AcceptConnectionResponseSchema,
    status: 200,
  }),
  /** One live post and its capture history. `404 not_found` for a post that is not live. */
  "analytics.post": route({
    method: "GET",
    path: "/api/analytics/posts/:id",
    auth: "session",
    params: IdParamsSchema,
    response: PostAnalyticsSchema,
    status: 200,
  }),
  /** Every live post of a content item, for its analytics card. */
  "analytics.item": route({
    method: "GET",
    path: "/api/analytics/items/:id",
    auth: "session",
    params: IdParamsSchema,
    response: ItemAnalyticsSchema,
    status: 200,
  }),
  "analytics.series": route({
    method: "GET",
    path: "/api/analytics/series/:id",
    auth: "session",
    params: IdParamsSchema,
    query: SeriesAnalyticsQuerySchema,
    response: SeriesAnalyticsSchema,
    status: 200,
  }),
  /** Posts published in a range of at most 366 days. */
  "analytics.overview": route({
    method: "GET",
    path: "/api/analytics/overview",
    auth: "session",
    query: AnalyticsOverviewQuerySchema,
    response: AnalyticsOverviewSchema,
    status: 200,
  }),
  /** Every workspace side by side for a range of at most 92 days: output, schedule, pipeline, health and tasks. */
  "portfolio.get": route({
    method: "GET",
    path: "/api/portfolio",
    auth: "session",
    query: PortfolioQuerySchema,
    response: PortfolioSchema,
    status: 200,
  }),
  "system.features": route({
    method: "GET",
    path: "/api/system/features",
    auth: "session",
    response: SystemFeaturesSchema,
    status: 200,
  }),

  /** Posts and open cadence slots in a range of at most 62 days. */
  "calendar.get": route({
    method: "GET",
    path: "/api/calendar",
    auth: "session",
    query: CalendarQuerySchema,
    response: CalendarResponseSchema,
    status: 200,
  }),
  /** Schedules an approved item on a channel as a `queued` post. */
  "scheduledPosts.create": route({
    method: "POST",
    path: "/api/scheduled-posts",
    auth: "session",
    body: CreatePostRequestSchema,
    response: ScheduledPostSchema,
    status: 201,
  }),
  /** `409 conflict` when `expectedUpdatedAt` is stale; `409 post_not_editable` once publishing. */
  "scheduledPosts.reschedule": route({
    method: "PATCH",
    path: "/api/scheduled-posts/:id",
    auth: "session",
    params: IdParamsSchema,
    body: ReschedulePostRequestSchema,
    response: ScheduledPostSchema,
    status: 200,
  }),
  "scheduledPosts.cancel": route({
    method: "POST",
    path: "/api/scheduled-posts/:id/cancel",
    auth: "session",
    params: IdParamsSchema,
    response: ScheduledPostSchema,
    status: 200,
  }),
  /** Every publish attempt of a post, newest first. */
  "scheduledPosts.attempts": route({
    method: "GET",
    path: "/api/scheduled-posts/:id/attempts",
    auth: "session",
    params: IdParamsSchema,
    response: listSchema(PublishAttemptSchema),
    status: 200,
  }),
  /** Items waiting for approval with their slot deadlines, and missed posts. */
  "approvals.inbox": route({
    method: "GET",
    path: "/api/approvals",
    auth: "session",
    query: ApprovalsQuerySchema,
    response: ApprovalsInboxSchema,
    status: 200,
  }),
  /** Items waiting for approval in numbered pages, with the due-soon and missed counts. */
  "approvals.inboxPage": route({
    method: "GET",
    path: "/api/approvals/pages",
    auth: "session",
    query: ApprovalsPageQuerySchema,
    response: ApprovalItemsPageSchema,
    status: 200,
  }),
  /** Missed posts in numbered pages, the most recent first. */
  "approvals.missedPage": route({
    method: "GET",
    path: "/api/approvals/missed/pages",
    auth: "session",
    query: ApprovalsPageQuerySchema,
    response: MissedPostsPageSchema,
    status: 200,
  }),
  "publisher.status": route({
    method: "GET",
    path: "/api/publisher/status",
    auth: "session",
    response: PublisherStatusSchema,
    status: 200,
  }),
  /** Owner and admins only. */
  "scheduler.tasks": route({
    method: "GET",
    path: "/api/scheduler/tasks",
    auth: "session",
    query: ListScheduledTasksQuerySchema,
    response: cursorPageSchema(ScheduledTaskSchema),
    status: 200,
  }),
  /** Scheduled tasks in numbered pages with a total, for the scheduler settings. */
  "scheduler.tasksPage": route({
    method: "GET",
    path: "/api/scheduler/tasks/pages",
    auth: "session",
    query: PageScheduledTasksQuerySchema,
    response: offsetPageSchema(ScheduledTaskSchema),
    status: 200,
  }),
  /**
   * Owner and admins only. Runs a `failed` or `dead` task again now, with a fresh set of attempts;
   * `409 conflict` for any other status.
   */
  "scheduler.retryTask": route({
    method: "POST",
    path: "/api/scheduler/tasks/:id/retry",
    auth: "session",
    params: IdParamsSchema,
    response: ScheduledTaskSchema,
    status: 200,
  }),

  /** Owner only: this environment's Google Drive connection, quota and archived totals. */
  "drive.status": route({
    method: "GET",
    path: "/api/drive/status",
    auth: "session",
    response: DriveStatusSchema,
    status: 200,
  }),
  /**
   * Owner only: starts the Google Drive sign-in, a full-page navigation that redirects to Google.
   * Returns to `/settings/storage` with `?drive=connected` or `?drive_error=<DriveConnectError>`.
   */
  "drive.connectStart": route({
    method: "GET",
    path: "/api/drive/connect/start",
    auth: "session",
    response: null,
    status: 302,
  }),
  /** Where Google sends the browser back; register `<origin>/api/drive/connect/callback`. */
  "drive.connectCallback": route({
    method: "GET",
    path: "/api/drive/connect/callback",
    auth: "session",
    query: DriveCallbackQuerySchema,
    response: null,
    status: 302,
  }),
  /** Owner only: revokes the token and forgets it. Archived files stay in Drive. */
  "drive.disconnect": route({
    method: "POST",
    path: "/api/drive/disconnect",
    auth: "session",
    response: DriveStatusSchema,
    status: 200,
  }),
  /** Owner only: the archive policy. */
  "archive.settings": route({
    method: "GET",
    path: "/api/archive/settings",
    auth: "session",
    response: ArchiveSettingsSchema,
    status: 200,
  }),
  /** Owner only. Turning `enabled` on needs Drive connected here (400 `validation_failed` otherwise). */
  "archive.updateSettings": route({
    method: "PUT",
    path: "/api/archive/settings",
    auth: "session",
    body: UpdateArchiveSettingsRequestSchema,
    response: ArchiveSettingsSchema,
    status: 200,
  }),
  /** Owner only: what the next live run would archive. Changes nothing. */
  "archive.preview": route({
    method: "GET",
    path: "/api/archive/preview",
    auth: "session",
    response: ArchivePreviewSchema,
    status: 200,
  }),
  /** Owner only: media kept on the server because its posts never went out. */
  "archive.kept": route({
    method: "GET",
    path: "/api/archive/kept",
    auth: "session",
    query: KeptQuerySchema,
    response: KeptPageSchema,
    status: 200,
  }),
  /** Owner only: archives kept media to Drive anyway, as a manual run. */
  "archive.keptArchive": route({
    method: "POST",
    path: "/api/archive/kept/archive",
    auth: "session",
    body: KeptAssetsRequestSchema,
    response: ArchiveRunSchema,
    status: 201,
  }),
  /** Owner only: deletes kept media from the server for good; the records and thumbnails stay. */
  "archive.keptDelete": route({
    method: "POST",
    path: "/api/archive/kept/delete",
    auth: "session",
    body: KeptAssetsRequestSchema,
    response: KeptDeleteResponseSchema,
    status: 200,
  }),
  /** Owner only: server storage by kind and workspace, archived totals and bytes freed. */
  "archive.storage": route({
    method: "GET",
    path: "/api/archive/storage",
    auth: "session",
    response: ArchiveStorageSchema,
    status: 200,
  }),
  /** Owner only: archive runs, newest first. */
  "archive.runs": route({
    method: "GET",
    path: "/api/archive/runs",
    auth: "session",
    query: ArchiveRunsQuerySchema,
    response: offsetPageSchema(ArchiveRunSchema),
    status: 200,
  }),
  /** Owner only: starts a run now. 409 `run_in_progress`, 409 `archive_unavailable`. */
  "archive.startRun": route({
    method: "POST",
    path: "/api/archive/runs",
    auth: "session",
    body: StartArchiveRunRequestSchema,
    response: ArchiveRunSchema,
    status: 201,
  }),
  /** Owner only: copying the encrypted database backups to Drive, and how far it got. */
  "archive.backups": route({
    method: "GET",
    path: "/api/archive/backups",
    auth: "session",
    response: DriveBackupStatusSchema,
    status: 200,
  }),
  /**
   * Owner only. Turning copying on needs Drive connected here and encrypted backups handed over by
   * the backup service (400 `validation_failed` otherwise).
   */
  "archive.updateBackups": route({
    method: "PUT",
    path: "/api/archive/backups",
    auth: "session",
    body: UpdateDriveBackupsRequestSchema,
    response: DriveBackupStatusSchema,
    status: 200,
  }),
  /** Owner only: copies new backups to Drive now instead of at the next hourly check. */
  "archive.syncBackups": route({
    method: "POST",
    path: "/api/archive/backups/sync",
    auth: "session",
    response: DriveBackupStatusSchema,
    status: 200,
  }),

  "devices.list": route({
    method: "GET",
    path: "/api/devices",
    auth: "session",
    response: listSchema(DeviceSchema),
    status: 200,
  }),
  "devices.createPairingCode": route({
    method: "POST",
    path: "/api/devices/pairing-codes",
    auth: "session",
    response: PairingCodeSchema,
    status: 201,
  }),
  /** The signed-in user's devices with their slots, load and running jobs, and the queue. */
  "devices.capacity": route({
    method: "GET",
    path: "/api/devices/capacity",
    auth: "session",
    response: DevicesCapacitySchema,
    status: 200,
  }),
  "devices.revoke": route({
    method: "DELETE",
    path: "/api/devices/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),
  "bridge.pair": route({
    method: "POST",
    path: "/api/bridge/pair",
    auth: "none",
    body: PairRequestSchema,
    response: PairResponseSchema,
    status: 201,
  }),

  "tokens.list": route({
    method: "GET",
    path: "/api/tokens",
    auth: "session",
    response: listSchema(AccessTokenSchema),
    status: 200,
  }),
  "tokens.create": route({
    method: "POST",
    path: "/api/tokens",
    auth: "session",
    body: CreateTokenRequestSchema,
    response: CreateTokenResponseSchema,
    status: 201,
  }),
  "tokens.revoke": route({
    method: "DELETE",
    path: "/api/tokens/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),

  /** Owner only. Every API client, revoked ones included, newest first. */
  "apiClients.list": route({
    method: "GET",
    path: "/api/api-clients",
    auth: "session",
    response: listSchema(ApiClientSchema),
    status: 200,
  }),
  /** Owner only. The key is in this response only. */
  "apiClients.create": route({
    method: "POST",
    path: "/api/api-clients",
    auth: "session",
    body: CreateApiClientRequestSchema,
    response: CreateApiClientResponseSchema,
    status: 201,
  }),
  /** Owner only. Renames a client or replaces its grants; `409 conflict` once revoked. */
  "apiClients.update": route({
    method: "PATCH",
    path: "/api/api-clients/:id",
    auth: "session",
    params: IdParamsSchema,
    body: UpdateApiClientRequestSchema,
    response: ApiClientSchema,
    status: 200,
  }),
  /** Owner only. The key stops working at once. */
  "apiClients.revoke": route({
    method: "DELETE",
    path: "/api/api-clients/:id",
    auth: "session",
    params: IdParamsSchema,
    response: null,
    status: 204,
  }),

  // The machine API, for API clients' keys only. `docs/api.md` describes every route.
  "v1.me": route({
    method: "GET",
    path: "/api/v1/me",
    auth: "api_key",
    response: ApiV1MeSchema,
    status: 200,
  }),
  "v1.channels": route({
    method: "GET",
    path: "/api/v1/channels",
    auth: "api_key",
    response: listSchema(ApiV1ChannelSchema),
    status: 200,
  }),
  "v1.formats": route({
    method: "GET",
    path: "/api/v1/formats",
    auth: "api_key",
    response: PostFormatsOutputSchema,
    status: 200,
  }),
  /** Takes an `Idempotency-Key` header. Needs `write` on every channel. */
  "v1.posts.create": route({
    method: "POST",
    path: "/api/v1/posts",
    auth: "api_key",
    body: CreateApiPostRequestSchema,
    response: ApiPostWithUploadsSchema,
    status: 201,
  }),
  "v1.posts.list": route({
    method: "GET",
    path: "/api/v1/posts",
    auth: "api_key",
    query: ListApiPostsQuerySchema,
    response: cursorPageSchema(ApiPostSchema),
    status: 200,
  }),
  "v1.posts.get": route({
    method: "GET",
    path: "/api/v1/posts/:id",
    auth: "api_key",
    params: IdParamsSchema,
    response: ApiPostSchema,
    status: 200,
  }),
  /** Fresh upload URLs for the files that are not uploaded yet. */
  "v1.posts.uploads": route({
    method: "POST",
    path: "/api/v1/posts/:id/uploads",
    auth: "api_key",
    params: IdParamsSchema,
    response: ApiPostWithUploadsSchema,
    status: 200,
  }),
  /** Verifies the uploads, then submits and schedules the post. Finalizing twice is a no-op. */
  "v1.posts.finalize": route({
    method: "POST",
    path: "/api/v1/posts/:id/finalize",
    auth: "api_key",
    params: IdParamsSchema,
    body: FinalizeApiPostRequestSchema,
    response: ApiPostSchema,
    status: 200,
  }),
  "v1.posts.reschedule": route({
    method: "PATCH",
    path: "/api/v1/posts/:id",
    auth: "api_key",
    params: IdParamsSchema,
    body: RescheduleApiPostRequestSchema,
    response: ApiPostSchema,
    status: 200,
  }),
  "v1.posts.cancel": route({
    method: "POST",
    path: "/api/v1/posts/:id/cancel",
    auth: "api_key",
    params: IdParamsSchema,
    response: ApiPostSchema,
    status: 200,
  }),
  "v1.posts.metrics": route({
    method: "GET",
    path: "/api/v1/posts/:id/metrics",
    auth: "api_key",
    params: IdParamsSchema,
    response: ApiPostMetricsSchema,
    status: 200,
  }),
} as const;

export type Routes = typeof routes;
export type RouteName = keyof Routes;

type SchemaInput<S> = S extends z.ZodType ? z.input<S> : undefined;
type SchemaOutput<S> = S extends z.ZodType ? z.output<S> : undefined;

/** What a client sends as the body of route `N`. */
export type RouteBody<N extends RouteName> = SchemaInput<
  Routes[N] extends { body: infer B } ? B : undefined
>;
/** What a client sends as the query of route `N`. */
export type RouteQuery<N extends RouteName> = SchemaInput<
  Routes[N] extends { query: infer Q } ? Q : undefined
>;
/** The parsed success body of route `N`; `undefined` for `204 No Content`. */
export type RouteResponse<N extends RouteName> = SchemaOutput<Routes[N]["response"]>;

type PathParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | PathParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;

/** The `:name` parameters of a path template, as an object type. */
export type PathParams<P extends string> = { [K in PathParamNames<P>]: string };

/** Fills a path template: `buildPath("/api/jobs/:id", {id})`. Values are URI-encoded. */
export function buildPath<P extends string>(path: P, params: PathParams<P>): string {
  const values: Record<string, string> = params;
  return path.replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`Missing path parameter "${name}" for ${path}`);
    }
    return encodeURIComponent(value);
  });
}

/**
 * The URL `oauth.start` is opened at, for a full-page navigation (`location.assign`):
 * `/api/oauth/<provider>/start`, with `?redirectTo=` when given.
 */
export function oauthStartPath(provider: OAuthProvider, query: OAuthStartQuery = {}): string {
  const path = buildPath(routes["oauth.start"].path, { provider });
  const redirectTo = OAuthStartQuerySchema.parse(query).redirectTo;
  return redirectTo === undefined ? path : `${path}?redirectTo=${encodeURIComponent(redirectTo)}`;
}
