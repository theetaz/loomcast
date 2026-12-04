import { spawn } from "node:child_process";
import {
  CmErrorEnvelopeSchema,
  isStudioErrorKind,
  type StudioErrorKind,
} from "@loomcast/contracts";
import { JobFailure } from "../handlers";

// Runs the Content Machine CLI (`cm`) for a studio tool: a fixed binary and argument vector, no
// shell, a minimal environment, its own process group so a cancel stops everything it started.

/** Environment variables `cm` gets from the agent's environment; nothing else is passed. */
export const CM_ENV_KEYS = [
  "PATH",
  "HOME",
  "LANG",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
] as const;

/** The largest stdout read: `cm --json` prints one document. */
export const CM_STDOUT_MAX_BYTES = 64 * 1024 * 1024;
/** stderr lines kept for the failure message and the run's "Details". */
export const CM_LOG_LINES = 200;
/** The longest stderr line kept; longer lines are cut. */
export const CM_LINE_MAX_LENGTH = 2_000;
/** The shortest gap between two progress reports of the same phase. */
export const CM_PROGRESS_INTERVAL_MS = 1_000;
/** How long `cm` gets to stop after SIGTERM before it is killed. */
export const CM_KILL_GRACE_MS = 5_000;

/** One `--progress ndjson` line of `cm`. */
export interface CmProgress {
  readonly phase: string;
  readonly done: number;
  readonly total: number;
  readonly message: string;
}

export interface RunCmOptions {
  /** The `cm` binary: an absolute path or a name on `PATH`. */
  readonly cmPath: string;
  /** The arguments, without the binary (`cmArgv`). */
  readonly argv: readonly string[];
  /** The Content Machine workspace, set as `CM_ROOT` and used as the working directory. */
  readonly cmRoot?: string;
  /** Where the allowed variables are read from; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  /** Stops `cm` after this long. */
  readonly timeoutMs?: number;
  /** Progress, at most one per second per phase, and on every phase change or completion. */
  readonly onProgress?: (progress: CmProgress) => void;
  /** stderr lines that are not progress. */
  readonly onLog?: (line: string) => void;
  readonly progressIntervalMs?: number;
  readonly killGraceMs?: number;
  readonly now?: () => number;
}

export interface CmRunResult {
  /** The parsed stdout document. */
  readonly output: unknown;
  /** The last stderr lines that were not progress. */
  readonly log: readonly string[];
}

export type CmErrorKind =
  /** The binary could not be started. */
  | "missing"
  /** Exit code 1, or killed by a signal. */
  | "failed"
  /** Exit code 2 (usage) or 3 (not built yet). */
  | "unsupported"
  | "timeout"
  /** stdout was not one JSON document, or too large. */
  | "output";

/** A failed `cm` run. `message` is safe to show: `cm`'s own error line or its stderr tail. */
export class CmError extends Error {
  override readonly name = "CmError";
  readonly kind: CmErrorKind;
  readonly exitCode: number | null;
  /** stdout, parsed, when `cm` printed a JSON document before failing. */
  readonly output: unknown;

  constructor(
    kind: CmErrorKind,
    message: string,
    exitCode: number | null = null,
    output?: unknown,
  ) {
    super(message);
    this.kind = kind;
    this.exitCode = exitCode;
    this.output = output;
  }
}

/** The allowed variables of `source`, with `CM_ROOT` set to `cmRoot` when given. */
export function cmEnvironment(source: NodeJS.ProcessEnv, cmRoot?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of CM_ENV_KEYS) {
    const value = source[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  const root = cmRoot ?? source.CM_ROOT;
  if (root !== undefined) {
    env.CM_ROOT = root;
  }
  return env;
}

/** A progress line, or null when the line is not one. */
export function parseProgressLine(line: string): CmProgress | null {
  if (!line.startsWith("{")) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.phase !== "string" || record.phase.length === 0) {
    return null;
  }
  const count = (field: unknown): number =>
    typeof field === "number" && Number.isFinite(field) && field >= 0 ? Math.floor(field) : 0;
  return {
    phase: record.phase.slice(0, 64),
    done: count(record.done),
    total: count(record.total),
    message: typeof record.message === "string" ? record.message.slice(0, 1_000) : "",
  };
}

