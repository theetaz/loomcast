import {
  CONCURRENCY_CLASSES,
  type ConcurrencyClass,
  type Credits,
  type DeviceCapacity,
  type DevicesCapacity,
  getJobDefinition,
  isJobType,
  type JobType,
  STUDIO_REVIEW_LABEL,
} from "@loomcast/contracts";
import { type Database, devices, jobs } from "@loomcast/db";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { EventBus, Unsubscribe } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";

/** `devices.capacity.changed` is published at most once per this interval. */
export const CAPACITY_EVENT_INTERVAL_MS = 1_000;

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
}

/** Where the live agents come from: the bridge hub of this process. */
export interface CapacitySource {
  agents(): readonly AgentLoad[];
}

/**
 * The live capacity reader the bridge hub installs into `deps.capacity` (replacing the stub's
 * `snapshot` in place). Its answers are synchronous, read from a cache of the devices, the running
 * jobs and the queue counts that `refresh` reloads; the cache follows the bus (`job.enqueued`,
 * `job.updated`, `device.status`, `device.revoked`) and `changed`.
 */
export interface CapacityTracker {
  /** Every paired device that is not revoked with its load, and the queue per class. */
  snapshot(): DevicesCapacity;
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
 * eye review, the skill's name, or the job type.
 */
export function jobLabel(
  type: string,
  facts: { tool?: string | null; skill?: string | null } = {},
): string {
  switch (type) {
    case "tool.run":
      return facts.tool ? facts.tool.replaceAll(".", " ") : "Tool run";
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

interface Cache {
  /** Every paired device, newest first, revoked ones included. */
  devices: CachedDevice[];
  running: CachedRunning[];
  queued: Record<ConcurrencyClass, number>;
}

const EMPTY_CACHE: Cache = { devices: [], running: [], queued: perClass(() => 0) };

export function createCapacityTracker(deps: CapacityDeps): CapacityTracker {
  const { db, bus, logger } = deps;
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
    const [deviceRows, active, queuedRows] = await Promise.all([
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
                label: jobLabel(job.type, { tool: job.tool, skill: job.skill }).slice(0, 200),
                startedAt: (job.startedAt ?? job.dispatchedAt ?? job.createdAt).toISOString(),
              },
            ],
      ),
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
        };
      });
    return { devices: result, queued: { ...cache.queued } };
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
