import { z } from "zod";

/**
 * The runtimes a studio agent can run a chat turn or a delegated step on: `claude` is the
 * producer session's own runtime (any of its models), `codex` a second producer runtime the Mac
 * may have installed. A Mac lists the runtimes it has in `hello.capabilities.runtimes`.
 */
export const CHAT_RUNTIMES = ["claude", "codex"] as const;
export const ChatRuntimeSchema = z.enum(CHAT_RUNTIMES);
export type ChatRuntime = (typeof CHAT_RUNTIMES)[number];

export interface ChatModel {
  /** The registry id the web app, MCP and the terminal send, such as `fable-5.2`. */
  readonly id: string;
  /** What the owner reads, such as "Fable 5.2". */
  readonly label: string;
  readonly runtime: ChatRuntime;
  /** The runtime's model id; null for the runtime's own default. */
  readonly model: string | null;
  /** Words in a message that name it, lowercase, such as "fable". */
  readonly aliases: readonly string[];
}

/**
 * The models a project chat can run on. `default` is the Mac's default model of the producer
 * runtime; `codex` runs the second runtime on its default model.
 */
export const CHAT_MODELS = [
  { id: "default", label: "Default", runtime: "claude", model: null, aliases: [] },
  {
    id: "fable-5.2",
    label: "Fable 5.2",
    runtime: "claude",
    model: "claude-fable-5-2",
    aliases: ["fable 5.2", "fable5.2", "fable"],
  },
  {
    id: "opus-5.5",
    label: "Opus 5.5",
    runtime: "claude",
    model: "claude-opus-5-5",
    aliases: ["opus 5.5", "opus5.5", "opus"],
  },
  {
    id: "sonnet-5.5",
    label: "Sonnet 5.5",
    runtime: "claude",
    model: "claude-sonnet-5-5",
    aliases: ["sonnet 5.5", "sonnet5.5", "sonnet"],
  },
  {
    id: "haiku-5.5",
    label: "Haiku 5.5",
    runtime: "claude",
    model: "claude-haiku-5-5",
    aliases: ["haiku 5.5", "haiku5.5", "haiku"],
  },
  { id: "codex", label: "Codex", runtime: "codex", model: null, aliases: ["codex"] },
] as const satisfies readonly ChatModel[];

export type ChatModelId = (typeof CHAT_MODELS)[number]["id"];
export const CHAT_MODEL_IDS = CHAT_MODELS.map((model) => model.id) as [
  ChatModelId,
  ...ChatModelId[],
];
export const ChatModelIdSchema = z.enum(CHAT_MODEL_IDS);

/** The registry entry of an id, or undefined. */
export function chatModelById(id: string): ChatModel | undefined {
  return CHAT_MODELS.find((model) => model.id === id);
}

/** The label of a registry id; the id itself when it is unknown. */
export function chatModelLabel(id: string): string {
  return chatModelById(id)?.label ?? id;
}

/** Whether a Mac with these runtimes can run the model. */
export function chatModelAvailable(id: string, runtimes: readonly ChatRuntime[]): boolean {
  const model = chatModelById(id);
  return model !== undefined && runtimes.includes(model.runtime);
}

/**
 * The models a message names in words ("using Fable 5.2", "with Codex", "ask Opus"), in the order
 * they first appear, each once. Matching is on whole words, case-insensitive.
 */
export function mentionedChatModels(text: string): ChatModelId[] {
  const lower = text.toLowerCase();
  const found: { id: ChatModelId; at: number }[] = [];
  for (const model of CHAT_MODELS) {
    let first = -1;
    for (const alias of model.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = new RegExp(`(^|[^a-z0-9])${escaped}(?![a-z0-9])`).exec(lower);
      if (match !== null) {
        const at = match.index + (match[1]?.length ?? 0);
        if (first < 0 || at < first) first = at;
      }
    }
    if (first >= 0) found.push({ id: model.id, at: first });
  }
  return found.sort((a, b) => a.at - b.at).map((entry) => entry.id);
}

/**
 * What a step's work is, for the routing table: the lead session picks the model of a step the
 * owner did not name a model for by its kind.
 */
export const CHAT_ROUTING_KINDS = [
  "research",
  "script",
  "voice",
  "visuals",
  "3d",
  "code",
  "render",
  "review",
  "other",
] as const;
export const ChatRoutingKindSchema = z.enum(CHAT_ROUTING_KINDS);
export type ChatRoutingKind = (typeof CHAT_ROUTING_KINDS)[number];

/** Which model does each kind of step, unless the owner names one. */
export const ChatRoutingSchema = z.partialRecord(ChatRoutingKindSchema, ChatModelIdSchema);
export type ChatRouting = z.infer<typeof ChatRoutingSchema>;

/**
 * The routing a Mac uses unless its owner changes it: writing and research on the session's own
 * model, 3D and visual polish on Fable 5.2, code-heavy edits on Codex.
 */
export const DEFAULT_CHAT_ROUTING: Readonly<Record<ChatRoutingKind, ChatModelId>> = {
  research: "default",
  script: "default",
  voice: "default",
  visuals: "fable-5.2",
  "3d": "fable-5.2",
  code: "codex",
  render: "default",
  review: "default",
  other: "default",
};

/** The default routing with the Mac's own choices on top. */
export function resolveChatRouting(
  overrides: ChatRouting | undefined,
): Record<ChatRoutingKind, ChatModelId> {
  return { ...DEFAULT_CHAT_ROUTING, ...(overrides ?? {}) };
}