/** Passes progress on when the phase changes or completes, else at most once per interval. */
class ProgressThrottle {
  readonly #emit: (progress: CmProgress) => void;
  readonly #intervalMs: number;
  readonly #now: () => number;
  #phase: string | null = null;
  #at = 0;

  constructor(emit: (progress: CmProgress) => void, intervalMs: number, now: () => number) {
    this.#emit = emit;
    this.#intervalMs = intervalMs;
    this.#now = now;
  }

  push(progress: CmProgress): void {
    const now = this.#now();
    const complete = progress.total > 0 && progress.done >= progress.total;
    if (progress.phase === this.#phase && !complete && now - this.#at < this.#intervalMs) {
      return;
    }
    this.#phase = progress.phase;
    this.#at = now;
    this.#emit(progress);
  }
}

/** The failure text of a run: `cm`'s final `cm: <error>` line, else the last stderr lines. */
export function failureMessage(log: readonly string[]): string {
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const line = log[index] ?? "";
    if (line.startsWith("cm: ")) {
      return clip(line.slice(4).trim() || "cm failed");
    }
  }
  const tail = log.slice(-10).join("\n").trim();
  return clip(tail.length === 0 ? "cm failed without a message" : tail);
}

/**
 * Runs `cm` once and returns its JSON output. Rejects with a `CmError` for a missing binary, a
 * non-zero exit, a timeout or unreadable output, and with the signal's reason when aborted. On
 * abort or timeout the whole process group gets SIGTERM, then SIGKILL after a grace period.
 */
export function runCm(options: RunCmOptions): Promise<CmRunResult> {
  const { signal } = options;
  const now = options.now ?? Date.now;
  const log: string[] = [];
  const throttle = new ProgressThrottle(
    (progress) => options.onProgress?.(progress),
    options.progressIntervalMs ?? CM_PROGRESS_INTERVAL_MS,
    now,
  );

  return new Promise<CmRunResult>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const child = spawn(options.cmPath, [...options.argv], {
      ...(options.cmRoot === undefined ? {} : { cwd: options.cmRoot }),
      env: cmEnvironment(options.env ?? process.env, options.cmRoot),
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      detached: true,
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrRest = "";
    let stop: { kind: "aborted" | "timeout" | "output" } | null = null;
    let killTimer: NodeJS.Timeout | null = null;
    let settled = false;

    const kill = (reason: "aborted" | "timeout" | "output"): void => {
      if (stop !== null) {
        return;
      }
      stop = { kind: reason };
      signalGroup("SIGTERM");
      killTimer = setTimeout(() => signalGroup("SIGKILL"), options.killGraceMs ?? CM_KILL_GRACE_MS);
      killTimer.unref();
    };
    const signalGroup = (name: NodeJS.Signals): void => {
      if (child.pid === undefined) {
        return;
      }
      try {
        process.kill(-child.pid, name);
      } catch {
        try {
          child.kill(name);
        } catch {
          // Already gone.
        }
      }
    };

    const onAbort = (): void => kill("aborted");
    signal.addEventListener("abort", onAbort, { once: true });
    const timeout =
      options.timeoutMs === undefined ? null : setTimeout(() => kill("timeout"), options.timeoutMs);

    const line = (text: string): void => {
      const trimmed = text.replace(/\r$/, "");
      if (trimmed.trim().length === 0) {
        return;
      }
      const progress = parseProgressLine(trimmed);
      if (progress !== null) {
        throttle.push(progress);
        return;
      }
      const kept =
        trimmed.length <= CM_LINE_MAX_LENGTH ? trimmed : trimmed.slice(0, CM_LINE_MAX_LENGTH);
      log.push(kept);
      if (log.length > CM_LOG_LINES) {
        log.shift();
      }
      options.onLog?.(kept);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > CM_STDOUT_MAX_BYTES) {
        kill("output");
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      const parts = `${stderrRest}${chunk}`.split("\n");
      stderrRest = parts.pop() ?? "";
      if (stderrRest.length > CM_LINE_MAX_LENGTH * 4) {
        parts.push(stderrRest);
        stderrRest = "";
      }
      for (const part of parts) {
        line(part);
      }
    });

    const finish = (error: unknown, result?: CmRunResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (timeout !== null) clearTimeout(timeout);
      if (killTimer !== null) clearTimeout(killTimer);
      if (error === undefined && result !== undefined) {
        resolve(result);
      } else {
        reject(error);
      }
    };

    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(
        new CmError(
          "missing",
          error.code === "ENOENT"
            ? "cm is not installed on this Mac; install Content Machine or set cmPath in the agent config"
            : clip(`cm could not be started: ${error.message}`),
        ),
      );
    });

    child.on("close", (code, killedBy) => {
      if (stderrRest.length > 0) {
        line(stderrRest);
        stderrRest = "";
      }
      const kind = (stop as { kind: string } | null)?.kind;
      if (kind === "aborted") {
        finish(signal.reason);
        return;
      }
      if (kind === "timeout") {
        const minutes = Math.round((options.timeoutMs ?? 0) / 60_000);
        finish(new CmError("timeout", `cm ran longer than ${minutes} minutes and was stopped`));
        return;
      }
      if (kind === "output") {
        finish(new CmError("output", "cm printed more output than the agent reads"));
        return;
      }
      const output = parseOutput(Buffer.concat(stdout).toString("utf8"));
      if (code === 0) {
        if (output === undefined) {
          finish(new CmError("output", "cm did not print a JSON result", 0));
          return;
        }
        finish(undefined, { output, log: [...log] });
        return;
      }
      if (code === 2 || code === 3) {
        finish(
          new CmError(
            "unsupported",
            `cm does not support this: ${failureMessage(log)}`,
            code,
            output,
          ),
        );
        return;
      }
      const message =
        code === null ? `cm was stopped by ${killedBy ?? "a signal"}` : failureMessage(log);
      finish(new CmError("failed", message, code, output));
    });
  });
}

