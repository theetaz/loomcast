import type { Database } from "@loomcast/db";
import type { EventBus } from "../../lib/bus";
import type { Clock } from "../../lib/clock";
import type { Logger } from "../../lib/logger";
import type { AssetsService } from "../assets/service";
import type { StudioChanges } from "./changes";

/** What the parts of the studio service share. */
export interface StudioContext {
  db: Database;
  bus: EventBus;
  clock: Clock;
  logger: Logger;
  assets: AssetsService;
  changes: StudioChanges;
}
