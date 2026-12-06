import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { ConcurrencyClassSchema } from "../jobs/concurrency";
import { ChatRuntimeSchema } from "../studio/chat-models";
import { DeviceTokenSecretSchema } from "./tokens";

/** Pairing-code characters: digits and capitals without the look-alikes 0, 1, I and O. */
export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** `XXXX-XXXX` over `PAIRING_CODE_ALPHABET`. */
export const PAIRING_CODE_RE = /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;

export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;

/** Accepts surrounding spaces and lowercase input, as typed on the command line. */
export const PairingCodeValueSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PAIRING_CODE_RE, { message: "Expected a code like ABCD-EFGH" });

export const DEVICE_NAME_MAX_LENGTH = 100;

export const DeviceSchema = z.object({
  id: IdSchema,
  name: z.string(),
  platform: z.string(),
  agentVersion: z.string().nullable(),
  /** True while the device has a live bridge connection. */
  online: z.boolean(),
  lastSeenAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
});
export type Device = z.infer<typeof DeviceSchema>;

/** Response of `POST /api/devices/pairing-codes`. The code is single use. */
export const PairingCodeSchema = z.object({
  code: PairingCodeValueSchema,
  expiresAt: TimestampSchema,
});
export type PairingCode = z.infer<typeof PairingCodeSchema>;

/** Sent by `studio-agent pair` to `POST /api/bridge/pair`. */
export const PairRequestSchema = z.object({
  code: PairingCodeValueSchema,
  name: z.string().trim().min(1).max(DEVICE_NAME_MAX_LENGTH),
  platform: z.string().min(1).max(64),
  agentVersion: z.string().min(1).max(64),
});
export type PairRequest = z.infer<typeof PairRequestSchema>;

/** The device token is returned once; the agent stores it and the server keeps only its hash. */
export const PairResponseSchema = z.object({
  deviceId: IdSchema,
  token: DeviceTokenSecretSchema,
});
export type PairResponse = z.infer<typeof PairResponseSchema>;

const count = z.number().int().min(0);

/** Slots of one concurrency class on a device, and how many of them run a job now. */
export const DeviceClassLoadSchema = z.object({ slots: count, busy: count });
export type DeviceClassLoad = z.infer<typeof DeviceClassLoadSchema>;

/** A job running on a device, for the "Studio Macs" strip. */
export const DeviceRunningJobSchema = z.object({
  jobId: IdSchema,
  /** The studio run the job runs, when it runs one. */
  runId: IdSchema.nullable(),
  /** Such as "cm analyze" or "Eye review". */
  label: z.string().max(200),
  startedAt: TimestampSchema,
});
export type DeviceRunningJob = z.infer<typeof DeviceRunningJobSchema>;

/**
 * One paired device's load. `slots` come from the agent's hello (`capabilities.slots`) and fall
 * back to its first credits for an agent that sends none; an offline device has no slots and no
 * running jobs. `cm` is null when the agent did not report a working `cm`.
 */
export const DeviceCapacitySchema = z.object({
  id: IdSchema,
  name: z.string(),
  online: z.boolean(),
  agentVersion: z.string().nullable(),
  cm: z.object({ version: z.string().max(64) }).nullable(),
  classes: z.record(ConcurrencyClassSchema, DeviceClassLoadSchema),
  running: z.array(DeviceRunningJobSchema),
  /**
   * The chat runtimes the Mac reported (`hello.capabilities.runtimes`); null while it is offline
   * or for an agent that reports none. Optional until every server sends it.
   */
  runtimes: z.array(ChatRuntimeSchema).nullable().optional(),
});
export type DeviceCapacity = z.infer<typeof DeviceCapacitySchema>;

/**
 * `GET /api/devices/capacity` and the `devices.capacity.changed` event: the signed-in user's
 * paired devices (revoked ones left out) and the queued jobs per class.
 */
export const DevicesCapacitySchema = z.object({
  devices: z.array(DeviceCapacitySchema),
  queued: z.record(ConcurrencyClassSchema, count),
});
export type DevicesCapacity = z.infer<typeof DevicesCapacitySchema>;
