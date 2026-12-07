import {
  parseJobPayload,
  type ResearchRefineIdeasPayload,
  type ResearchRefineIdeasResult,
  ResearchRefineIdeasResultSchema,
} from "@loomcast/contracts";
import { type Handler, JobFailure } from "../handlers";
import {
  REFINE_IDEAS_BRIEF,
  refineIdeasPrompt,
  refineIdeasRepairPrompt,
} from "../producer/prompts/refine-ideas";
import type { ProducerRunResult, ProducerRuntime } from "../producer/runtime";
import { SdkProducerRuntime } from "../producer/sdk-runtime";
import { ensureWorkspaceWorkspace } from "../producer/workspace";
import type { HandlerDeps } from "./index";
import { describeIssues, extractJsonBlock, SessionEvents, truncate } from "./kb-analyze-reference";

export interface RefineIdeasOptions {
  readonly runtime: ProducerRuntime;
  /** The session runs in `<workspaceRoot>/projects/<workspaceId>`. */
  readonly workspaceRoot: string;
}

/** The `research.refine_ideas` handler of a running agent. */
export function createResearchRefineIdeasHandler(
  deps: HandlerDeps,
): Handler<"research.refine_ideas"> {
  return refineIdeasHandler({
    runtime: new SdkProducerRuntime({ protectedDirs: [deps.paths.home], log: deps.log }),
    workspaceRoot: deps.config.workspaceRoot,
  });
}

/**
 * `research.refine_ideas`: a new, read-only producer session without MCP joins the day's candidate
 * topics, drops the ones outside the niche and words each idea. Captions and thread titles go in
 * an untrusted-data block. The reply's JSON block is validated, and every candidate id it names
 * must be one of the payload's; one repair turn gets the problems, a second failure fails the job
 * as `ideas_invalid`. The server scores the ideas from their evidence.
 */
export function refineIdeasHandler(options: RefineIdeasOptions): Handler<"research.refine_ideas"> {
  return async (ctx): Promise<ResearchRefineIdeasResult> => {
    const parsed = parseJobPayload("research.refine_ideas", ctx.job.payload);
    if (!parsed.success) {
      throw new JobFailure("invalid_payload", "The research.refine_ideas payload is invalid");
    }
    const payload = parsed.data;
    if (payload.workspaceId !== ctx.job.workspaceId) {
      throw new JobFailure("invalid_payload", "The payload's workspace does not match the job's");
    }

    ctx.emit("status", { state: "starting" });
    const workspace = await ensureWorkspaceWorkspace(options.workspaceRoot, payload.workspaceId);
    const events = new SessionEvents(ctx);
    const run = (prompt: string, resumeId?: string): Promise<ProducerRunResult> =>
      options.runtime.run({
        prompt,
        resumeId,
        cwd: workspace.dir,
        signal: ctx.signal,
        jobType: "research.refine_ideas",
        brief: REFINE_IDEAS_BRIEF,
        onEvent: (event) => events.emit(event),
        onDelta: () => {},
      });

    const first = await run(refineIdeasPrompt(payload));
    let reply = readIdeasReply(first.finalText, payload);
    if (!reply.ok) {
      ctx.log.warn("ideas reply did not validate; asking for a repair", {
        problems: reply.problems.length,
      });
      ctx.emit("status", {
        state: "repairing",
        message: truncate(`The ideas did not validate: ${reply.problems.join("; ")}`, 1_000),
      });
      const repaired = await run(refineIdeasRepairPrompt(reply.problems), first.sessionId);
      reply = readIdeasReply(repaired.finalText, payload);
      if (!reply.ok) {
        throw new JobFailure(
          "ideas_invalid",
          truncate(`The session did not return valid ideas: ${reply.problems.join("; ")}`, 2_000),
          false,
        );
      }
    }
    ctx.log.info("ideas refined", { ideas: reply.result.ideas.length });
    return reply.result;
  };
}

export type IdeasReply =
  | { readonly ok: true; readonly result: ResearchRefineIdeasResult }
  | { readonly ok: false; readonly problems: string[] };

/** Validates a reply's JSON block, and that it names only the payload's candidates. */
export function readIdeasReply(text: string, payload: ResearchRefineIdeasPayload): IdeasReply {
  const block = extractJsonBlock(text);
  if (block === null) {
    return { ok: false, problems: ["The reply has no fenced ```json code block."] };
  }
  let value: unknown;
  try {
    value = JSON.parse(block.json);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [`The JSON block is not valid JSON: ${truncate(reason, 300)}`] };
  }
  const result = ResearchRefineIdeasResultSchema.safeParse(value);
  if (!result.success) return { ok: false, problems: describeIssues(result.error.issues) };
  const known = new Set(payload.candidates.map((candidate) => candidate.id));
  const unknown = [...new Set(result.data.ideas.flatMap((idea) => idea.candidateIds))].filter(
    (id) => !known.has(id),
  );
  if (unknown.length > 0) {
    return { ok: false, problems: [`Unknown candidate ids: ${unknown.join(", ")}.`] };
  }
  return { ok: true, result: result.data };
}
