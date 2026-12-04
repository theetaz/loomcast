import type {
  AssignedJob,
  JobError,
  JobEventData,
  JobEventKind,
  JobPayload,
  JobResult,
  JobType,
} from "@loomcast/contracts";
import type { Logger } from "./logger";
import { CmAvailability } from "./tools/availability";

/** A job as a handler sees it: the payload is already validated against the registry. */
export type RunningJob<T extends JobType> = Omit<AssignedJob, "type" | "payload"> & {
  readonly type: T;
  readonly payload: JobPayload<T>;
};

/**
 * Job-scoped MCP access: the platform's MCP endpoint and a job token (`lc_job_…`) bound to the job's
 * workspace. The token lives in memory for the running job only. It is not enumerable, so it never
 * appears when the credentials are serialised or inspected, and `toJSON` redacts it.
 */
export interface McpCredentials {
  /** The MCP endpoint, resolved against the agent's own server URL. */
  readonly url: URL;
  readonly token: string;
  readonly expiresAt: string;
}

export interface HandlerCredentials {
  /** Present when the job type has MCP access and the server sent a job token. */
  readonly mcp?: McpCredentials;
}

export const REDACTED_JOB_TOKEN = "lc_job_[redacted]";

/** Builds MCP credentials whose token stays out of JSON, logs and `util.inspect` output. */
export function createMcpCredentials(url: URL, token: string, expiresAt: string): McpCredentials {
  const credentials = { url, expiresAt } as McpCredentials;
  Object.defineProperties(credentials, {
    token: { value: token, enumerable: false },
    toJSON: {
      value: () => ({ url: url.toString(), token: REDACTED_JOB_TOKEN, expiresAt }),
      enumerable: false,
    },
  });
  return Object.freeze(credentials);
}

export interface JobContext<T extends JobType> {
  readonly job: RunningJob<T>;
  /** Credentials sent with the assignment. Never persisted, never logged. */
  readonly credentials: HandlerCredentials;
  /**
   * Records a durable event. It is written to the outbox before it is sent and is replayed until
   * the server acks it. Only the event kinds the registry allows for the job type are accepted.
   */
  emit<K extends JobEventKind>(kind: K, data: JobEventData<K>): void;
  /** Streams assistant text. Deltas are batched, never stored and dropped under backpressure. */
  stream(text: string): void;
  /** Aborted when the job is cancelled, times out or the agent shuts down. */
  readonly signal: AbortSignal;
  readonly log: Logger;
}

/** Runs one job type. The result is validated against the registry before it is sent. */
export type Handler<T extends JobType> = (ctx: JobContext<T>) => Promise<JobResult<T>>;

/**
 * A job error with `cm`'s retry hint. The hint rides along with the error so the server's retry
 * policy (`studioRetryDelayMs`) can prefer it over its own delays.
 *
 * TODO(A): `JobErrorSchema` has no `retryAfterS` yet, so the bridge codec drops it on the way to
 * the server; add `retryAfterS: z.number().min(0).max(86_400).optional()` there (or to `job.fail`)
 * and read it in the run retry hook.
 */
export type JobErrorWithHint = JobError & { readonly retryAfterS?: number };

/** Thrown by a handler to fail its job with a specific error code. */
export class JobFailure extends Error {
  override readonly name = "JobFailure";
  readonly code: string;
  readonly retryable: boolean;
  /** `cm`'s hint of how long to wait before trying again, in seconds. */
  readonly retryAfterS: number | undefined;

  constructor(
    code: string,
    message: string,
    retryable = false,
    options: { readonly retryAfterS?: number } = {},
  ) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.retryAfterS = options.retryAfterS;
  }

  toJobError(): JobErrorWithHint {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.retryAfterS === undefined ? {} : { retryAfterS: this.retryAfterS }),
    };
  }
}

/**
 * The job types this agent runs. Anything not registered here is rejected, and no handler runs a
 * command taken from a job payload.
 */
export class HandlerRegistry {
  /** The working `cm` and the runnable tools taken, reported in `hello.capabilities`. */
  readonly cm = new CmAvailability();
  // Invariant: the handler stored under type `T` is a `Handler<T>`; `register` enforces it.
  readonly #handlers = new Map<JobType, unknown>();

  register<T extends JobType>(type: T, handler: Handler<T>): this {
    if (this.#handlers.has(type)) {
      throw new Error(`A handler for "${type}" is already registered`);
    }
    this.#handlers.set(type, handler);
    return this;
  }

  get<T extends JobType>(type: T): Handler<T> | undefined {
    return this.#handlers.get(type) as Handler<T> | undefined;
  }

  has(type: JobType): boolean {
    return this.#handlers.has(type);
  }

  /** The job types advertised in `hello`. */
  types(): JobType[] {
    return [...this.#handlers.keys()];
  }
}
