import { type LiveEvent, RESEARCH_RECOMPUTE_DEBOUNCE_MS } from "@loomcast/contracts";
import { type Database, workspaces } from "@loomcast/db";
import { eq } from "drizzle-orm";
import type { CapacityReader, Presence } from "../../deps";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, type Executor } from "../../lib/db";
import { conflict } from "../../lib/errors";
import type { Logger } from "../../lib/logger";
import type { FetchLike } from "../../lib/meta-graph";
import type { AssetsService } from "../assets/service";
import type { DiscoveryDeps, lookupInstagramAccount } from "../competitors/discovery";
import type { JobHooks } from "../jobs/hooks";
import type { JobsService } from "../jobs/service";
import type { KbService } from "../kb/service";
import type { Scheduler } from "../scheduler/scheduler";
import { OFFLINE_LIVE, type RunLive } from "../studio/live";
import { createResearchExecutor, type ResearchExecutor } from "./executor";
import type { IdeasDeps } from "./ideas/service";

/**
 * What the research core needs. `ModuleDeps` has all of it; tests pass their own. `random` drives
 * the pacing and refresh jitter (seed it in tests).
 */
export interface ResearchCoreDeps extends Omit<DiscoveryDeps, "vault" | "platforms"> {
  /** For Business Discovery; without both, Instagram pages are listed by studio Macs. */
  vault?: DiscoveryDeps["vault"] | undefined;
  platforms?: DiscoveryDeps["platforms"] | undefined;
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  jobs: Pick<JobsService, "enqueue" | "scheduleRetry" | "releaseNow" | "get">;
  kb: KbService;
  scheduler?: Pick<Scheduler, "enqueue"> | undefined;
  /** Which devices are online and why jobs wait; offline without it. */
  live?: RunLive | undefined;
  presence?: Presence | undefined;
  capacity?: CapacityReader | undefined;
  random?: (() => number) | undefined;
  /** Job hooks for the executor's lifecycle (cancels). */
  hooks?: JobHooks | undefined;
  /** Queues `research.run` jobs; by default through `jobs`. */
  executor?: ResearchExecutor | undefined;
  /** Business Discovery; tests pass a fake. */
  instagramLookup?: typeof lookupInstagramAccount | undefined;
  /**
   * Whether thumbnails and profile pictures are fetched and stored (`research.media`): on when
   * object storage is configured. Off, posts show their extraction cover and pages their initials.
   */
  media?: boolean | undefined;
  /** Fetches thumbnails and profile pictures from the platforms; tests pass a fake. */
  fetch?: FetchLike | undefined;
  /** Paces fetches to one host; tests pass one that does not wait. */
  pause?: ((ms: number) => Promise<void>) | undefined;
  /** The daily ideas' network (tests pass a fake fetch) and the Reddit app, if any. */
  ideas?: IdeasDeps | undefined;
}

/** What a listing hands the media work once it commits: the page and its picture's address. */
export interface MediaHook {
  afterListing(executor: Executor, pageId: string, avatarUrl: string | null): void;
}

/** The deps with defaults filled in, shared by the research services. */
export interface ResearchContext {
  deps: ResearchCoreDeps;
  db: Database;
  clock: Clock;
  logger: Logger;
  live: RunLive;
  random: () => number;
  executor: ResearchExecutor;
  /**
   * Runs `work` once `executor` commits, in the background (a server-side listing). Failures
   * are logged. `idle()` resolves when no such work runs; tests await it.
   */
  defer(executor: Executor, label: string, work: () => Promise<unknown>): void;
  idle(): Promise<void>;
  /** Publishes `event` once `executor` commits (at once outside a transaction). */
  publish(executor: Executor, event: LiveEvent): void;
  /** The workspace row, or null; `archived` workspaces are returned too. */
  workspace(executor: Executor, workspaceId: string): Promise<WorkspaceInfo | null>;
  /** Queues `research.recompute` for the workspace, debounced (no-op without a scheduler). */
  scheduleRecompute(executor: Executor, workspaceId: string): Promise<void>;
  /**
   * A one-hour URL of a stored image (a frame, a thumbnail, a profile picture), or null when it
   * cannot be signed (no asset, no storage, not ready).
   */
  sign(assetId: string | null): Promise<string | null>;
  /** Set by the core: fetches a listed page's thumbnails and picture after the listing commits. */
  media: MediaHook | null;
}

export interface WorkspaceInfo {
  id: string;
  timeZone: string;
  archived: boolean;
  createdBy: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `id` can be a row id; anything else is simply not found. */
export function isId(id: string): boolean {
  return UUID_RE.test(id);
}

export const archivedWorkspace = () =>
  conflict("The workspace is archived. Restore it before changing its research.", {
    reason: "archived",
  });

export function createResearchContext(deps: ResearchCoreDeps): ResearchContext {
  const live: RunLive =
    deps.live ??
    (deps.presence !== undefined && deps.capacity !== undefined
      ? { presence: deps.presence, capacity: deps.capacity, clock: deps.clock }
      : { ...OFFLINE_LIVE, clock: deps.clock });
  const running = new Set<Promise<unknown>>();
  return {
    deps,
    executor:
      deps.executor ??
      createResearchExecutor({
        db: deps.db,
        bus: deps.bus,
        clock: deps.clock,
        hooks: deps.hooks,
        jobs: deps.jobs,
      }),
    defer(executor, label, work) {
      afterCommit(executor, () => {
        const promise = work()
          .catch((error: unknown) =>
            deps.logger.error({ err: error, work: label }, "research work failed"),
          )
          .finally(() => running.delete(promise));
        running.add(promise);
      });
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running]);
    },
    db: deps.db,
    clock: deps.clock,
    logger: deps.logger,
    live,
    media: null,
    async sign(assetId) {
      if (assetId === null) return null;
      try {
        return (await deps.assets.url(assetId))?.url ?? null;
      } catch {
        return null;
      }
    },
    random: deps.random ?? Math.random,
    publish(executor, event) {
      afterCommit(executor, () => deps.bus.publish(event));
    },
    async workspace(executor, workspaceId) {
      if (!isId(workspaceId)) return null;
      const [row] = await executor
        .select({
          id: workspaces.id,
          timeZone: workspaces.timeZone,
          status: workspaces.status,
          createdBy: workspaces.createdBy,
        })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      if (row === undefined) return null;
      return {
        id: row.id,
        timeZone: row.timeZone,
        archived: row.status === "archived",
        createdBy: row.createdBy,
      };
    },
    async scheduleRecompute(executor, workspaceId) {
      if (deps.scheduler === undefined) return;
      await deps.scheduler.enqueue(
        executor,
        "research.recompute",
        { workspaceId },
        {
          runAt: new Date(deps.clock.now().getTime() + RESEARCH_RECOMPUTE_DEBOUNCE_MS),
          dedupeKey: `research.recompute:${workspaceId}`,
          onDuplicate: "reschedule",
        },
      );
    },
  };
}
