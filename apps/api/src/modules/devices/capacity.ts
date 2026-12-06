import {
  type ChatRuntime,
  CONCURRENCY_CLASSES,
  type ConcurrencyClass,
  type Credits,
  type DeviceCapacity,
  type DevicesCapacity,
  getJobDefinition,
  isJobType,
  type JobType,
  STUDIO_REVIEW_LABEL,
  type StudioRunWait,
} from "@loomcast/contracts";
import { type Database, devices, type JobRow, jobs } from "@loomcast/db";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { CapacityReader } from "../../deps";
import type { EventBus, Unsubscribe } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";

/** `devices.capacity.changed` is published at most once per this interval. */
export const CAPACITY_EVENT_INTERVAL_MS = 1_000;

/**
 * Most queued jobs kept in memory to count `ahead`. A job past it is still answered, counting
 * every cached job of its class at its priority or better.
 */
export const CAPACITY_QUEUE_LIMIT = 5_000;

/** One connected studio agent's capacity, as its bridge session knows it. */
export interface AgentLoad {
  deviceId: string;
  agentVersion: string;
  /** Job types it advertised in `hello`. */
  jobTypes: readonly JobType[];
  /** Total slots per class (`hello.capabilities.slots`, or its first credits). */
  slots: Credits;
  /** Free slots per class, net of assignments not yet answered. */
  free: Credits;
  /** Its working `cm`, or null when it reported none. */
  cm: { version: string } | null;
  /** Runnable tools it listed; null for an agent that reports no capabilities (any tool). */
  tools: readonly string[] | null;
  /** Chat runtimes it listed (`claude`, `codex`); null for an agent that reports none. */
  runtimes?: readonly ChatRuntime[] | null;
}

/** Where the live agents come from: the bridge hub of this process. */
export interface CapacitySource {
  agents(): readonly AgentLoad[];
}

/** The parts of a job that decide why it waits. */
export type WaitingJob = Pick<
  JobRow,
  "id" | "type" | "status" | "payload" | "deviceAffinity" | "priority" | "notBefore"
> &
  Partial<Pick<JobRow, "cancelRequestedAt">>;

/**
 * The live capacity reader the bridge hub installs into `deps.capacity` (replacing the stub's
 * methods in place). Its answers are synchronous, read from a cache of the devices, the running
 * jobs and the queue that `refresh` reloads; the cache follows the bus (`job.enqueued`,
 * `job.updated`, `device.status`, `device.revoked`) and `changed`.
 *
 * `waitFor(job)` answers why a queued job waits, in this order:
 * - `backoff` (`retryAt`): an automatic retry held by `not_before`.
 * - `device_offline` (`deviceId`, `deviceName`): it must run on a Mac (affinity) that is not
 *   connected. Affinity to a revoked device is ignored, as the dispatcher ignores it.
 * - `no_capable_agent` (with that Mac): the affinity Mac is online but cannot run it.
 * - `device_busy` (`deviceId`, `deviceName`, `ahead`): the affinity Mac is online and able.
 * - `no_agent`: no studio Mac is connected.
 * - `no_capable_agent` (`deviceId`, `deviceName` of an online Mac): none of the connected Macs
 *   runs the job type, has a slot of its class, or lists its tool.
 * - `busy` (`ahead`): capable Macs are connected and busy.
 *
 * `ahead` counts queued jobs of the same class that come first in claim order (priority, then
 * age) and are not held by `not_before`; for `device_busy`, only those that Mac may take. Null
 * for a job that is not queued, or whose cancel was asked for.
 */
export interface CapacityTracker extends CapacityReader {
  snapshot(): DevicesCapacity;
  waitFor(job: WaitingJob): StudioRunWait | null;
  /** Reloads the cache from the database. Calls while one runs are folded into one more. */
  refresh(): Promise<void>;
  /**
   * Something that changes the picture happened (hello, credits, a disconnect): reload the
   * cache, then publish `devices.capacity.changed` now, or once the interval since the last one
   * has passed. Does nothing while no source is attached.
   */
  changed(): void;
  /**
   * Makes `source` the live agents and follows the bus. Returns the function that detaches it;
   * that resolves once a reload in flight has finished.
   */
  attach(source: CapacitySource): () => Promise<void>;
}

