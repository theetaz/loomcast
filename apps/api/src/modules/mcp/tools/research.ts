import {
  type ResearchAccount,
  type ResearchPage,
  type ResearchPageSchedule,
  type ResearchPost,
  type ResearchPostDetail,
  type ResearchSyncStatus,
  type ResearchTask,
  type ResearchTaskKind,
  type ResearchTaskStatus,
  type ResearchUsage,
  type ResearchVideo,
  researchTools,
  TERMINAL_STUDIO_RUN_STATUSES,
} from "@loomcast/contracts";
import { type Database, jobs, researchAccounts, researchTasks, researchVideos } from "@loomcast/db";
import { eq, inArray } from "drizzle-orm";
import type { EventBus } from "../../../lib/bus";
import { HttpError } from "../../../lib/errors";
import type { ResearchService } from "../../research/service";
import type { WorkspacesService } from "../../workspaces/service";
import { ownerActor } from "./owner";
import { defineTool, McpToolError, type ToolContext, type ToolDefinition } from "./registry";
import type { ResearchIntelPort, ResearchTaskRef } from "./research-seam";
import {
  chatConversationOf,
  describeWait,
  frameUntrusted,
  type RunRequestOrigin,
  studioActor,
} from "./studio";

export interface ResearchToolsDeps {
  /** The phase 1 accounts and videos (`track_account`, `add_videos`, `list_videos`, …). */
  research: ResearchService;
  /** Pages, posts, tasks and what research jobs send back (phase 3). */
  intel: ResearchIntelPort;
  /** Where pages, posts and tasks are looked up to bind a call to their workspace. */
  db: Database;
  /** `research.get_task` waits for the task's `research.task.updated` events. */
  bus: Pick<EventBus, "subscribe">;
  workspaces: Pick<WorkspacesService, "get">;
}

/** Most rows named one by one in a text summary; the structured result has them all. */
const SUMMARY_LIMIT = 50;

const workspaceNotFound = () => new McpToolError("not_found", "No workspace has that id or slug.");

/** The workspace of an `input` tool's call. The registry has already checked it for bound callers. */
function boundWorkspace(ctx: ToolContext): string {
  if (ctx.workspaceId === null) {
    throw workspaceNotFound();
  }
  return ctx.workspaceId;
}

function number(value: number | null): string {
  return value === null ? "?" : value.toLocaleString("en-US");
}

function describeAccount(account: ResearchAccount): string {
  return (
    `${account.platform} @${account.handle} (id ${account.id}, ${account.source}, ` +
    `${number(account.followers)} followers, median ${number(account.medianViews)} views, ` +
    `${account.videoCount} videos)`
  );
}

function describeSync(sync: ResearchSyncStatus): string {
  if (sync.status === "synced") return `Synced ${sync.videos} videos.`;
  return `Sync ${sync.status}: ${sync.message ?? "no reason given"}`;
}

/** One line per video, without captions: those stay in the structured result. */
function describeVideo(video: ResearchVideo): string {
  const outlier = video.outlierScore === null ? "?" : `${video.outlierScore}x`;
  const topic = video.topic === null ? "untagged" : `topic "${video.topic}"`;
  return (
    `- ${video.id} ${video.platform} @${video.handle}: ${number(video.views)} views, ` +
    `outlier ${outlier}, ${topic}${video.url === null ? "" : `, ${video.url}`}`
  );
}

function limited(lines: string[], total: number): string[] {
  return total > SUMMARY_LIMIT ? [...lines, `- and ${total - SUMMARY_LIMIT} more`] : lines;
}

const ENDED: readonly ResearchTaskStatus[] = TERMINAL_STUDIO_RUN_STATUSES;

/** The research service's refusals a client acts on, under their own codes. */
const REASON_CODES = new Set([
  "frames_budget",
  "duplicate",
  "limit",
  "scan_in_progress",
  "archived",
  "upload_missing",
  "not_ready",
]);

/**
 * A `409` with one of `REASON_CODES` comes back as that code, such as `frames_budget: …`. The
 * service's own task checks answer as the tools' do: `not_your_task` is `forbidden` and
 * `task_ended` a `conflict`.
 */