function parseOutput(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

/** `cm`'s error envelope (`{"ok": false, "error": {kind, message, retryAfterS?}}`), if it printed one. */
export function cmErrorEnvelope(
  output: unknown,
): { kind: string; message: string; retryAfterS?: number } | null {
  const parsed = CmErrorEnvelopeSchema.safeParse(output);
  return parsed.success ? parsed.data.error : null;
}

/** Whether an older `cm` (without the envelope) named a login wall as a pick's `error_kind`. */
function pickNeedsLogin(output: unknown): boolean {
  const results = Array.isArray(output) ? output : [output];
  return results.some(
    (result) =>
      typeof result === "object" &&
      result !== null &&
      (result as { error_kind?: unknown }).error_kind === "login_required",
  );
}

/**
 * A `cm` failure as the job's error. The code is the envelope's `kind` when it is a studio error
 * kind (`STUDIO_ERROR_KINDS`), else `cm_failed`; the message never decides it. A timeout is
 * `timeout`. `retryAfterS` is passed on with the error.
 *
 * None of these errors is retryable at the job level: the server retries a run by its error kind
 * (`STUDIO_ERROR_RETRIES`: `rate_limited`, `network`, `item_busy`) as a new attempt with
 * `not_before`, and a retryable job error would requeue it at once instead.
 */
export function cmJobFailure(error: CmError): JobFailure {
  const envelope = cmErrorEnvelope(error.output);
  if (envelope !== null) {
    const kind: StudioErrorKind = isStudioErrorKind(envelope.kind) ? envelope.kind : "cm_failed";
    const message = envelope.message.trim().length > 0 ? envelope.message : error.message;
    return new JobFailure(kind, clip(message), false, {
      ...(envelope.retryAfterS === undefined ? {} : { retryAfterS: envelope.retryAfterS }),
    });
  }
  if (pickNeedsLogin(error.output)) {
    return new JobFailure("login_required", error.message, false);
  }
  return new JobFailure(error.kind === "timeout" ? "timeout" : "cm_failed", error.message, false);
}

function clip(text: string): string {
  return text.length <= 2_000 ? text : `${text.slice(0, 1_999)}…`;
}
