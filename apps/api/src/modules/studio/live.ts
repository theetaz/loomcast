import type { CapacityReader, Presence } from "../../deps";
import { type Clock, systemClock } from "../../lib/clock";

/**
 * What a run's live fields come from: which devices are connected (`device.online`), why a queued
 * job waits (`wait`, from the devices module's capacity reader) and the time (a `backoff` wait).
 */
export interface RunLive {
  presence: Presence;
  capacity: CapacityReader;
  clock: Clock;
}

const NO_DEVICES: ReadonlySet<string> = new Set();

export const OFFLINE_PRESENCE: Presence = { connectedDevices: () => NO_DEVICES };

/** No device has slots; every queued job waits for an agent. */
export const NO_CAPACITY: CapacityReader = {
  snapshot: () => ({ devices: [], queued: { producer: 0, render: 0, tool: 0 } }),
  waitFor: () => ({ reason: "no_agent" }),
};

/** For reads that have no live state at hand: every device offline, every job waiting. */
export const OFFLINE_LIVE: RunLive = {
  presence: OFFLINE_PRESENCE,
  capacity: NO_CAPACITY,
  clock: systemClock,
};