async function mapErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      const reason = (error.details as { reason?: unknown } | undefined)?.reason;
      if (reason === "not_your_task") {
        throw new McpToolError("forbidden", "This job token belongs to another task.");
      }
      if (typeof reason === "string" && REASON_CODES.has(reason)) {
        throw new McpToolError(reason, error.message);
      }
    }
    throw error;
  }
}

function percent(value: number | null): string {
  return value === null ? "?" : `${Math.round(value * 100)}%`;
}

/** One line per page, without its bio or name: those are third-party text. */
export function describePage(page: ResearchPage): string {
  const listed = page.lastListedAt === null ? "never listed" : `listed ${page.lastListedAt}`;
  const limits = page.listLimits.length === 0 ? "" : ` (limited: ${page.listLimits.join("; ")})`;
  return (
    `${page.platform} @${page.handle} (page ${page.id}, ${page.status}): ` +
    `${number(page.followers)} followers, ${page.postsPerWeek ?? "?"} posts a week, ` +
    `median ${number(page.medianViews)} views, breakout rate ${percent(page.breakoutRate)}, ` +
    `relevance ${page.relevance === null ? "?" : Math.round(page.relevance * 100)}, ${listed}${limits}`
  );
}

/** One line per post, without its caption: that is third-party text. */
export function describePost(post: ResearchPost): string {
  const outlier = post.outlierScore === null ? "?" : `${post.outlierScore}x`;
  const kind = post.kind ?? "post";
  const unavailable = post.availability === "ok" ? "" : `, ${post.availability}`;
  return (
    `${post.id} ${post.platform} ${kind} @${post.handle}: ${number(post.views)} views, ` +
    `outlier ${outlier}, extraction ${post.extractStatus}${unavailable}` +
    (post.url === null ? "" : `, ${post.url}`)
  );
}

/** A task in one line: what it does, where it stands and why it waits or failed. */
export function describeTask(task: ResearchTask): string {
  const device = task.device === null ? "" : ` on ${task.device.name}`;
  const attempt = task.attempt > 1 ? `, attempt ${task.attempt}` : "";
  const wait =
    task.status === "queued" && task.wait !== null ? ` (${describeWait(task.wait)})` : "";
  const progress =
    task.status === "running" && task.progress !== null
      ? ` (${task.progress.phase}${
          task.progress.done !== undefined && task.progress.total !== undefined
            ? ` ${task.progress.done}/${task.progress.total}`
            : ""
        })`
      : "";
  const error = task.error === null ? "" : `: ${task.error.code}, ${task.error.message}`;
  const warnings =
    task.warnings.length === 0
      ? ""
      : `; warnings ${task.warnings.map((warning) => warning.code).join(", ")}`;
  return (
    `Task ${task.id} (${task.kind}, ${task.label}) is ${task.status}` +
    `${device}${attempt}${wait}${progress}${error}${warnings}`
  );
}