export interface CapacityDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  /** Least time between two `devices.capacity.changed` events. */
  minIntervalMs?: number;
}

const NO_AGENTS: CapacitySource = { agents: () => [] };

/**
 * Words for a running job in the "Studio Macs" strip: the tool with spaces (`cm analyze`), the
 * eye review, the skill's name, research work by what it does (`List @handle`, `Extract a post`),
 * or the job type.
 */
export function jobLabel(
  type: string,
  facts: { tool?: string | null; skill?: string | null; handle?: string | null } = {},
): string {
  switch (type) {
    case "tool.run":
      return facts.tool ? facts.tool.replaceAll(".", " ") : "Tool run";
    case "research.run":
      if (facts.tool === "cm.research.page") {
        return facts.handle ? `List @${facts.handle}` : "List a page";
      }
      return facts.tool === "cm.extract" ? "Extract a post" : "Research";
    case "studio.review":
      return STUDIO_REVIEW_LABEL;
    case "studio.run_skill":
      return facts.skill ?? "Skill run";
    case "producer.chat":
      return "Chat turn";
    default:
      return type;
  }
}

/** The class of a job type as stored, or null for a type this build does not know. */
export function classOf(type: string): ConcurrencyClass | null {
  return isJobType(type) ? getJobDefinition(type).concurrencyClass : null;
}

/**
 * True when `agent` may run `job`: it advertises the type, has slots of its class and, for a tool
 * or research job, lists the tool.
 */
export function canRun(agent: AgentLoad, job: Pick<WaitingJob, "type" | "payload">): boolean {
  const cls = classOf(job.type);
  if (cls === null || !agent.jobTypes.includes(job.type) || agent.slots[cls] <= 0) {
    return false;
  }
  if ((job.type === "tool.run" || job.type === "research.run") && agent.tools !== null) {
    const tool = job.payload.tool;
    return typeof tool === "string" && agent.tools.includes(tool);
  }
  return true;
}

function perClass<T>(make: (cls: ConcurrencyClass) => T): Record<ConcurrencyClass, T> {
  return Object.fromEntries(CONCURRENCY_CLASSES.map((cls) => [cls, make(cls)])) as Record<
    ConcurrencyClass,
    T
  >;
}

interface CachedDevice {
  id: string;
  name: string;
  agentVersion: string | null;
  revoked: boolean;
}

interface CachedRunning {
  id: string;
  cls: ConcurrencyClass | null;
  deviceId: string;
  runId: string | null;
  label: string;
  startedAt: string;
}

interface CachedQueued {
  id: string;
  cls: ConcurrencyClass | null;
  priority: number;
  notBefore: number | null;
  deviceAffinity: string | null;
}

interface Cache {
  /** Every paired device, newest first, revoked ones included (to ignore their affinity). */
  devices: CachedDevice[];
  running: CachedRunning[];
  /** Queued jobs in claim order, without cancel-requested ones. */
  queue: CachedQueued[];
  queued: Record<ConcurrencyClass, number>;
}

const EMPTY_CACHE: Cache = { devices: [], running: [], queue: [], queued: perClass(() => 0) };

