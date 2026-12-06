import {
  ACTOR_KINDS,
  API_CHANNEL_ACCESS,
  ASSET_KINDS,
  ASSET_STATUSES,
  CHANNEL_STATUSES,
  CONTENT_CREATED_VIA,
  JOB_STATUSES,
  JOB_TYPES,
  KB_CREATED_VIA,
  KB_ENTRY_KINDS,
  MESSAGE_ROLES,
  OAUTH_PROVIDERS,
  PASSWORD_TOKEN_PURPOSES,
  PIPELINE_STATES,
  PLATFORMS,
  POST_FORMATS,
  POST_STATUSES,
  PRODUCE_TARGETS,
  REFERENCE_PLATFORMS,
  REVIEW_DECISIONS,
  SERIES_STATUSES,
  SKILL_DRAFT_STATUSES,
  SKILL_KINDS,
  STUDIO_ARTIFACT_KINDS,
  STUDIO_ARTIFACT_ORIGINS,
  STUDIO_COMMENT_TARGETS,
  STUDIO_CREATED_VIA,
  STUDIO_PROJECT_STATUSES,
  STUDIO_REQUESTED_VIA,
  STUDIO_REVIEW_STATES,
  STUDIO_RUN_EXECUTORS,
  STUDIO_RUN_KINDS,
  STUDIO_RUN_STATUSES,
  STUDIO_SOURCE_KINDS,
  TASK_STATUSES,
  TOKEN_KINDS,
  TOKEN_SCOPES,
  USER_ROLES,
  VERSION_CREATED_VIA,
  WORKSPACE_COLORS,
  WORKSPACE_STATUSES,
} from "@loomcast/contracts";
import { pgEnum } from "drizzle-orm/pg-core";

// pg enums built from the value arrays in `@loomcast/contracts`, which stay the single source of
// truth. Adding a value means changing the contracts array and generating a migration
// (`ALTER TYPE ... ADD VALUE`). Values are never removed or renamed in place.

export const userRole = pgEnum("user_role", USER_ROLES);
export const tokenKind = pgEnum("token_kind", TOKEN_KINDS);
export const tokenScope = pgEnum("token_scope", TOKEN_SCOPES);
export const workspaceStatus = pgEnum("workspace_status", WORKSPACE_STATUSES);
export const workspaceColor = pgEnum("workspace_color", WORKSPACE_COLORS);
export const jobType = pgEnum("job_type", JOB_TYPES);
export const jobStatus = pgEnum("job_status", JOB_STATUSES);
export const messageRole = pgEnum("message_role", MESSAGE_ROLES);
export const actorKind = pgEnum("actor_kind", ACTOR_KINDS);
export const kbEntryKind = pgEnum("kb_entry_kind", KB_ENTRY_KINDS);
export const kbCreatedVia = pgEnum("kb_created_via", KB_CREATED_VIA);
export const referencePlatform = pgEnum("reference_platform", REFERENCE_PLATFORMS);
export const passwordTokenPurpose = pgEnum("password_token_purpose", PASSWORD_TOKEN_PURPOSES);
export const seriesStatus = pgEnum("series_status", SERIES_STATUSES);
export const pipelineState = pgEnum("pipeline_state", PIPELINE_STATES);
export const produceTarget = pgEnum("produce_target", PRODUCE_TARGETS);
export const contentCreatedVia = pgEnum("content_created_via", CONTENT_CREATED_VIA);
export const versionCreatedVia = pgEnum("version_created_via", VERSION_CREATED_VIA);
export const reviewDecision = pgEnum("review_decision", REVIEW_DECISIONS);
export const assetKind = pgEnum("asset_kind", ASSET_KINDS);
export const assetStatus = pgEnum("asset_status", ASSET_STATUSES);
export const skillKind = pgEnum("skill_kind", SKILL_KINDS);
export const platform = pgEnum("platform", PLATFORMS);
export const channelStatus = pgEnum("channel_status", CHANNEL_STATUSES);
export const postStatus = pgEnum("post_status", POST_STATUSES);
export const postFormat = pgEnum("post_format", POST_FORMATS);
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const oauthProvider = pgEnum("oauth_provider", OAUTH_PROVIDERS);
export const apiChannelAccess = pgEnum("api_channel_access", API_CHANNEL_ACCESS);
export const studioProjectStatus = pgEnum("studio_project_status", STUDIO_PROJECT_STATUSES);
export const studioCreatedVia = pgEnum("studio_created_via", STUDIO_CREATED_VIA);
export const studioSourceKind = pgEnum("studio_source_kind", STUDIO_SOURCE_KINDS);
export const studioRunExecutor = pgEnum("studio_run_executor", STUDIO_RUN_EXECUTORS);
export const studioRunStatus = pgEnum("studio_run_status", STUDIO_RUN_STATUSES);
export const studioRequestedVia = pgEnum("studio_requested_via", STUDIO_REQUESTED_VIA);
export const studioArtifactKind = pgEnum("studio_artifact_kind", STUDIO_ARTIFACT_KINDS);
export const studioArtifactOrigin = pgEnum("studio_artifact_origin", STUDIO_ARTIFACT_ORIGINS);
export const studioCommentTarget = pgEnum("studio_comment_target", STUDIO_COMMENT_TARGETS);
export const studioRunKind = pgEnum("studio_run_kind", STUDIO_RUN_KINDS);
export const studioReviewState = pgEnum("studio_review_state", STUDIO_REVIEW_STATES);
export const skillDraftStatus = pgEnum("skill_draft_status", SKILL_DRAFT_STATUSES);