function describeUsage(usage: ResearchUsage): string {
  const mib = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MiB`;
  return (
    `Listings today ${usage.listingsToday}/${usage.limits.listingsPerDay}, ` +
    `extractions today ${usage.extractionsToday}/${usage.limits.extractionsPerDay}, ` +
    `frames ${mib(usage.framesBytes)} of ${mib(usage.limits.framesBytes)}, ` +
    `pages ${usage.pages}/${usage.limits.pagesPerWorkspace}; the daily counts reset at ${usage.resetsAt}.`
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The busiest weekday-hour slots, at most three. */
function busiestSlots(schedule: ResearchPageSchedule): string[] {
  const slots = schedule.cells.flatMap((hours, day) =>
    hours.map((cell, hour) => ({ day, hour, ...cell })),
  );
  return slots
    .filter((slot) => slot.posts > 0)
    .sort((a, b) => b.posts - a.posts || a.day - b.day || a.hour - b.hour)
    .slice(0, 3)
    .map(
      (slot) =>
        `${WEEKDAYS[slot.day]} ${String(slot.hour).padStart(2, "0")}:00 ` +
        `(${slot.posts} posts, median outlier ${slot.medianOutlier ?? "?"})`,
    );
}

/** Characters of transcript quoted in `research.get_post`'s text; the structured result has it all. */
const TRANSCRIPT_EXCERPT = 1_500;

/**
 * `research.get_post` as text: the numbers in the open, and every third-party string (caption,
 * hook, beats, summary, takeaways, transcript, CTA) inside the untrusted frame.
 */
function describePostDetail(detail: ResearchPostDetail): string {
  const { post, intel, task } = detail;
  const lines = [`Post ${describePost(post)}.`];
  if (task !== null) lines.push(describeTask(task));
  if (intel !== null) {
    const pacing = intel.pacing;
    lines.push(
      `Intel (${intel.depth}${intel.reviewed ? ", reviewed" : ""}, extracted ${intel.extractedAt}): ` +
        `${intel.durationS} s, ${pacing.shots} shots, ${pacing.cutsPerMinute ?? "?"} cuts a minute, ` +
        `${pacing.wordsPerMinute ?? "?"} words a minute; ${detail.shots.length} shots and ` +
        `${detail.frames.length} frames in the structured result.`,
    );
  }
  const quoted: string[] = [];
  if (post.caption !== null) quoted.push(`Caption: ${post.caption}`);
  if (intel !== null) {
    if (intel.hook !== null) quoted.push(`Hook: ${intel.hook.words}`);
    for (const beat of intel.beats) quoted.push(`Beat ${beat.label}: ${beat.summary}`);
    if (intel.cta !== null) quoted.push(`CTA: ${intel.cta.text}`);
    if (intel.summary !== null) quoted.push(`Summary: ${intel.summary}`);
    for (const takeaway of intel.takeaways) quoted.push(`Takeaway: ${takeaway}`);
    if (intel.transcript !== null) {
      const cut = intel.transcript.length > TRANSCRIPT_EXCERPT;
      quoted.push(
        `Transcript: ${intel.transcript.slice(0, TRANSCRIPT_EXCERPT)}${cut ? " [cut]" : ""}`,
      );
    }
  }
  if (quoted.length > 0) lines.push(frameUntrusted(quoted.join("\n")));
  return lines.join("\n");
}

/** `research.*` tools, backed by the research service. Writes are the owner's alone. */
export function createResearchTools(deps: ResearchToolsDeps): ToolDefinition[] {
  const { research, intel, db, bus, workspaces } = deps;

  async function workspaceOf(ref: string): Promise<string | null> {
    return (await workspaces.get(ref))?.id ?? null;
  }

  async function pageWorkspace(pageId: string): Promise<string | null> {
    const [row] = await db
      .select({ workspaceId: researchAccounts.workspaceId })
      .from(researchAccounts)
      .where(eq(researchAccounts.id, pageId));
    return row?.workspaceId ?? null;
  }

  async function postWorkspace(videoId: string): Promise<string | null> {
    const [row] = await db
      .select({ workspaceId: researchVideos.workspaceId })
      .from(researchVideos)
      .where(eq(researchVideos.id, videoId));
    return row?.workspaceId ?? null;
  }

  /** The workspace of an `input` tool's call about a record; not_found when there is none. */
  function boundTo(ctx: ToolContext, what: string): string {
    if (ctx.workspaceId === null) {
      throw new McpToolError("not_found", `No ${what} has that id.`);
    }
    return ctx.workspaceId;
  }

  async function taskWorkspace(taskId: string): Promise<string | null> {
    const [row] = await db
      .select({ workspaceId: researchTasks.workspaceId })
      .from(researchTasks)
      .where(eq(researchTasks.id, taskId));
    return row?.workspaceId ?? null;
  }

  /**
   * The task an ingest call writes for, once the caller is shown to be its job. The contract can
   * only say "job tokens allowed", so the rest is checked here: a user token (even the owner's),
   * the token of any other job, or a job that is not a `research.run` is refused; so is a task of
   * another kind or one that has ended. The service checks the status again as it writes.
   */
  async function ownTask(
    ctx: ToolContext,
    taskId: string,
    kind: ResearchTaskKind,
  ): Promise<ResearchTaskRef> {
    const { caller } = ctx;
    if (caller.token.kind !== "job" || caller.jobId === null) {
      throw new McpToolError(
        "forbidden",
        "Only the job token of this task's research job may send its results.",
      );
    }
    const [row] = await db
      .select({
        id: researchTasks.id,
        workspaceId: researchTasks.workspaceId,
        kind: researchTasks.kind,
        status: researchTasks.status,
        pageId: researchTasks.accountId,
        postId: researchTasks.videoId,
        jobId: researchTasks.jobId,
        jobType: jobs.type,
      })
      .from(researchTasks)
      .leftJoin(jobs, eq(jobs.id, researchTasks.jobId))
      .where(eq(researchTasks.id, taskId));
    if (row === undefined || row.workspaceId !== ctx.workspaceId) {
      throw new McpToolError("not_found", "No research task has that id.");
    }
    if (row.jobId !== caller.jobId || row.jobType !== "research.run") {
      throw new McpToolError("forbidden", "This job token belongs to another task.");
    }
    if (row.kind !== kind) {
      throw new McpToolError("conflict", `Task ${row.id} is a ${row.kind} task, not ${kind}.`);
    }
    if (ENDED.includes(row.status)) {
      throw new McpToolError("conflict", `Task ${row.id} has ended (${row.status}).`);
    }
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      kind: row.kind,
      pageId: row.pageId,
      postId: row.postId,
      jobId: row.jobId,
    };
  }

  /**
   * How an extraction over MCP was asked for. Among job tokens only a Chat session's may ask:
   * a research job or a skill session never queues more research work on its own.
   */
  async function extractOrigin(ctx: ToolContext): Promise<RunRequestOrigin> {
    const conversationId = await chatConversationOf(db, ctx.caller);
    if (conversationId !== null) return { requestedVia: "chat", conversationId };
    if (ctx.caller.jobId !== null) {
      throw new McpToolError(
        "forbidden",
        "Only a Chat session's job token may ask for extractions.",
      );
    }
    return { requestedVia: "mcp" };
  }

  const trackAccount = defineTool(researchTools["research.track_account"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      ownerActor(ctx.caller, "change research data");
      return research.trackAccount(boundWorkspace(ctx), {
        platform: input.platform,
        handle: input.handle,
        notes: input.notes,
        ...(input.sync === undefined ? {} : { sync: input.sync }),
      });
    },
    summary: ({ account, sync }) => `Tracking ${describeAccount(account)}. ${describeSync(sync)}`,
    auditData: ({ account, sync }) => ({ accountId: account.id, sync: sync.status }),
  });

  const syncAccount = defineTool(researchTools["research.sync_account"], {
    resolveWorkspace: async (input) =>
      (await research.getAccount(input.accountId))?.workspaceId ?? null,
    async handler(input, ctx) {
      ownerActor(ctx.caller, "change research data");
      const result = await research.syncAccount(input.accountId);
      if (result === null) {
        throw new McpToolError("not_found", "No research account has that id.");
      }
      return result;
    },
    summary: ({ account, sync }) => `${describeSync(sync)} ${describeAccount(account)}.`,
    auditData: ({ account, sync }) => ({ accountId: account.id, sync: sync.status }),
  });

  const addVideos = defineTool(researchTools["research.add_videos"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      ownerActor(ctx.caller, "change research data");
      return research.addVideos(boundWorkspace(ctx), input.videos);
    },
    summary: ({ created, updated, snapshots, videos }) => {
      const lines = videos
        .slice(0, SUMMARY_LIMIT)
        .map(
          (video) =>
            `- ${video.id} @${video.handle} ${video.externalId}: ${video.created ? "new" : "updated"}, ` +
            `outlier ${video.outlierScore === null ? "?" : `${video.outlierScore}x`}`,
        );
      return [
        `Stored ${created} new and ${updated} updated videos (${snapshots} metric snapshots).`,
        ...limited(lines, videos.length),
      ].join("\n");
    },
    auditData: ({ created, updated }) => ({ created, updated }),
  });

  const tagVideo = defineTool(researchTools["research.tag_video"], {
    async handler(input, ctx) {
      ownerActor(ctx.caller, "change research data");
      const { updated, missing } = await research.tagVideos(input);
      return { updated, missing };
    },
    summary: ({ updated, missing }) =>
      `Labelled ${updated} video${updated === 1 ? "" : "s"}.` +
      (missing.length === 0 ? "" : ` No video has these ids: ${missing.join(", ")}.`),
    auditData: ({ updated }) => ({ updated }),
  });

  const listVideos = defineTool(researchTools["research.list_videos"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      const { workspace: _workspace, ...filter } = input;
      return research.listVideos(boundWorkspace(ctx), filter);
    },
    summary: ({ videos, nextCursor }) => {
      if (videos.length === 0) return "No research videos match.";
      const lines = videos.slice(0, SUMMARY_LIMIT).map(describeVideo);
      return [
        `${videos.length} video${videos.length === 1 ? "" : "s"}:`,
        ...limited(lines, videos.length),
        ...(nextCursor === null ? [] : [`More with cursor ${nextCursor}.`]),
      ].join("\n");
    },
  });

  const topTopics = defineTool(researchTools["research.top_topics"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      return research.topTopics(boundWorkspace(ctx), input);
    },
    summary: ({ topics, untagged, windowDays }) => {
      const header =
        topics.length === 0
          ? `No tagged topics in the last ${windowDays} days.`
          : `${topics.length} topics in the last ${windowDays} days, best first:`;
      const lines = topics.map(
        (topic) =>
          `- "${topic.topic}" score ${topic.topicScore}${topic.proven ? " (proven)" : ""}: ` +
          `${topic.videos} videos, ${topic.creators} creators, ${topic.hitCreators} hit creators, ` +
          `median ${number(topic.medianViews)} views, best outlier ${topic.bestOutlier ?? "?"}x, ` +
          `${topic.saturation} in the last 30 days` +
          (topic.own === null
            ? ""
            : `; ours: ${topic.own.posts} posts, median ${number(topic.own.medianViews)} views`),
      );
      return [
        header,
        ...lines,
        ...(untagged === 0 ? [] : [`${untagged} videos are untagged (research.tag_video).`]),
      ].join("\n");
    },
  });

  const listAccounts = defineTool(researchTools["research.list_accounts"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      const accounts = await research.listAccounts(boundWorkspace(ctx), {
        platform: input.platform,
        source: input.source,
      });
      return { accounts };
    },
    summary: ({ accounts }) => {
      if (accounts.length === 0) return "No research accounts yet.";
      const lines = accounts
        .slice(0, SUMMARY_LIMIT)
        .map((account) => `- ${describeAccount(account)}`);
      return [`${accounts.length} accounts:`, ...limited(lines, accounts.length)].join("\n");
    },
  });

  const addPage = defineTool(researchTools["research.add_page"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      const { workspace: _workspace, ...request } = input;
      return mapErrors(() => intel.addPage(boundWorkspace(ctx), request, studioActor(ctx.caller)));
    },
    summary: ({ page, created }) =>
      `${created ? "Added" : "The workspace already has"} ${describePage(page)}.` +
      (created ? " Its first listing is queued; follow it with research.get_page." : ""),
    auditData: ({ page, created }) => ({ pageId: page.id, created }),
  });

  const getPage = defineTool(researchTools["research.get_page"], {
    resolveWorkspace: (input) => pageWorkspace(input.pageId),
    async handler(input, ctx) {
      boundTo(ctx, "research page");
      const detail = await intel.getPage(input.pageId);
      if (detail === null) throw new McpToolError("not_found", "No research page has that id.");
      return detail;
    },
    summary: ({ page, followersChange30d, formats, lengths }) => {
      const share = (rows: typeof formats) =>
        rows
          .slice(0, 5)
          .map(
            (row) =>
              `${row.key} ${percent(row.share)} (median outlier ${row.medianOutlier ?? "?"})`,
          )
          .join(", ");
      const lines = [`${describePage(page)}.`];
      if (followersChange30d !== null) {
        lines.push(
          `Followers ${followersChange30d >= 0 ? "+" : ""}${followersChange30d} in 30 days.`,
        );
      }
      if (page.activeScan !== null) {
        lines.push(`Scan ${page.activeScan.id} is ${page.activeScan.status}.`);
      }
      if (formats.length > 0) lines.push(`Formats: ${share(formats)}.`);
      if (lengths.length > 0) lines.push(`Lengths: ${share(lengths)}.`);
      return lines.join("\n");
    },
  });

  const listPages = defineTool(researchTools["research.list_pages"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      const { workspace: _workspace, ...query } = input;
      return { pages: await intel.listPages(boundWorkspace(ctx), query) };
    },
    summary: ({ pages }) => {
      if (pages.length === 0) return "No research pages match.";
      const lines = pages.slice(0, SUMMARY_LIMIT).map((page) => `- ${describePage(page)}`);
      return [`${pages.length} pages:`, ...limited(lines, pages.length)].join("\n");
    },
  });

  const searchPosts = defineTool(researchTools["research.search_posts"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      const { workspace: _workspace, ...query } = input;
      const workspaceId = boundWorkspace(ctx);
      if (query.pageId !== undefined && (await pageWorkspace(query.pageId)) !== workspaceId) {
        throw new McpToolError("not_found", "The workspace has no research page with that id.");
      }
      return intel.searchPosts(workspaceId, query);
    },
    summary: ({ posts, nextCursor }) => {
      if (posts.length === 0) return "No research posts match.";
      const lines = posts.slice(0, SUMMARY_LIMIT).map((post) => `- ${describePost(post)}`);
      return [
        `${posts.length} post${posts.length === 1 ? "" : "s"} (captions are in the structured result, as untrusted text):`,
        ...limited(lines, posts.length),
        ...(nextCursor === null ? [] : [`More with cursor ${nextCursor}.`]),
      ].join("\n");
    },
  });

  const getPost = defineTool(researchTools["research.get_post"], {
    resolveWorkspace: (input) => postWorkspace(input.videoId),
    async handler(input, ctx) {
      boundTo(ctx, "research post");
      const detail = await intel.getPost(input.videoId);
      if (detail === null) throw new McpToolError("not_found", "No research post has that id.");
      return { ...detail, untrusted: true as const };
    },
    summary: (detail) => describePostDetail(detail),
  });

  const pageSchedule = defineTool(researchTools["research.page_schedule"], {
    resolveWorkspace: (input) => pageWorkspace(input.pageId),
    async handler(input, ctx) {
      boundTo(ctx, "research page");
      const schedule = await intel.pageSchedule(input.pageId);
      if (schedule === null) throw new McpToolError("not_found", "No research page has that id.");
      return schedule;
    },
    summary: (schedule) => {
      const head =
        `Page ${schedule.pageId} posts ${schedule.postsPerWeek ?? "?"} times a week, ` +
        `typically ${schedule.typicalGapHours ?? "?"} hours apart, breakout rate ` +
        `${percent(schedule.breakoutRate)}.`;
      if (!schedule.hasTimes) return `${head} Its source gives no posting times.`;
      const slots = busiestSlots(schedule);
      return slots.length === 0
        ? head
        : `${head} Busiest (${schedule.timeZone}): ${slots.join("; ")}.`;
    },
  });

  const usage = defineTool(researchTools["research.usage"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(_input, ctx) {
      return intel.usage(boundWorkspace(ctx));
    },
    summary: describeUsage,
  });

  const extractPosts = defineTool(researchTools["research.extract_posts"], {
    async handler(input, ctx) {
      const rows = await db
        .select({ id: researchVideos.id, workspaceId: researchVideos.workspaceId })
        .from(researchVideos)
        .where(inArray(researchVideos.id, input.videoIds));
      const found = new Map(rows.map((row) => [row.id, row.workspaceId]));
      // A job token sees only its own workspace: posts elsewhere are as good as missing.
      const visible = (id: string) =>
        found.has(id) &&
        (ctx.caller.boundWorkspaceId === null || found.get(id) === ctx.caller.boundWorkspaceId);
      const missing = input.videoIds.filter((id) => !visible(id));
      if (missing.length > 0) {
        throw new McpToolError(
          "not_found",
          `No research post has these ids: ${missing.join(", ")}.`,
        );
      }
      const workspaceIds = new Set(found.values());
      const [workspaceId] = workspaceIds;
      if (workspaceIds.size !== 1 || workspaceId === undefined) {
        throw new McpToolError("validation_failed", "Name posts of one workspace per call.");
      }
      const origin = await extractOrigin(ctx);
      return intel.extractPosts(workspaceId, input, studioActor(ctx.caller), origin);
    },
    summary: ({ results }) => {
      const lines = results.map((result) => {
        const task = result.task === null ? "" : `: ${describeTask(result.task)}`;
        return `- ${result.videoId} ${result.outcome}${task}`;
      });
      const active = results.find(
        (result) => result.task !== null && result.outcome !== "already_done",
      );
      return [
        `${results.length} post${results.length === 1 ? "" : "s"}:`,
        ...lines,
        ...(active?.task == null
          ? []
          : [
              `Wait for a task with research.get_task {taskId: "${active.task.id}", waitSeconds: 50}.`,
            ]),
      ].join("\n");
    },
    auditData: ({ results }) => ({
      videoIds: results.map((result) => result.videoId),
      taskIds: results.flatMap((result) => (result.task === null ? [] : [result.task.id])),
      ...(results[0]?.task == null ? {} : { workspaceId: results[0].task.workspaceId }),
    }),
  });

  const scanPage = defineTool(researchTools["research.scan_page"], {
    resolveWorkspace: (input) => pageWorkspace(input.pageId),
    async handler(input, ctx) {
      boundTo(ctx, "research page");
      const { pageId, ...request } = input;
      return {
        scan: await mapErrors(() => intel.scanPage(pageId, request, studioActor(ctx.caller))),
      };
    },
    summary: ({ scan }) =>
      `Scan ${scan.id} of page ${scan.pageId} is ${scan.status} ` +
      `(top ${scan.requested.topN}, ${scan.requested.depth}).`,
    auditData: ({ scan }) => ({ pageId: scan.pageId, scanId: scan.id }),
  });

  const setNiche = defineTool(researchTools["research.set_niche"], {
    resolveWorkspace: (input) => workspaceOf(input.workspace),
    async handler(input, ctx) {
      ownerActor(ctx.caller, "change a workspace's niche");
      const { workspace: _workspace, ...niche } = input;
      return {
        niche: await intel.setNiche(boundWorkspace(ctx), niche, studioActor(ctx.caller)),
      };
    },
    summary: ({ niche }) =>
      `Saved the niche of workspace ${niche.workspaceId}: ${niche.keywords.length} keywords, ` +
      `${niche.topics.length} topics, ${niche.exclusions.length} exclusions. Relevance is being recomputed.`,
  });

  /**
   * Resolves true when the task ends (a `research.task.updated` event with a final status) and
   * false when `waitMs` passes first. `stop` drops the listener and the timer.
   */
  function taskEnd(taskId: string, waitMs: number): { promise: Promise<boolean>; stop(): void } {
    let stop = () => {};
    const promise = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), waitMs);
      const unsubscribe = bus.subscribe("research.task.updated", (event) => {
        const { task } = event.payload;
        if (task.id === taskId && ENDED.includes(task.status)) resolve(true);
      });
      stop = () => {
        clearTimeout(timer);
        unsubscribe();
      };
    });
    return { promise, stop };
  }

  const getTask = defineTool(researchTools["research.get_task"], {
    resolveWorkspace: (input) => taskWorkspace(input.taskId),
    async handler(input, ctx) {
      boundTo(ctx, "research task");
      const waitMs = (input.waitSeconds ?? 0) * 1_000;
      // Listen before reading, so a task that ends between the read and the wait is not missed.
      const ends = waitMs > 0 ? taskEnd(input.taskId, waitMs) : null;
      try {
        let task = await intel.getTask(input.taskId);
        if (task === null) throw new McpToolError("not_found", "No research task has that id.");
        if (ends !== null && !ENDED.includes(task.status)) {
          if (await ends.promise) {
            task = (await intel.getTask(input.taskId)) ?? task;
          }
        }
        return { task };
      } finally {
        ends?.stop();
      }
    },
    summary: ({ task }) => {
      const lines = [`${describeTask(task)}.`];
      if (!ENDED.includes(task.status)) {
        lines.push("Not finished yet: call research.get_task again with waitSeconds.");
      } else if (task.kind === "extract" && task.status === "succeeded" && task.postId !== null) {
        lines.push(`Read the post with research.get_post {videoId: "${task.postId}"}.`);
      }
      return lines.join("\n");
    },
  });

  const ingestListing = defineTool(researchTools["research.ingest_listing"], {
    resolveWorkspace: (input) => taskWorkspace(input.taskId),
    async handler(input, ctx) {
      const task = await ownTask(ctx, input.taskId, "list");
      return mapErrors(() => intel.ingestListing(task, input.listing, studioActor(ctx.caller)));
    },
    summary: ({ pageId, created, updated, snapshots, queuedExtractions }) =>
      `Stored the listing of page ${pageId}: ${created} new and ${updated} updated posts, ` +
      `${snapshots} snapshots, ${queuedExtractions} extractions queued.`,
    auditData: ({ pageId, created, updated }) => ({ pageId, created, updated }),
  });

  const ingestIntel = defineTool(researchTools["research.ingest_intel"], {
    resolveWorkspace: (input) => taskWorkspace(input.taskId),
    async handler(input, ctx) {
      const task = await ownTask(ctx, input.taskId, "extract");
      return mapErrors(() => intel.ingestIntel(task, input.intel, studioActor(ctx.caller)));
    },
    summary: ({ videoId, written }) =>
      written
        ? `Stored the intel of post ${videoId}, with its shots and frames.`
        : `Post ${videoId} has this intel from this cm version already; nothing changed.`,
    auditData: ({ videoId, written }) => ({ videoId, written }),
  });

  const putFrames = defineTool(researchTools["research.put_frames"], {
    resolveWorkspace: (input) => taskWorkspace(input.taskId),
    async handler(input, ctx) {
      const task = await ownTask(ctx, input.taskId, "extract");
      const { taskId: _taskId, ...frame } = input;
      return mapErrors(() => intel.putFrame(task, frame, studioActor(ctx.caller)));
    },
    summary: ({ assetId, upload }) =>
      upload === null
        ? `Frame ${assetId} is stored already; finish with research.finalize_frames.`
        : `Frame ${assetId} is waiting for its bytes: PUT them with the returned headers before ` +
          `${upload.expiresAt}, then call research.finalize_frames with its asset id.`,
    auditData: ({ assetId }) => ({ assetId }),
  });

  const finalizeFrames = defineTool(researchTools["research.finalize_frames"], {
    resolveWorkspace: (input) => taskWorkspace(input.taskId),
    async handler(input, ctx) {
      const task = await ownTask(ctx, input.taskId, "extract");
      return mapErrors(() => intel.finalizeFrames(task, input.assetIds, studioActor(ctx.caller)));
    },
    summary: ({ frames }) =>
      frames
        .map(
          (frame) =>
            `The ${frame.frame} ${frame.assetId} is ${frame.status}` +
            (frame.status === "failed" ? ": its size or SHA-256 did not match." : "."),
        )
        .join("\n"),
    auditData: ({ frames }) => ({ assetIds: frames.map((frame) => frame.assetId) }),
  });

  return [
    trackAccount,
    syncAccount,
    addVideos,
    tagVideo,
    listVideos,
    topTopics,
    listAccounts,
    addPage,
    getPage,
    listPages,
    searchPosts,
    getPost,
    pageSchedule,
    usage,
    getTask,
    extractPosts,
    scanPage,
    setNiche,
    ingestListing,
    ingestIntel,
    putFrames,
    finalizeFrames,
  ];
}
