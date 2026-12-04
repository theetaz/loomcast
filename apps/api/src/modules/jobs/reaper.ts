import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { JobLifecycle, SweptJob } from "./lifecycle";

/** How often the reaper looks for expired leases. */
export const REAPER_INTERVAL_MS = 15_000;

/**
 * Longest single wait of the due timer. A `not_before` further ahead is reached in steps, which
 * keeps the delay inside what `setTimeout` accepts.
 */
export const MAX_DUE_WAIT_MS = 60 * 60_000;

/** Timer functions, injected so tests can fire the due timer themselves. */
export interface ReaperTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: ReaperTimers = {
  set(callback, ms) {
    const handle = setTimeout(callback, ms);
    handle.unref();
    return handle;
  },
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout);
  },
};

export interface Reaper {
  /**
   * Applies the registry's lease-expiry policy to every running job whose lease has passed:
   * `producer.chat` fails as `interrupted` (retryable), idempotent types go back to the queue
   * while `attempt < max_attempts`, and a job with a pending cancel request ends as cancelled.
   */
  sweep(): Promise<SweptJob[]>;
  /**
   * Looks up the earliest `not_before` still ahead among queued jobs and, while the reaper is
   * started, sets one timer for it that calls `onDue` (a dispatch round) and looks again. Call it
   * when a job is queued with a `not_before`. Resolves with that time, or null (always null while
   * the reaper is not started).
   */
  wake(): Promise<Date | null>;
  /** Sweeps every `intervalMs` until `stop`. An interval of 0 never starts the timers. */
  start(): void;
  stop(): void;
}

export interface ReaperDeps {
  lifecycle: JobLifecycle;
  logger: Logger;
  clock: Clock;
  intervalMs?: number;
  /** Called with the jobs each sweep changed, for example to stop them on their agent. */
  onSwept?: (swept: SweptJob[]) => void;
  /** A held job came due: run a dispatch round. */
  onDue?: () => void;
  timers?: ReaperTimers;
}

export function createReaper(deps: ReaperDeps): Reaper {
  const { lifecycle, logger, clock } = deps;
  const intervalMs = deps.intervalMs ?? REAPER_INTERVAL_MS;
  const timers = deps.timers ?? realTimers;
  let timer: NodeJS.Timeout | null = null;
  let sweeping: Promise<SweptJob[]> | null = null;
  let due: { handle: unknown; at: number } | null = null;

  async function sweep(): Promise<SweptJob[]> {
    const swept = await lifecycle.expireLeases();
    for (const { job, previousDevice } of swept) {
      logger.info(
        { jobId: job.id, jobType: job.type, status: job.status, deviceId: previousDevice },
        "job lease expired",
      );
    }
    if (swept.length > 0) {
      deps.onSwept?.(swept);
    }
    return swept;
  }

  function clearDue(): void {
    if (due !== null) {
      timers.clear(due.handle);
      due = null;
    }
  }

  function wakeLater(): void {
    wake().catch((error: unknown) => logger.error({ err: error }, "due timer failed"));
  }

  async function wake(): Promise<Date | null> {
    if (timer === null) {
      // Stopped, or never started: nothing to arm.
      return null;
    }
    const next = await lifecycle.nextNotBefore();
    if (timer === null) {
      return null;
    }
    if (next === null) {
      clearDue();
      return null;
    }
    const at = next.getTime();
    if (due?.at === at) {
      return next;
    }
    clearDue();
    const wait = Math.min(Math.max(0, at - clock.now().getTime()), MAX_DUE_WAIT_MS);
    const handle = timers.set(() => {
      if (due?.handle !== handle) {
        return;
      }
      due = null;
      if (clock.now().getTime() >= at) {
        deps.onDue?.();
      }
      wakeLater();
    }, wait);
    due = { handle, at };
    return next;
  }

  return {
    sweep,
    wake,
    start() {
      if (timer !== null || intervalMs <= 0) {
        return;
      }
      timer = setInterval(() => {
        if (sweeping !== null) {
          return;
        }
        sweeping = sweep()
          .catch((error: unknown) => {
            logger.error({ err: error }, "lease sweep failed");
            return [];
          })
          .finally(() => {
            sweeping = null;
          });
      }, intervalMs);
      timer.unref();
      wakeLater();
    },
    stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      clearDue();
    },
  };
}
