import {
  type ChatModelId,
  type ChatRoutingKind,
  chatModelById,
  mentionedChatModels,
  type ProducerChatResult,
  parseJobPayload,
  resolveChatRouting,
} from "@loomcast/contracts";
import { type Handler, type JobContext, JobFailure } from "../handlers";
import { type Logger, silentLogger } from "../logger";
import {
  type ChatPlatform,
  type ChatPlatformConnector,
  mcpChatPlatform,
} from "../producer/chat-platform";
import { type ChatShell, type ChatShellConfig, resolveChatShell } from "../producer/chat-shell";
import { createDelegateMcp } from "../producer/delegate";
import { chatBrief } from "../producer/prompts/chat";
import {
  PRODUCER_ERROR_CODES,
  ProducerError,
  type ProducerEvent,
  type ProducerRunResult,
  type ProducerRuntime,
} from "../producer/runtime";
import { type ChatRuntimes, detectChatRuntimes, loadChatRouting } from "../producer/runtimes";
import { SdkProducerRuntime } from "../producer/sdk-runtime";
import { ProducerSessions } from "../producer/sessions";
import { ensureWorkspaceWorkspace } from "../producer/workspace";
import type { HandlerDeps } from "./index";

/** The local session cache, as the handler uses it. */
export interface SessionCache {
  get(conversationId: string): string | undefined;
  set(conversationId: string, sessionId: string): void;
}

export interface ProducerChatOptions {
  readonly runtime: ProducerRuntime;
  readonly sessions: SessionCache;
  /** Producer sessions work in `<workspaceRoot>/projects/<workspaceId>`. */
  readonly workspaceRoot: string;
  /**
   * The owner's shell opt-in (`chatShell`) and the Content Machine workspace. Without it, or with
   * `chatShell` off, every turn runs as before: no shell, the workspace folder.
   */
  readonly shell?: ChatShellConfig;
  /** The agent's state directory, which a shell session's commands may not name. */
  readonly agentHome?: string;
  /** The runtimes this Mac has; read when each turn starts unless given. */
  readonly runtimes?: () => ChatRuntimes;
  /** The routing table the lead picks models from for steps the owner named none for. */
  readonly routing?: () => Record<ChatRoutingKind, ChatModelId>;
  /** Opens the platform for the `delegate` tool's records; replaced in tests. */
  readonly chatPlatform?: ChatPlatformConnector;
  readonly log?: Logger;
}

/** The `producer.chat` handler of a running agent: the producer runtime with the guarded tools. */
export function createProducerChatHandler(deps: HandlerDeps): Handler<"producer.chat"> {
  return producerChatHandler({
    runtime: new SdkProducerRuntime({ protectedDirs: [deps.paths.home], log: deps.log }),
    sessions: new ProducerSessions(deps.paths),
    workspaceRoot: deps.config.workspaceRoot,
    shell: {
      chatShell: deps.config.chatShell,
      cmRoot: deps.config.cmRoot,
      cmPath: deps.config.cmPath,
    },
    agentHome: deps.paths.home,
    runtimes: () => detectChatRuntimes(deps.config),
    routing: () => {
      const { routing, problem } = loadChatRouting(deps.paths.home, deps.config.routing);
      if (problem !== null) deps.log.warn(problem);
      return routing as Record<ChatRoutingKind, ChatModelId>;
    },
    log: deps.log,
  });
}

/**
 * `producer.chat`: runs one chat turn in the conversation's producer session.
 *
 * The session to resume is the payload's `producerSessionId`, or the locally cached one when the
 * server sends none. If that session is not on this Mac, the turn starts a new session and says so
 * in a `log` event. The result's `sdkSessionId` is what the server sends back on the next turn.
 */
