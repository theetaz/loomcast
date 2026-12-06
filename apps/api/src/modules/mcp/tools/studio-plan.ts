import { chatModelLabel, type StudioPlan, studioTools } from "@loomcast/contracts";
import { type Database, jobs, messages, studioProjects } from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { HttpError } from "../../../lib/errors";
import type { PlansService } from "../../studio/plans";
import type { ReviewsService } from "../../studio/reviews";
import type { McpCaller } from "../caller";
import { defineTool, McpToolError, type ToolDefinition } from "./registry";
import { projectChatPower } from "./studio";

export interface StudioPlanToolsDeps {
  db: Database;
  plans: PlansService;
  reviews: Pick<ReviewsService, "approveFromChat">;
}

/** The plan in a few lines, for clients that only show text. */
export function describePlan(plan: StudioPlan | null): string {
  if (plan === null) return "This project has no plan.";
  const lines = [`Plan (${plan.status}): ${plan.goal}`];
  for (const step of plan.steps) {
    const model = step.model === null ? "" : ` [${chatModelLabel(step.model)}]`;
    const stage = step.stage === null ? "" : ` (${step.stage})`;
    const deps = step.dependsOn.length === 0 ? "" : ` after ${step.dependsOn.join(", ")}`;
    const stop = step.cancelRequested && step.status === "running" ? ", stop requested" : "";
    lines.push(`- ${step.id}${stage}${model}: ${step.title}: ${step.status}${stop}${deps}`);
  }
  return lines.join("\n");
}

/** Lowercase, straight quotes, single spaces: how a quote is matched against its message. */
export function normalizeQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** The facts `studio.approve_from_chat` checks about the message it is given. */
export interface ChatApprovalFacts {
  /** The project's own conversation, or null when its Chat was never opened. */
  projectConversationId: string | null;
  message: {
    conversationId: string;
    role: string;
    authorUserId: string | null;
    text: string;
  } | null;
  /** The token's user, who must have written the message. */
  callerUserId: string;
  /** For a job token: the message that started its turn; null for a person's token. */
  turnMessageId: string | null;
  messageId: string;
  quote: string;
}

/**
 * Why the owner's message cannot approve a gate, or null when it can: it must be a person's
 * message in this project's own chat, written by the token's user, for a Chat session the message
 * that started its turn, and it must contain the quote.
 */
export function chatApprovalProblem(facts: ChatApprovalFacts): McpToolError | null {
  const { message } = facts;
  if (
    message === null ||
    facts.projectConversationId === null ||
    message.conversationId !== facts.projectConversationId
  ) {
    return new McpToolError("not_found", "That message is not in this project's chat.");
  }
  if (message.role !== "user" || message.authorUserId === null) {
    return new McpToolError("forbidden", "Only the owner's own message can approve a gate.");
  }
  if (message.authorUserId !== facts.callerUserId) {
    return new McpToolError("forbidden", "Only the owner's own message can approve a gate.");
  }
  if (facts.turnMessageId !== null && facts.turnMessageId !== facts.messageId) {
    return new McpToolError(
      "forbidden",
      "A Chat session may approve gates only on the message that started its turn.",
    );
  }
  if (!normalizeQuote(message.text).includes(normalizeQuote(facts.quote))) {
    return new McpToolError(
      "invalid_input",
      "The quote is not in that message; quote the owner's exact words that ask for the steps past the gate.",
    );
  }
  return null;
}

async function mapErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpError) {
      const reason = (error.details as { reason?: unknown } | undefined)?.reason;
      if (error.status === 409 && typeof reason === "string") {
        throw new McpToolError(reason, error.message);
      }
      if (error.status === 404) throw new McpToolError("not_found", error.message);
      if (error.status === 400 || error.status === 422) {
        throw new McpToolError("invalid_input", error.message);
      }
    }
    throw error;
  }
}

/**
 * `studio.set_plan`, `studio.update_plan_step`, `studio.get_plan` and `studio.approve_from_chat`:
 * the project chat's lead session plans, tracks and passes owner-approved gates. Among job tokens
 * only a Chat session in the project's own conversation may call them, for that project.
 */
