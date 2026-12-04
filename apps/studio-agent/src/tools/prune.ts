import { readFileSync } from "node:fs";
import type { Logger } from "../logger";
import { isNotFound, writePrivateFileAtomic } from "../private-fs";
import type { CmAvailability } from "./availability";
import { CmError, type CmRunResult, type RunCmOptions, runCm } from "./cm";

// With `cmPrune: true` in its config, the agent asks `cm` once a week, while it runs no job, to
// delete the media of library items older than 30 days, keeping `meta.json`, `intel/` and the
// reports (`cm library prune`). Research keeps no media, but analyses and downloads do, and a
// studio Mac's disk should not fill up with them. `cm` skips an item another run holds.

/** The catalogue command a `cm` must list for the agent to prune. */
export const PRUNE_COMMAND = "cm.library.prune";

/** The fixed argument vector: nothing in it comes from a job or a person. */
export const PRUNE_ARGV = [
  "library",
  "prune",
  "--older-than",
  "30d",
  "--keep",
  "intel,reports",
  "--yes",
  "--json",
] as const;

/** How often the library is pruned. */
export const PRUNE_INTERVAL_MS = 7 * 24 * 60 * 60_000;
/** How often the agent checks whether a prune is due and it is idle. */
export const PRUNE_CHECK_MS = 60 * 60_000;
/** How long one prune may take. */
export const PRUNE_TIMEOUT_MS = 30 * 60_000;

export type PruneCheck =
  /** `cmPrune` is not set. */
  | "disabled"
  /** No working `cm`, or one without `cm library prune`. */
  | "unsupported"
  /** A job is running, or a prune already is. */
  | "busy"
  /** The last prune was less than a week ago. */
  | "not_due"
  | "pruned"
  | "failed";

export interface LibraryPrunerOptions {
  /** `cmPrune` from the config. */
  readonly enabled: boolean;
  readonly cm: CmAvailability;
  /** True while the agent runs no job. */
  readonly idle: () => boolean;
  /** Where the time of the last prune is kept (`<agent home>/prune.json`). */
  readonly stateFile: string;
  readonly log: Logger;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
  readonly intervalMs?: number;
  readonly checkEveryMs?: number;
  /** Runs `cm`; tests pass a fake. */
  readonly run?: (options: RunCmOptions) => Promise<CmRunResult>;
}

/** Prunes the Content Machine library once a week while the agent is idle. */
export class LibraryPruner {
  readonly #options: LibraryPrunerOptions;
  readonly #now: () => number;
  #timer: NodeJS.Timeout | null = null;
  #running: AbortController | null = null;

  constructor(options: LibraryPrunerOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** Checks every hour from now on. Does nothing when pruning is not enabled. */
  start(): void {
    if (!this.#options.enabled || this.#timer !== null) return;
    this.#timer = setInterval(() => {
      void this.check();
    }, this.#options.checkEveryMs ?? PRUNE_CHECK_MS);
    this.#timer.unref();
  }

  /** Stops checking and stops a prune that is running. */
  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    this.#running?.abort(new Error("The studio agent is stopping"));
  }

  /** The time of the last prune, or null when there was none. */
  lastPrunedAt(): number | null {
    try {
      const value = JSON.parse(readFileSync(this.#options.stateFile, "utf8")) as {
        lastPrunedAt?: unknown;
      };
      const time = typeof value.lastPrunedAt === "string" ? Date.parse(value.lastPrunedAt) : NaN;
      return Number.isNaN(time) ? null : time;
    } catch (error) {
      if (!isNotFound(error)) {
        this.#options.log.warn("the prune state could not be read; pruning again");
      }
      return null;
    }
  }

  /** Prunes when it is enabled, supported, due and the agent is idle. */
  async check(): Promise<PruneCheck> {
    const { enabled, cm, idle, log } = this.#options;
    if (!enabled) return "disabled";
    const probe = cm.probe();
    if (probe === null || !cm.supports(PRUNE_COMMAND)) return "unsupported";
    if (this.#running !== null || !idle()) return "busy";
    const last = this.lastPrunedAt();
    const now = this.#now();
    if (last !== null && now - last < (this.#options.intervalMs ?? PRUNE_INTERVAL_MS)) {
      return "not_due";
    }

    const controller = new AbortController();
    this.#running = controller;
    try {
      const { output } = await (this.#options.run ?? runCm)({
        cmPath: probe.cmPath,
        argv: PRUNE_ARGV,
        ...(probe.setCmRoot ? { cmRoot: probe.cmRoot } : {}),
        ...(this.#options.env === undefined ? {} : { env: this.#options.env }),
        signal: controller.signal,
        timeoutMs: PRUNE_TIMEOUT_MS,
      });
      // Pruned or not, the next attempt is a week away: a failing prune is not retried hourly.
      this.#record(now);
      const totals = (output as { totals?: { items?: unknown; bytes?: unknown } } | null)?.totals;
      log.info("pruned the Content Machine library", {
        items: typeof totals?.items === "number" ? totals.items : null,
        bytes: typeof totals?.bytes === "number" ? totals.bytes : null,
      });
      return "pruned";
    } catch (error) {
      if (controller.signal.aborted) return "failed";
      this.#record(now);
      log.warn("cm library prune failed", {
        error: error instanceof CmError || error instanceof Error ? error.message : String(error),
      });
      return "failed";
    } finally {
      this.#running = null;
    }
  }

  #record(time: number): void {
    try {
      writePrivateFileAtomic(
        this.#options.stateFile,
        `${JSON.stringify({ lastPrunedAt: new Date(time).toISOString() })}\n`,
      );
    } catch (error) {
      this.#options.log.warn("the prune state could not be saved", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
