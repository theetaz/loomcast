import { z } from "zod";

/**
 * Why a studio job failed, as the `code` of its `JobError`. `cm … --json` prints one of these as
 * `error.kind` and the agent copies it; the message never decides the kind. Anything without a
 * kind is `cm_failed`.
 *
 * - `login_required`: the platform shows a login wall. Loomcast never uses the owner's accounts.
 * - `private_or_removed`: the post is private, deleted or age-gated.
 * - `geo_blocked`: not available from that Mac's country.
 * - `rate_limited`: a 429 or a challenge page; retried automatically.
 * - `network`: DNS, TLS, a reset or a timeout while fetching; retried once.
 * - `too_long`, `too_large`: over the tool's length or size limit.
 * - `unsupported_link`: not a post link `cm` knows.
 * - `engine_missing`: the breakdown engine or a model is not set up on that Mac.
 * - `item_busy`: another run holds the item's lock; retried once.
 * - `analysis_missing`: a review whose analysis that Mac no longer has.
 * - `timeout`: past the tool's time limit.
 * - `agent_lost`: the agent's lease expired; the job is queued again.
 * - `upload_failed`: the object store refused an output; retried by the agent.
 * - `output_missing`: a required output is missing; outputs already saved are kept.
 * - `cm_failed`: anything else (exit 1); the message is the last line of stderr.
 */
export const STUDIO_ERROR_KINDS = [
  "login_required",
  "private_or_removed",
  "geo_blocked",
  "rate_limited",
  "network",
  "too_long",
  "too_large",
  "unsupported_link",
  "engine_missing",
  "item_busy",
  "analysis_missing",
  "timeout",
  "agent_lost",
  "upload_failed",
  "output_missing",
  "cm_failed",
] as const;
export const StudioErrorKindSchema = z.enum(STUDIO_ERROR_KINDS);
export type StudioErrorKind = (typeof STUDIO_ERROR_KINDS)[number];

export function isStudioErrorKind(value: string): value is StudioErrorKind {
  return (STUDIO_ERROR_KINDS as readonly string[]).includes(value);
}

/**
 * How the server retries a failed run of each kind. An automatic retry is the same run: a new job
 * with `attempt + 1`, priority 5 and `not_before` set, while the run goes back to `queued` with
 * the wait reason `backoff`. `maxAttempts` counts the first try. `delaysMs[i]` is the wait before
 * attempt `i + 2`; a `retryAfterS` hint from `cm` wins over it. Kinds that are not listed never
 * retry on the server (`agent_lost` follows the job's lease policy and `upload_failed` is retried
 * by the agent).
 */
export const STUDIO_ERROR_RETRIES = {
  rate_limited: { maxAttempts: 3, delaysMs: [5 * 60_000, 20 * 60_000, 60 * 60_000] },
  network: { maxAttempts: 2, delaysMs: [30_000] },
  item_busy: { maxAttempts: 2, delaysMs: [2 * 60_000] },
} as const satisfies Partial<
  Record<StudioErrorKind, { maxAttempts: number; delaysMs: readonly number[] }>
>;
export type RetriedStudioErrorKind = keyof typeof STUDIO_ERROR_RETRIES;

export function isRetriedStudioErrorKind(kind: string): kind is RetriedStudioErrorKind {
  return Object.hasOwn(STUDIO_ERROR_RETRIES, kind);
}

/**
 * The wait before the next attempt of a run that failed with `kind` on attempt `attempt` (from
 * 1), or null when no attempt is left or the kind never retries. `retryAfterS` is `cm`'s hint.
 */
export function studioRetryDelayMs(
  kind: string,
  attempt: number,
  retryAfterS?: number,
): number | null {
  if (!isRetriedStudioErrorKind(kind)) return null;
  const policy = STUDIO_ERROR_RETRIES[kind];
  if (attempt >= policy.maxAttempts) return null;
  if (retryAfterS !== undefined && retryAfterS > 0) return Math.round(retryAfterS * 1000);
  const delays: readonly number[] = policy.delaysMs;
  return delays[Math.min(attempt - 1, delays.length - 1)] ?? null;
}

/**
 * Warning codes a tool reports when an optional step failed and the run still succeeded:
 * `cm analyze` lists the first five, and the agent adds `output_skipped` for an optional output
 * it did not upload. Other codes are allowed; these are the ones the web app words.
 */
export const STUDIO_WARNING_CODES = [
  "stems_failed",
  "ocr_failed",
  "sfx_failed",
  "no_speech",
  "frames_capped",
  "output_skipped",
] as const;
export type StudioWarningCode = (typeof STUDIO_WARNING_CODES)[number];

/**
 * What `cm … --json` prints on failure. The agent reads `error.kind` (unknown kinds become
 * `cm_failed`) and `retryAfterS`, and keeps the message only for the row's details.
 */
export const CmErrorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    kind: z.string().min(1).max(64),
    message: z.string().max(2_000),
    retryAfterS: z.number().min(0).max(86_400).optional(),
  }),
});
export type CmErrorEnvelope = z.infer<typeof CmErrorEnvelopeSchema>;