export function createStudioPlanTools(deps: StudioPlanToolsDeps): ToolDefinition[] {
  const { db, plans, reviews } = deps;

  async function projectWorkspace(id: string): Promise<string | null> {
    const [row] = await db
      .select({ workspaceId: studioProjects.workspaceId })
      .from(studioProjects)
      .where(eq(studioProjects.id, id));
    return row?.workspaceId ?? null;
  }

  function bound(workspaceId: string | null): void {
    if (workspaceId === null) throw new McpToolError("not_found", "No studio project has that id.");
  }

  /** The turn a job token belongs to: its message, for a `producer.chat` job. */
  async function turnMessageOf(caller: McpCaller): Promise<string | null> {
    if (caller.jobId === null) return null;
    const [job] = await db
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(eq(jobs.id, caller.jobId));
    const messageId = (job?.payload as { messageId?: unknown } | undefined)?.messageId;
    // A job without a message can approve nothing: no message id matches "".
    return typeof messageId === "string" ? messageId : "";
  }

  const setPlan = defineTool(studioTools["studio.set_plan"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      bound(ctx.workspaceId);
      await projectChatPower(db, ctx.caller, input.studioProjectId);
      const plan = await mapErrors(() =>
        plans.set(input.studioProjectId, {
          goal: input.goal,
          messageId: input.messageId ?? null,
          jobId: ctx.caller.jobId,
          steps: input.steps,
        }),
      );
      return { plan };
    },
    summary: ({ plan }) => describePlan(plan),
    auditData: ({ plan }) => ({ steps: plan?.steps.length ?? 0 }),
  });

  const updatePlanStep = defineTool(studioTools["studio.update_plan_step"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      bound(ctx.workspaceId);
      await projectChatPower(db, ctx.caller, input.studioProjectId);
      const plan = await mapErrors(() =>
        plans.updateStep(input.studioProjectId, {
          stepId: input.stepId,
          status: input.status,
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.runId === undefined ? {} : { runId: input.runId }),
          ...(input.artifactIds === undefined ? {} : { artifactIds: input.artifactIds }),
        }),
      );
      return { plan };
    },
    summary: ({ plan }) => describePlan(plan),
    auditData: ({ plan }) => ({ status: plan?.status ?? null }),
  });

  const getPlan = defineTool(studioTools["studio.get_plan"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      bound(ctx.workspaceId);
      await projectChatPower(db, ctx.caller, input.studioProjectId);
      return { plan: await mapErrors(() => plans.get(input.studioProjectId)) };
    },
    summary: ({ plan }) => describePlan(plan),
  });

  const approveFromChat = defineTool(studioTools["studio.approve_from_chat"], {
    resolveWorkspace: (input) => projectWorkspace(input.studioProjectId),
    async handler(input, ctx) {
      bound(ctx.workspaceId);
      await projectChatPower(db, ctx.caller, input.studioProjectId);
      const [project] = await db
        .select({ conversationId: studioProjects.conversationId })
        .from(studioProjects)
        .where(eq(studioProjects.id, input.studioProjectId));
      const [message] = await db
        .select({
          conversationId: messages.conversationId,
          role: messages.role,
          authorUserId: messages.authorUserId,
          content: messages.content,
        })
        .from(messages)
        .where(and(eq(messages.id, input.messageId)));
      const problem = chatApprovalProblem({
        projectConversationId: project?.conversationId ?? null,
        message:
          message === undefined
            ? null
            : {
                conversationId: message.conversationId,
                role: message.role,
                authorUserId: message.authorUserId,
                text: message.content.text,
              },
        callerUserId: ctx.caller.token.user.id,
        turnMessageId: await turnMessageOf(ctx.caller),
        messageId: input.messageId,
        quote: input.quote,
      });
      if (problem !== null) throw problem;
      const decider = message?.authorUserId;
      if (decider == null) throw new McpToolError("forbidden", "The message has no author.");
      const review = await mapErrors(() =>
        reviews.approveFromChat(input.studioProjectId, input.stage, decider, input.quote),
      );
      return { review };
    },
    summary: ({ review }) =>
      `The ${review.stage} review (round ${review.round}) is approved in chat: "${review.decisionNote ?? ""}". Go on to the next step.`,
    auditData: ({ review }) => ({
      studioProjectId: review.studioProjectId,
      reviewId: review.id,
      stage: review.stage,
    }),
  });

  return [setPlan, updatePlanStep, getPlan, approveFromChat];
}