export function producerChatHandler(options: ProducerChatOptions): Handler<"producer.chat"> {
  return async (ctx): Promise<ProducerChatResult> => {
    const parsed = parseJobPayload("producer.chat", ctx.job.payload);
    if (!parsed.success) {
      throw new JobFailure("invalid_payload", "The producer.chat payload is invalid");
    }
    const payload = parsed.data;
    if (payload.workspaceId !== ctx.job.workspaceId) {
      throw new JobFailure("invalid_payload", "The payload's workspace does not match the job's");
    }

    ctx.emit("status", { state: "starting" });
    const workspace = await ensureWorkspaceWorkspace(options.workspaceRoot, payload.workspaceId);
    const studioProjectId = payload.studioProjectId ?? undefined;
    const shell: ChatShell | null =
      studioProjectId === undefined || options.shell === undefined
        ? null
        : await resolveChatShell(options.shell, payload.studioProject, options.agentHome ?? "");
    if (options.shell?.chatShell === true && studioProjectId !== undefined && shell === null) {
      ctx.log.warn("chatShell is on but cmRoot is missing or not a folder; no shell this turn");
    }
    if (shell !== null) {
      ctx.log.info("chat turn with a shell", { cwd: shell.cwd, skill: shell.skill?.name ?? null });
    }
    const cwd = shell?.cwd ?? workspace.dir;
    const resumeId = payload.producerSessionId ?? options.sessions.get(payload.conversationId);
    const mcp = ctx.credentials.mcp;
    if (mcp === undefined) {
      ctx.log.info("no job token for this turn; the session runs without the knowledge base");
    }

    // The model the owner picked for the whole turn. A producer model leads the turn itself; the
    // second runtime cannot hold the platform tools, so the default model leads and hands it the
    // work.
    const turnModel = payload.model === undefined ? undefined : chatModelById(payload.model);
    const leadModel = turnModel?.runtime === "claude" ? (turnModel.model ?? undefined) : undefined;
    const runtimes = (options.runtimes ?? (() => detectChatRuntimes({})))();
    const routing = (options.routing ?? (() => resolveChatRouting(undefined)))();
    const log = options.log ?? silentLogger;

    // The lead's `delegate` tool, in a project's own chat only.
    let platform: ChatPlatform | null = null;
    if (studioProjectId !== undefined && mcp !== undefined) {
      try {
        platform = await (options.chatPlatform ?? mcpChatPlatform)(mcp);
      } catch (error) {
        ctx.log.warn("the platform could not be opened for delegation records", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const localMcp =
      studioProjectId === undefined
        ? undefined
        : createDelegateMcp({
            ...(ctx.sharedBudget ? { maxParallel: 1 } : {}),
            runtime: options.runtime,
            context: {
              cwd,
              jobType: shell === null ? "producer.chat" : "producer.chat_shell",
              ...(shell === null
                ? {}
                : {
                    shell: {
                      root: shell.root,
                      pathDirs: shell.pathDirs,
                      deniedPaths: shell.deniedPaths,
                    },
                  }),
            },
            runtimes: runtimes.runtimes,
            codexPath: runtimes.codexPath,
            studioProjectId,
            platform,
            activity: (summary) =>
              ctx.emit("tool.activity", { tool: "delegate", summary: summary.slice(0, 500) }),
            log,
            signal: ctx.signal,
          });

    const run = (resume: string | undefined): Promise<ProducerRunResult> =>
      options.runtime.run({
        prompt: payload.text,
        resumeId: resume,
        cwd,
        signal: ctx.signal,
        jobType: shell === null ? "producer.chat" : "producer.chat_shell",
        mcp,
        brief: chatBrief(payload.workspaceId, studioProjectId, {
          stage: payload.stage,
          project: payload.studioProject,
          shell,
          orchestration:
            localMcp === undefined
              ? undefined
              : {
                  messageId: payload.messageId,
                  turnModel: payload.model,
                  mentioned: mentionedChatModels(payload.text),
                  runtimes: runtimes.runtimes,
                  routing,
                },
        }),
        ...(leadModel === undefined ? {} : { model: leadModel }),
        ...(localMcp === undefined ? {} : { localMcp }),
        // The session's project writes are confined to the conversation's own project.
        ...(studioProjectId === undefined ? {} : { mcpScope: { studioProjectId } }),
        ...(shell === null
          ? {}
          : {
              shell: { root: shell.root, pathDirs: shell.pathDirs, deniedPaths: shell.deniedPaths },
            }),
        onEvent: (event) => emitProducerEvent(ctx, event),
        onDelta: (text) => ctx.stream(text),
      });

    let result: ProducerRunResult;
    try {
      result = await runOrRestart(ctx, run, resumeId);
    } finally {
      await platform?.close().catch(() => {});
    }

    try {
      options.sessions.set(payload.conversationId, result.sessionId);
    } catch (error) {
      ctx.log.warn("could not cache the producer session", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    ctx.log.info("producer turn finished", {
      numTurns: result.numTurns,
      resumed: resumeId !== undefined,
    });
    return {
      sdkSessionId: result.sessionId,
      finalText: result.finalText,
      numTurns: result.numTurns,
      durationMs: result.durationMs,
    };
  };
}

/**
 * Runs the turn, resuming `resumeId`. When that session is not on this Mac the turn starts a new
 * one and says so in a `log` event.
 */
async function runOrRestart(
  ctx: JobContext<"producer.chat">,
  run: (resume: string | undefined) => Promise<ProducerRunResult>,
  resumeId: string | undefined,
): Promise<ProducerRunResult> {
  try {
    return await run(resumeId);
  } catch (error) {
    if (
      resumeId === undefined ||
      ctx.signal.aborted ||
      !(error instanceof ProducerError) ||
      error.code !== PRODUCER_ERROR_CODES.sessionNotFound
    ) {
      throw error;
    }
    ctx.log.warn("producer session not found on this Mac; starting a new one");
    ctx.emit("log", {
      level: "warn",
      message: "The earlier producer session was not found on this Mac, so a new one started",
    });
    return run(undefined);
  }
}

function emitProducerEvent(ctx: JobContext<"producer.chat">, event: ProducerEvent): void {
  switch (event.kind) {
    case "session":
      ctx.emit("session", event.data);
      return;
    case "status":
      ctx.emit("status", event.data);
      return;
    case "tool.activity":
      ctx.emit("tool.activity", event.data);
      return;
    case "assistant.message":
      ctx.emit("assistant.message", event.data);
      return;
    case "usage":
      ctx.emit("usage", event.data);
      return;
  }
}
