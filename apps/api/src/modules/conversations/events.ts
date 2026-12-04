import {
  type MessageContent,
  type SkillDraftSummary,
  type StudioRun,
  TERMINAL_STUDIO_RUN_STATUSES,
} from "@loomcast/contracts";
import { conversations, type Database, messages, studioRuns } from "@loomcast/db";
import { and, eq, sql } from "drizzle-orm";
import type { EventBus, Unsubscribe } from "../../lib/bus";
import { afterCommit, transaction } from "../../lib/db";
import { toMessage } from "./service";

/** Block on the event message that says a review or skill run ended. */
export const RUN_END_BLOCK = "studio_run_end";
/** Block on the event message that says a skill draft's author run ended. */
export const DRAFT_END_BLOCK = "skill_draft_end";

/** Most characters of a run's summary or error quoted in an event message. */
const QUOTE_MAX = 300;

export interface ConversationEventsDeps {
  db: Database;
  bus: EventBus;
}

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= QUOTE_MAX ? flat : `${flat.slice(0, QUOTE_MAX - 1)}…`;
}

function runName(run: StudioRun): string {
  if (run.kind === "review") return "The eye review";
  if (run.skill === null) return run.toolLabel;
  return run.skill.version === null ? run.skill.name : `${run.skill.name} v${run.skill.version}`;
}

/**
 * What a conversation is told when a review or skill run it asked for ends. The summary is the
 * run's own line, which the studio agent writes; it is quoted, cut and kept on one line.
 */
export function runEndMessage(run: StudioRun): MessageContent | null {
  const ended = (TERMINAL_STUDIO_RUN_STATUSES as readonly string[]).includes(run.status);
  if (run.kind === "tool" || !ended) return null;
  const name = runName(run);
  const where = run.device === null ? "" : ` on ${run.device.name}`;
  let text: string;
  if (run.status === "succeeded") {
    const summary = run.summary === null ? "" : `: ${quote(run.summary)}`;
    const warnings =
      run.warnings.length === 0
        ? ""
        : ` ${run.warnings.length} warning${run.warnings.length === 1 ? "" : "s"}.`;
    text = `${name} finished${where}${summary}${/[.!?…]$/.test(summary) ? "" : "."}${warnings}`;
  } else if (run.status === "failed") {
    const reason = run.error === null ? "" : `: ${quote(run.error.message)}`;
    text = `${name} failed${where}${reason}${/[.!?…]$/.test(reason) ? "" : "."}`;
  } else {
    text = `${name} was cancelled.`;
  }
  return {
    text: `${text} Open the project.`,
    blocks: [
      {
        type: RUN_END_BLOCK,
        runId: run.id,
        studioProjectId: run.studioProjectId,
        kind: run.kind,
        status: run.status,
      },
    ],
  };
}

/** What a conversation is told when a skill draft it asked for is written, or its author failed. */
export function draftEndMessage(
  draft: SkillDraftSummary,
  error: string | null,
): MessageContent | null {
  if (draft.runId === null || (draft.status !== "ready" && draft.status !== "failed")) {
    return null;
  }
  const files = `${draft.fileCount} file${draft.fileCount === 1 ? "" : "s"}`;
  const text =
    draft.status === "ready"
      ? `The skill draft ${draft.name} is ready to review (${files}). A person publishes it from the draft page.`
      : `The skill draft ${draft.name} could not be written${error === null ? "." : `: ${quote(error)}`}`;
  return {
    text: `${text} Open the draft.`,
    blocks: [
      {
        type: DRAFT_END_BLOCK,
        draftId: draft.id,
        runId: draft.runId,
        studioProjectId: draft.studioProjectId,
        status: draft.status,
      },
    ],
  };
}

export interface ConversationEvents {
  /** A `studio.run.updated` payload: announces an ended review or skill run asked for in Chat. */
  runUpdated(run: StudioRun): Promise<void>;
  /** A `skill_draft.updated` payload: announces a draft whose author run, asked for in Chat, ended. */
  draftUpdated(draft: SkillDraftSummary): Promise<void>;
}

/**
 * Tells a Chat conversation when a run it asked for that started a session ends: an eye review or
 * a skill run, or a skill draft's author run (announced as the draft). Tool runs are announced by
 * their own job hook. Each run is announced once per conversation, however often its events
 * repeat.
 */
export function createConversationEvents(deps: ConversationEventsDeps): ConversationEvents {
  const { db, bus } = deps;

  /** Appends `content` as an `event` message unless the same block is already there. */
  async function announce(
    conversationId: string,
    jobId: string | null,
    content: MessageContent,
  ): Promise<void> {
    const block = content.blocks?.[0];
    if (block === undefined) return;
    const key = { type: block.type, runId: block.runId };
    await transaction(db, async (tx) => {
      // Locked, so two events of one run cannot both find no message and both add one.
      const [conversation] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .for("update");
      if (conversation === undefined) return;
      const [already] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.role, "event"),
            sql`${messages.content} -> 'blocks' @> ${JSON.stringify([key])}::jsonb`,
          ),
        )
        .limit(1);
      if (already !== undefined) return;
      const [message] = await tx
        .insert(messages)
        .values({ conversationId, role: "event", jobId, content })
        .returning();
      if (message === undefined) return;
      await tx
        .update(conversations)
        .set({ lastMessageAt: message.createdAt })
        .where(eq(conversations.id, conversationId));
      const created = toMessage(message);
      afterCommit(tx, () =>
        bus.publish({ type: "conversation.message.created", payload: { message: created } }),
      );
    });
  }

  /** The run row's draft and conversation, which `StudioRun` does not carry. */
  async function runRow(runId: string) {
    const [row] = await db
      .select({
        conversationId: studioRuns.conversationId,
        skillDraftId: studioRuns.skillDraftId,
        jobId: studioRuns.jobId,
        error: studioRuns.error,
      })
      .from(studioRuns)
      .where(eq(studioRuns.id, runId));
    return row ?? null;
  }

  return {
    async runUpdated(run) {
      if (run.conversationId === null) return;
      const content = runEndMessage(run);
      if (content === null) return;
      // A draft's author run is announced as the draft.
      const row = await runRow(run.id);
      if (row === null || row.skillDraftId !== null) return;
      await announce(run.conversationId, run.jobId, content);
    },

    async draftUpdated(draft) {
      if (draft.runId === null || (draft.status !== "ready" && draft.status !== "failed")) return;
      const row = await runRow(draft.runId);
      if (row === null || row.conversationId === null) return;
      const content = draftEndMessage(draft, row.error?.message ?? null);
      if (content === null) return;
      await announce(row.conversationId, row.jobId, content);
    },
  };
}

/** Subscribes `createConversationEvents` to the bus; call the result to stop. */
export function subscribeConversationEvents(deps: ConversationEventsDeps): Unsubscribe {
  const events = createConversationEvents(deps);
  const offRuns = deps.bus.subscribe("studio.run.updated", (event) =>
    events.runUpdated(event.payload.run),
  );
  const offDrafts = deps.bus.subscribe("skill_draft.updated", (event) =>
    events.draftUpdated(event.payload.draft),
  );
  return () => {
    offRuns();
    offDrafts();
  };
}
