import {
  BATCH_RESERVE_MIN_SLOTS,
  BRIDGE_TIMINGS,
  CONCURRENCY_CLASSES,
  type ConcurrencyClass,
  type Credits,
  getJobDefinition,
  JOB_PRIORITIES,
  type JobCredentials,
  type JobType,
  MCP_PATH,
} from "@loomcast/contracts";
import { type Database, devices, type JobRow, jobs } from "@loomcast/db";
import { and, asc, eq, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import { afterCommit, type Transaction, transaction } from "../../lib/db";
import type { Logger } from "../../lib/logger";
import { createTokensService, type TokensService } from "../tokens/service";
import type { JobLifecycle } from "./lifecycle";
import { toJobSummary } from "./service";
import { statusesAllowing } from "./transitions";

/** What one studio agent can take right now. */
export interface DispatchTarget {
  deviceId: string;
  /** Job types the agent advertised in `hello`. */
  jobTypes: readonly JobType[];
  /** Free slots per concurrency class, net of jobs already sent and not yet answered. */
  credits: Credits;
  /**
   * Total slots per concurrency class (`hello.capabilities.slots`, or the first credits of an
   * agent that sends none). Orders agents by load; defaults to `credits`.
   */
  slots?: Credits;
  /**
   * Runnable tools the agent listed in `hello.capabilities.tools`: a `tool.run` job goes only to
   * an agent that lists its tool. Undefined for an agent that reports no capabilities, which may
   * take any tool, as before.
   */
  tools?: readonly string[];
  /** Jobs this agent must not get now, for example ones it is still stopping. */
  exclude?: readonly string[];
}

/**
 * One claimed job and the credentials minted for this assignment. `credentials` is null when the
 * job type's `mcpAccess` is `none`. The secret lives only in memory, from the claim until the
 * `job.assign` frame is written; it is never logged or stored.
 */
export interface Assignment {
  job: JobRow;
  credentials: JobCredentials | null;
}

/** A connected studio agent as the dispatcher sees it. */
export interface DispatchSession {
  readonly deviceId: string;
  /** Null while the session cannot take jobs (before `hello`, or closing). */
  target(): DispatchTarget | null;
  /**
   * Sends `job.assign`, with `credentials` when there are any. False when the socket is gone; the
   * job then goes back to the queue, which revokes the credentials.
   */
  assign(job: JobRow, credentials: JobCredentials | null): boolean;
}

/** Narrows one claim. */
export interface ClaimOptions {
  /** Only these classes. Defaults to every class the agent has a credit and a job type for. */
  classes?: readonly ConcurrencyClass[];
  /** At most this many jobs per class, and never more than the agent's credits. */
  limit?: number;
  /** Only jobs whose priority is below this (keeps `batch` jobs out of the reserved slot). */
  belowPriority?: number;
}

/**
 * The class whose last free slot `batch` jobs leave alone while the fleet has at least
 * `BATCH_RESERVE_MIN_SLOTS` of it, so an interactive run can always start.
 */
export const BATCH_RESERVE_CLASS: ConcurrencyClass = "tool";

export interface Dispatcher {
  /**
   * Claims queued jobs for one agent in a single transaction: `FOR UPDATE SKIP LOCKED` filtered by
   * its job types and device affinity, at most its credits per concurrency class (`producer`,
   * `render`, `tool`) or `options.limit`, in claim order `priority, created_at, id` and skipping
   * jobs whose `not_before` is still ahead. Each class is claimed on its own, so a `tool.run` job never
   * waits for a chat turn or a render, and a `tool.run` job goes only to an agent that advertised
   * the type and a `tool` credit.
   * The claimed jobs are `dispatched` to the device, with the attempt counted. A job whose type
   * has MCP access gets a fresh job token in the same transaction; any token left from an earlier
   * assignment is revoked first.
   */
  claim(target: DispatchTarget, options?: ClaimOptions): Promise<Assignment[]>;
  /**
   * Asks for a dispatch round. A round is fair: for each class it orders the agents by load
   * (`busy / slots`, least first, ties by a rotation that moves each round) and gives each agent
   * **one** job, then repeats these passes until one assigns nothing. Two agents with two free
   * slots each and two queued jobs get one job each. While the fleet has
   * `BATCH_RESERVE_MIN_SLOTS` or more `tool` slots, a `batch` job never takes the last free one. Calls while a round runs are folded into one more round. */
  trigger(): void;
  /** Runs dispatch rounds until no trigger is pending. */
  run(): Promise<void>;
  /** Resolves once the current round, if any, has finished. */
  idle(): Promise<void>;
}

export interface DispatcherDeps {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  lifecycle: JobLifecycle;
  /** The connected agents of this process. */
  sessions(): Iterable<DispatchSession>;
  /** The job lease; a job token lives for the job type's timeout plus one lease. */
  leaseMs?: number;
  /** Mints and revokes job tokens. Defaults to a tokens service on `db`. */
  tokens?: Pick<TokensService, "mintJobToken" | "revokeForJob">;
}

/** Job types per concurrency class, from the registry. */
function typesByClass(types: readonly JobType[]): Map<ConcurrencyClass, JobType[]> {
  const result = new Map<ConcurrencyClass, JobType[]>();
  for (const type of types) {
    const cls = getJobDefinition(type).concurrencyClass;
    result.set(cls, [...(result.get(cls) ?? []), type]);
  }
  return result;
}

/** True when the agent has a free slot of `cls` and runs a job type of that class. */
function takesClass(target: DispatchTarget, cls: ConcurrencyClass): boolean {
  return (
    target.credits[cls] > 0 &&
    target.jobTypes.some((type) => getJobDefinition(type).concurrencyClass === cls)
  );
}

/**
 * Keeps `tool.run` and `research.run` jobs whose tool the agent does not list out of its claim
 * (an agent may take listings but not extractions, for example without a WebP encoder).
 */
function toolFilter(tools: readonly string[] | undefined) {
  if (tools === undefined) {
    return undefined;
  }
  const notToolJob = sql`${jobs.type}::text not in ('tool.run', 'research.run')`;
  return tools.length === 0
    ? notToolJob
    : or(notToolJob, inArray(sql`${jobs.payload}->>'tool'`, [...tools]));
}

/** Slots and free slots of `cls` over every connected agent that runs a job type of the class. */
function fleetOf(
  sessions: readonly DispatchSession[],
  cls: ConcurrencyClass,
): { slots: number; free: number } {
  let slots = 0;
  let free = 0;
  for (const session of sessions) {
    const target = session.target();
    if (
      target === null ||
      !target.jobTypes.some((type) => getJobDefinition(type).concurrencyClass === cls)
    ) {
      continue;
    }
    free += target.credits[cls];
    slots += Math.max(target.slots?.[cls] ?? target.credits[cls], target.credits[cls]);
  }
  return { slots, free };
}

/**
 * How busy an agent is in `cls`, from 0 (idle) to 1 (full): `busy / slots`. Free credits above
 * the reported slots (an agent that grew its slots) read as an idle agent.
 */
export function loadOf(target: DispatchTarget, cls: ConcurrencyClass): number {
  const free = target.credits[cls];
  const slots = Math.max(target.slots?.[cls] ?? free, free);
  return slots === 0 ? 1 : (slots - free) / slots;
}

export function createDispatcher(deps: DispatcherDeps): Dispatcher {
  const { db, bus, clock, logger, lifecycle } = deps;
  const tokens = deps.tokens ?? createTokensService({ db, clock });
  const leaseMs = deps.leaseMs ?? BRIDGE_TIMINGS.leaseMs;
  let running: Promise<void> | null = null;
  let pending = false;
  let rotation = 0;

  /** Credentials for one assignment of `job`, or null when its type has no MCP access. */
  async function credentialsFor(tx: Transaction, job: JobRow): Promise<JobCredentials | null> {
    const definition = getJobDefinition(job.type);
    if (definition.mcpAccess === "none") {
      return null;
    }
    // A token of an earlier assignment never carries over to the next one.
    await tokens.revokeForJob(job.id, tx);
    const minted = await tokens.mintJobToken(
      {
        jobId: job.id,
        workspaceId: job.workspaceId,
        userId: job.createdBy,
        access: definition.mcpAccess,
        ttlMs: definition.timeoutMs + leaseMs,
      },
      tx,
    );
    return {
      mcp: { endpoint: MCP_PATH, token: minted.secret, expiresAt: minted.expiresAt.toISOString() },
    };
  }

  async function claim(target: DispatchTarget, options: ClaimOptions = {}): Promise<Assignment[]> {
    const byClass = typesByClass(target.jobTypes);
    const classes = options.classes ?? CONCURRENCY_CLASSES;
    const wanted = classes.filter(
      (cls) => target.credits[cls] > 0 && (byClass.get(cls)?.length ?? 0) > 0,
    );
    if (wanted.length === 0) {
      return [];
    }
    const now = clock.now();
    return transaction(db, async (tx) => {
      const claimed: JobRow[] = [];
      for (const cls of wanted) {
        const exclude = target.exclude ?? [];
        const candidates = await tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(
            and(
              eq(jobs.status, "queued"),
              // Compared as text: a type the agent knows but the job_type enum does not yet
              // (a newer agent before its migration) must match nothing rather than fail the claim.
              inArray(sql`${jobs.type}::text`, byClass.get(cls) ?? []),
              isNull(jobs.cancelRequestedAt),
              or(
                isNull(jobs.deviceAffinity),
                eq(jobs.deviceAffinity, target.deviceId),
                // Affinity to a revoked device can never be honoured; any agent may take the job.
                sql`exists (select 1 from ${devices} where ${devices.id} = ${jobs.deviceAffinity} and ${devices.revokedAt} is not null)`,
              ),
              exclude.length === 0 ? undefined : notInArray(jobs.id, [...exclude]),
              toolFilter(target.tools),
              // An automatic retry waits out its backoff.
              or(isNull(jobs.notBefore), lte(jobs.notBefore, now)),
              options.belowPriority === undefined
                ? undefined
                : lt(jobs.priority, options.belowPriority),
            ),
          )
          .orderBy(asc(jobs.priority), asc(jobs.createdAt), asc(jobs.id))
          .limit(Math.min(target.credits[cls], options.limit ?? target.credits[cls]))
          .for("update", { of: jobs, skipLocked: true });
        if (candidates.length === 0) {
          continue;
        }
        const rows = await tx
          .update(jobs)
          .set({
            status: "dispatched",
            claimedByDevice: target.deviceId,
            dispatchedAt: clock.now(),
            startedAt: null,
            leaseExpiresAt: null,
            attempt: sql`${jobs.attempt} + 1`,
          })
          .where(
            and(
              inArray(
                jobs.id,
                candidates.map((row) => row.id),
              ),
              inArray(jobs.status, statusesAllowing("dispatch")),
            ),
          )
          .returning();
        // Keep the claim order of the select: `created_at` has microseconds a `Date` drops.
        const order = new Map(candidates.map((row, index) => [row.id, index]));
        rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        claimed.push(...rows);
      }
      const assignments: Assignment[] = [];
      for (const row of claimed) {
        assignments.push({ job: row, credentials: await credentialsFor(tx, row) });
        const job = toJobSummary(row);
        afterCommit(tx, () => bus.publish({ type: "job.updated", payload: { job } }));
      }
      return assignments;
    });
  }

  /**
   * Claims at most one job of `cls` for `session` and sends it. Returns how many were sent: an
   * assignment that cannot be delivered goes back to the queue and counts as none.
   */
  async function dispatchOne(
    session: DispatchSession,
    cls: ConcurrencyClass,
    belowPriority: number | undefined,
  ): Promise<number> {
    const target = session.target();
    if (target === null || target.credits[cls] <= 0) {
      return 0;
    }
    const assignments = await claim(target, { classes: [cls], limit: 1, belowPriority });
    let sent = 0;
    for (const { job, credentials } of assignments) {
      if (session.assign(job, credentials)) {
        sent += 1;
        continue;
      }
      logger.info({ jobId: job.id, deviceId: job.claimedByDevice }, "assignment not delivered");
      // Re-queueing revokes the job token minted for this assignment.
      await lifecycle.requeueDispatched(target.deviceId, job.id);
    }
    return sent;
  }

  /** Passes over the agents that may take a job of `cls`, one job each, until a pass sends none. */
  async function dispatchClass(
    cls: ConcurrencyClass,
    sessions: readonly DispatchSession[],
  ): Promise<void> {
    const finished = new Set<DispatchSession>();
    const fleet = fleetOf(sessions, cls);
    for (;;) {
      const ranked: { session: DispatchSession; load: number; rank: number }[] = [];
      for (const [rank, session] of sessions.entries()) {
        if (finished.has(session)) {
          continue;
        }
        const target = session.target();
        if (target === null || !takesClass(target, cls)) {
          finished.add(session);
          continue;
        }
        ranked.push({ session, load: loadOf(target, cls), rank });
      }
      ranked.sort((a, b) => a.load - b.load || a.rank - b.rank);
      let sent = 0;
      for (const { session } of ranked) {
        try {
          // Taking the fleet's last free slot is for interactive work and follow-ups only.
          const reserve =
            cls === BATCH_RESERVE_CLASS &&
            fleet.slots >= BATCH_RESERVE_MIN_SLOTS &&
            fleet.free <= 1;
          const count = await dispatchOne(session, cls, reserve ? JOB_PRIORITIES.batch : undefined);
          if (count === 0) {
            finished.add(session);
          }
          fleet.free -= count;
          sent += count;
        } catch (error) {
          finished.add(session);
          logger.error({ err: error, deviceId: session.deviceId }, "dispatch failed");
        }
      }
      if (sent === 0) {
        return;
      }
    }
  }

  async function round(): Promise<void> {
    const sessions = [...deps.sessions()];
    if (sessions.length === 0) {
      return;
    }
    // Agents equally loaded are served in an order that starts somewhere else each round, so no
    // device always gets the oldest jobs first.
    rotation = (rotation + 1) % sessions.length;
    const ordered = [...sessions.slice(rotation), ...sessions.slice(0, rotation)];
    for (const cls of CONCURRENCY_CLASSES) {
      await dispatchClass(cls, ordered);
    }
  }

  function run(): Promise<void> {
    pending = true;
    running ??= (async () => {
      try {
        while (pending) {
          pending = false;
          await round();
        }
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    claim,
    trigger() {
      run().catch((error: unknown) => logger.error({ err: error }, "dispatch round failed"));
    },
    run,
    async idle() {
      while (running !== null) {
        await running;
      }
    },
  };
}