export function createCapacityTracker(deps: CapacityDeps): CapacityTracker {
  const { db, bus, clock, logger } = deps;
  const minIntervalMs = deps.minIntervalMs ?? CAPACITY_EVENT_INTERVAL_MS;
  let source: CapacitySource = NO_AGENTS;
  let attached = false;
  let cache: Cache = EMPTY_CACHE;
  let loading: Promise<void> | null = null;
  let reloadAgain = false;
  let cooling: NodeJS.Timeout | null = null;
  let dirty = false;
  let subscriptions: Unsubscribe[] = [];

  async function load(): Promise<Cache> {
    const [deviceRows, active, queueRows, queuedRows] = await Promise.all([
      db
        .select({
          id: devices.id,
          name: devices.name,
          agentVersion: devices.agentVersion,
          revokedAt: devices.revokedAt,
        })
        .from(devices)
        .orderBy(desc(devices.createdAt), desc(devices.id)),
      db
        .select({
          id: jobs.id,
          type: sql<string>`${jobs.type}::text`,
          deviceId: jobs.claimedByDevice,
          runId: sql<string | null>`${jobs.payload}->>'runId'`,
          tool: sql<string | null>`${jobs.payload}->>'tool'`,
          skill: sql<string | null>`${jobs.payload}->'skill'->>'name'`,
          handle: sql<string | null>`${jobs.payload}->'target'->>'handle'`,
          startedAt: jobs.startedAt,
          dispatchedAt: jobs.dispatchedAt,
          createdAt: jobs.createdAt,
        })
        .from(jobs)
        .where(
          and(inArray(jobs.status, ["dispatched", "running"]), isNotNull(jobs.claimedByDevice)),
        )
        .orderBy(asc(jobs.dispatchedAt), asc(jobs.id)),
      db
        .select({
          id: jobs.id,
          type: sql<string>`${jobs.type}::text`,
          priority: jobs.priority,
          notBefore: jobs.notBefore,
          deviceAffinity: jobs.deviceAffinity,
        })
        .from(jobs)
        .where(and(eq(jobs.status, "queued"), isNull(jobs.cancelRequestedAt)))
        .orderBy(asc(jobs.priority), asc(jobs.createdAt), asc(jobs.id))
        .limit(CAPACITY_QUEUE_LIMIT),
      db
        .select({ type: sql<string>`${jobs.type}::text`, count: count() })
        .from(jobs)
        .where(and(eq(jobs.status, "queued"), isNull(jobs.cancelRequestedAt)))
        .groupBy(jobs.type),
    ]);
    const queued = perClass(() => 0);
    for (const row of queuedRows) {
      const cls = classOf(row.type);
      if (cls !== null) {
        queued[cls] += Number(row.count);
      }
    }
    return {
      devices: deviceRows.map((row) => ({
        id: row.id,
        name: row.name,
        agentVersion: row.agentVersion,
        revoked: row.revokedAt !== null,
      })),
      running: active.flatMap((job) =>
        job.deviceId === null
          ? []
          : [
              {
                id: job.id,
                cls: classOf(job.type),
                deviceId: job.deviceId,
                runId: job.runId,
                label: jobLabel(job.type, {
                  tool: job.tool,
                  skill: job.skill,
                  handle: job.handle,
                }).slice(0, 200),
                startedAt: (job.startedAt ?? job.dispatchedAt ?? job.createdAt).toISOString(),
              },
            ],
      ),
      queue: queueRows.map((row) => ({
        id: row.id,
        cls: classOf(row.type),
        priority: row.priority,
        notBefore: row.notBefore?.getTime() ?? null,
        deviceAffinity: row.deviceAffinity,
      })),
      queued,
    };
  }

  function refresh(): Promise<void> {
    if (loading !== null) {
      reloadAgain = true;
      return loading;
    }
    loading = (async () => {
      try {
        do {
          reloadAgain = false;
          cache = await load();
        } while (reloadAgain);
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  function snapshot(): DevicesCapacity {
    const agents = new Map(source.agents().map((agent) => [agent.deviceId, agent]));
    const result: DeviceCapacity[] = cache.devices
      .filter((device) => !device.revoked)
      .map((device) => {
        const agent = agents.get(device.id);
        if (agent === undefined) {
          return {
            id: device.id,
            name: device.name,
            online: false,
            agentVersion: device.agentVersion,
            cm: null,
            classes: perClass(() => ({ slots: 0, busy: 0 })),
            running: [],
          };
        }
        const mine = cache.running.filter((job) => job.deviceId === device.id);
        return {
          id: device.id,
          name: device.name,
          online: true,
          agentVersion: agent.agentVersion,
          cm: agent.cm,
          classes: perClass((cls) => ({
            slots: agent.slots[cls],
            busy: mine.filter((job) => job.cls === cls).length,
          })),
          running: mine.map((job) => ({
            jobId: job.id,
            runId: job.runId,
            label: job.label,
            startedAt: job.startedAt,
          })),
          ...(agent.runtimes == null ? {} : { runtimes: [...agent.runtimes] }),
        };
      });
    return { devices: result, queued: { ...cache.queued } };
  }

  /** Cached queued jobs of `job`'s class ahead of it, optionally only those `deviceId` may take. */
  function aheadOf(job: WaitingJob, deviceId?: string): number {
    const cls = classOf(job.type);
    const now = clock.now().getTime();
    const index = cache.queue.findIndex((entry) => entry.id === job.id);
    // A job the cache does not know yet is behind every cached job at its priority or better.
    const before =
      index === -1
        ? cache.queue.filter((entry) => entry.priority <= job.priority)
        : cache.queue.slice(0, index);
    return before.filter(
      (entry) =>
        entry.cls === cls &&
        (entry.notBefore === null || entry.notBefore <= now) &&
        (deviceId === undefined ||
          entry.deviceAffinity === null ||
          entry.deviceAffinity === deviceId),
    ).length;
  }

  function waitFor(job: WaitingJob): StudioRunWait | null {
    if (job.status !== "queued" || (job.cancelRequestedAt ?? null) !== null) {
      return null;
    }
    if (job.notBefore !== null && job.notBefore.getTime() > clock.now().getTime()) {
      return { reason: "backoff", retryAt: job.notBefore.toISOString() };
    }
    const agents = source.agents();
    const named = (id: string) => cache.devices.find((device) => device.id === id);
    if (job.deviceAffinity !== null) {
      const device = named(job.deviceAffinity);
      if (device !== undefined && !device.revoked) {
        const which = { deviceId: device.id, deviceName: device.name };
        const agent = agents.find((candidate) => candidate.deviceId === device.id);
        if (agent === undefined) {
          return { reason: "device_offline", ...which };
        }
        if (!canRun(agent, job)) {
          return { reason: "no_capable_agent", ...which };
        }
        return { reason: "device_busy", ...which, ahead: aheadOf(job, device.id) };
      }
    }
    const [first] = agents;
    if (first === undefined) {
      return { reason: "no_agent" };
    }
    if (!agents.some((agent) => canRun(agent, job))) {
      const name = named(first.deviceId)?.name;
      return {
        reason: "no_capable_agent",
        deviceId: first.deviceId,
        ...(name === undefined ? {} : { deviceName: name }),
      };
    }
    return { reason: "busy", ahead: aheadOf(job) };
  }

  function publish(): void {
    if (attached) {
      bus.publish({ type: "devices.capacity.changed", payload: { capacity: snapshot() } });
    }
  }

  function changed(): void {
    if (!attached) {
      return;
    }
    refresh().then(
      () => {
        if (!attached) {
          return;
        }
        if (cooling !== null) {
          dirty = true;
          return;
        }
        publish();
        cooling = setTimeout(() => {
          cooling = null;
          if (dirty) {
            dirty = false;
            publish();
          }
        }, minIntervalMs);
        cooling.unref();
      },
      (error: unknown) => logger.error({ err: error }, "could not reload the devices' capacity"),
    );
  }

  function stopFollowing(): void {
    for (const unsubscribe of subscriptions) {
      unsubscribe();
    }
    subscriptions = [];
  }

  return {
    snapshot,
    waitFor,
    refresh,
    changed,
    attach(next) {
      stopFollowing();
      source = next;
      attached = true;
      subscriptions = [
        // Assign, accept, complete, fail, requeue and cancel all pass through `job.updated`.
        bus.subscribe("job.updated", () => changed()),
        bus.subscribe("job.enqueued", () => changed()),
        bus.subscribe("device.status", () => changed()),
        bus.subscribe("device.revoked", () => changed()),
      ];
      changed();
      return async () => {
        if (source !== next) {
          return;
        }
        stopFollowing();
        source = NO_AGENTS;
        attached = false;
        dirty = false;
        if (cooling !== null) {
          clearTimeout(cooling);
          cooling = null;
        }
        try {
          await loading;
        } catch {
          // Already logged by `changed`.
        }
      };
    },
  };
}
