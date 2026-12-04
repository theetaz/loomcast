import { z } from "zod";
import type { ProgressStepKey } from "../pipeline/progress";

/**
 * Tools Loomcast can run on a studio agent, as `tool.run` jobs. Each is one `cm` command with typed
 * arguments; the agent maps them to fixed flags and never runs a shell. Never runnable from the
 * platform: `cm post schedule|reschedule|cancel`, `cm brand new`, `cm skills sync`,
 * `cm loomcast call`, `cm serve`, `cm cookies`, and `--deep` or `--cookies` on any command.
 */
export const RUNNABLE_TOOLS = ["cm.download", "cm.decode", "cm.analyze"] as const;
export const RunnableToolSchema = z.enum(RUNNABLE_TOOLS);
export type RunnableTool = (typeof RUNNABLE_TOOLS)[number];

export function isRunnableTool(value: string): value is RunnableTool {
  return (RUNNABLE_TOOLS as readonly string[]).includes(value);
}

/** What a runnable tool runs on: a source that is a link or a file, or nothing. */
export type RunnableToolTarget = "source" | "none";

export interface RunnableToolDefinition {
  /**
   * Schema of `args`: a strict object of enums, numbers and booleans only. Never a path, a flag
   * string or free text, so no argument can carry a secret or add a flag.
   */
  readonly args: z.ZodObject;
  readonly target: RunnableToolTarget;
  /** The stage a run is filed under when the request names none. */
  readonly stage: ProgressStepKey;
  /** The agent stops the tool after this long. */
  readonly timeoutMs: number;
  /** For buttons, such as "Analyse". */
  readonly label: string;
  /** One line for buttons, the tools catalogue and MCP. */
  readonly description: string;
}

/** The runnable tools and their arguments. The server and the studio agent both check against it. */
export const toolRegistry = {
  "cm.download": {
    args: z.strictObject({
      infoOnly: z.boolean().optional().describe("Fetch the post's details without the media."),
      force: z.boolean().optional().describe("Download again even when the item exists."),
    }),
    target: "source",
    stage: "research",
    timeoutMs: 10 * 60_000,
    label: "Download",
    description: "Download a public post and its details into the studio Mac's library.",
  },
  "cm.decode": {
    args: z.strictObject({
      force: z.boolean().optional().describe("Decode again even when the outputs exist."),
      interval: z.number().min(0.2).max(10).optional().describe("Seconds between sampled frames."),
      maxFrames: z.number().int().min(1).max(200).optional().describe("Most frames to sample."),
    }),
    target: "source",
    stage: "research",
    timeoutMs: 20 * 60_000,
    label: "Decode",
    description:
      "Split a video into its transcript, scene cuts, sampled frames and one merged timeline.",
  },
  "cm.analyze": {
    args: z.strictObject({
      lang: z.enum(["en", "zh"]).optional().describe("The spoken language, when known."),
      force: z.boolean().optional().describe("Analyse again even when a report exists."),
      noOcr: z.boolean().optional().describe("Skip reading on-screen text."),
      noStems: z.boolean().optional().describe("Skip splitting voice, music and effects."),
      noIntel: z
        .boolean()
        .optional()
        .describe("Skip writing the post's research intel and keyframe sprite."),
    }),
    target: "source",
    stage: "research",
    timeoutMs: 30 * 60_000,
    label: "Analyse",
    description: "Break a video down shot by shot and write how it was made and how to remake it.",
  },
} as const satisfies { readonly [T in RunnableTool]: RunnableToolDefinition };

export type ToolRegistry = typeof toolRegistry;
export type RunnableToolArgs<T extends RunnableTool> = z.output<ToolRegistry[T]["args"]>;

/** The registry seen per tool, so generic lookups keep the args type. */
const typedToolRegistry: {
  readonly [T in RunnableTool]: { readonly args: z.ZodType<RunnableToolArgs<T>> };
} = toolRegistry;

export function getRunnableTool(tool: RunnableTool): RunnableToolDefinition {
  return toolRegistry[tool];
}

/** Checks `args` against the schema of `tool`. */
export function parseToolArgs<T extends RunnableTool>(
  tool: T,
  args: unknown,
): z.ZodSafeParseResult<RunnableToolArgs<T>> {
  return typedToolRegistry[tool].args.safeParse(args);
}

/** The arguments of `tool` as JSON Schema, for forms in the web app and the tools catalogue. */
export function toolArgsJsonSchema(tool: RunnableTool): Record<string, unknown> {
  return z.toJSONSchema(toolRegistry[tool].args, { io: "input" }) as Record<string, unknown>;
}

/**
 * Adds an issue at `path` for each problem of `args` against the schema of `tool`. Used by the run
 * request and the `tool.run` payload.
 */
export function checkToolArgs(
  tool: RunnableTool,
  args: unknown,
  ctx: z.RefinementCtx,
  path: PropertyKey[] = ["args"],
): void {
  const parsed = parseToolArgs(tool, args ?? {});
  if (parsed.success) return;
  for (const issue of parsed.error.issues) {
    ctx.addIssue({ code: "custom", message: issue.message, path: [...path, ...issue.path] });
  }
}

/**
 * A tool's id in the tools catalogue: the command path joined by dots, such as `cm.voice.clone`.
 * Any catalogue tool can be recorded as run by an outside agent; only `RUNNABLE_TOOLS` run here.
 */
export const ToolIdSchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*){0,4}$/, {
    message: "Use the command path joined by dots, such as cm.voice.clone",
  });
export type ToolId = z.infer<typeof ToolIdSchema>;
