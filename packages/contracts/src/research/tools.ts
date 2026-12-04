import { z } from "zod";
import { StudioSourceUrlSchema } from "../util/source-url";
import { IntelDepthSchema } from "./intel";
import { RESEARCH_HANDLE_RE, ResearchPlatformSchema } from "./research";

// The research tools a studio agent runs as `research.run` jobs (spec 6b). Each is one `cm`
// command with typed arguments that the agent maps to fixed flags, never through a shell and never
// with `--deep` or `--cookies`:
//
//   research page --pipeline list --scan=<n> [--tab=<t>] [--since=<d>] --json --progress ndjson -- <profile url>
//   extract --depth=<d> [--lang=<l>] [--max-duration=<s>] --cleanup=all --json --progress ndjson -- <url>
//
// The profile URL is built by the agent from the target's platform and handle
// (`researchProfileUrl`); free text never reaches argv.

export const RESEARCH_TOOLS = ["cm.research.page", "cm.extract"] as const;
export const ResearchToolSchema = z.enum(RESEARCH_TOOLS);
export type ResearchTool = (typeof RESEARCH_TOOLS)[number];

export function isResearchTool(value: string): value is ResearchTool {
  return (RESEARCH_TOOLS as readonly string[]).includes(value);
}

/**
 * The catalogue commands an agent's `cm` must list (`cm tools ls --json`, `tools[].id` with
 * status `done`) before it advertises the research tools: `cm extract` writes its keyframes with
 * `cm signature`, so a `cm` without both gets no research work.
 */
export const RESEARCH_REQUIRED_CM_COMMANDS = ["cm.extract", "cm.signature"] as const;

/** What a research tool runs on: a page (`profile`) or one post (`url`). */
export type ResearchToolTarget = "profile" | "url";

export interface ResearchToolDefinition {
  /** A strict object of enums and numbers only: no path, flag or free text. */
  readonly args: z.ZodObject;
  readonly target: ResearchToolTarget;
  /** The agent stops the tool after this long. */
  readonly timeoutMs: number;
  /** For rows, such as "List" or "Extract". */
  readonly label: string;
  readonly description: string;
}

export const researchToolRegistry = {
  "cm.research.page": {
    args: z.strictObject({
      scan: z.number().int().min(10).max(200).describe("Most recent posts to list."),
      tab: z
        .enum(["all", "posts", "reels", "videos", "shorts"])
        .optional()
        .describe("The profile tab to list, where the platform has tabs."),
      since: z.enum(["30d", "90d", "365d"]).optional().describe("Only posts this recent."),
    }),
    target: "profile",
    timeoutMs: 10 * 60_000,
    label: "List",
    description: "List a page's profile and recent posts with their numbers, downloading nothing.",
  },
  "cm.extract": {
    args: z.strictObject({
      depth: IntelDepthSchema.describe(
        "quick measures only; full breaks the post down shot by shot.",
      ),
      lang: z.enum(["en", "zh"]).optional().describe("The spoken language, when known."),
      maxDurationS: z
        .number()
        .int()
        .min(30)
        .max(900)
        .optional()
        .describe("Refuse posts longer than this many seconds."),
    }),
    target: "url",
    timeoutMs: 20 * 60_000,
    label: "Extract",
    description:
      "Extract one post's intel, keyframe sprite and cover, then delete the downloaded media.",
  },
} as const satisfies { readonly [T in ResearchTool]: ResearchToolDefinition };

export type ResearchToolRegistry = typeof researchToolRegistry;
export type ResearchToolArgs<T extends ResearchTool> = z.output<ResearchToolRegistry[T]["args"]>;

const typedResearchToolRegistry: {
  readonly [T in ResearchTool]: { readonly args: z.ZodType<ResearchToolArgs<T>> };
} = researchToolRegistry;

export function parseResearchToolArgs<T extends ResearchTool>(
  tool: T,
  args: unknown,
): z.ZodSafeParseResult<ResearchToolArgs<T>> {
  return typedResearchToolRegistry[tool].args.safeParse(args);
}

/** A page's handle as a target: lowercase, without `@`, and passing `RESEARCH_HANDLE_RE`. */
const TargetHandleSchema = z
  .string()
  .regex(RESEARCH_HANDLE_RE, { message: "Not a handle the platforms allow" })
  .refine((handle) => handle === handle.toLowerCase() && !handle.startsWith("-"), {
    message: "Use the stored handle: lowercase, not starting with -",
  });

/**
 * What a research job runs on: a page, whose profile URL the agent builds, or one public post
 * link (checked again by the agent with `isStudioSourceUrl`).
 */
export const ResearchRunTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("profile"),
    platform: ResearchPlatformSchema,
    handle: TargetHandleSchema,
  }),
  z.object({ kind: z.literal("url"), url: StudioSourceUrlSchema }),
]);
export type ResearchRunTarget = z.infer<typeof ResearchRunTargetSchema>;
