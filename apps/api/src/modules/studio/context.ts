import type { Database } from "@loomcast/db";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { AssetsService } from "../assets/service";
import type { JobsService } from "../jobs/service";
import type { StudioChanges } from "./changes";
import type { RunLive } from "./live";

/** What the parts of the studio service share. */
export interface StudioContext {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  changes: StudioChanges;
  /** Device presence, capacity and the clock, for the live fields of runs. */
  live: RunLive;
  /** Queues the jobs of reviews and skill runs; without it they stay `queued` with no job. */
  jobs: Pick<JobsService, "enqueue" | "releaseNow"> | null;
}
