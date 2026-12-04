import { parseToolArgs, type RunnableTool, type RunnableToolArgs } from "@loomcast/contracts";

// The fixed table of studio tools: for each runnable tool, the `cm` command it runs and the flags
// its typed arguments map to. Nothing from a job reaches `cm` except these flags and the target,
// which always comes after `--`, so no value can add a flag.

/** Flags every run gets: one JSON document on stdout and progress as JSON lines on stderr. */
export const CM_OUTPUT_FLAGS = ["--json", "--progress", "ndjson"] as const;

/**
 * Flags that are never passed: they would use the owner's logged-in browser session. A post that
 * needs a login fails with `login_required` and is analysed on the Mac by hand.
 */
export const FORBIDDEN_CM_FLAGS = ["--deep", "--cookies"] as const;

/** What `cm` runs on: a checked public post link, a local file, or nothing. */
export type CmTarget =
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "none" };

/** What the agent's `cm` can do beyond the tool's own flags. */
export interface CmFeatures {
  /**
   * `cm analyze --intel` writes the research intel and keyframes (a `cm` that lists
   * `cm signature`). An older `cm` would refuse the flag, so it is never passed to one.
   */
  readonly intel?: boolean;
}

interface ToolCommand<T extends RunnableTool> {
  /** The command path after `cm`, such as `["analyze"]`. */
  readonly command: readonly string[];
  /** The flags of the checked arguments, always in the same order. */
  readonly flags: (args: RunnableToolArgs<T>, features: CmFeatures) => string[];
}

const flag = (on: boolean | undefined, name: string): string[] => (on === true ? [name] : []);

/** A number as `cm` reads it; the schemas keep it finite and positive. */
function numeric(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new ToolArgsError("A number argument is out of range");
  }
  return String(value);
}

/** `--name=value` when the value is set; numbers are checked to be finite and not negative. */
export const valued = (name: string, value: number | string | undefined): string[] =>
  value === undefined ? [] : [`${name}=${typeof value === "number" ? numeric(value) : value}`];

export const TOOL_COMMANDS: { readonly [T in RunnableTool]: ToolCommand<T> } = {
  "cm.download": {
    command: ["download"],
    flags: (args) => [...flag(args.infoOnly, "--info-only"), ...flag(args.force, "--force")],
  },
  "cm.decode": {
    command: ["decode"],
    flags: (args) => [
      ...flag(args.force, "--force"),
      ...valued("--interval", args.interval),
      ...valued("--max-frames", args.maxFrames),
    ],
  },
  "cm.analyze": {
    command: ["analyze"],
    // `--intel` is on unless the run asked for no intel (`noIntel`), where `cm` has it.
    flags: (args, features) => [
      ...valued("--lang", args.lang),
      ...flag(args.force, "--force"),
      ...flag(args.noOcr, "--no-ocr"),
      ...flag(args.noStems, "--no-stems"),
      ...flag(features.intel === true && args.noIntel !== true, "--intel"),
    ],
  },
};

/** The arguments did not pass the tool's schema. */
export class ToolArgsError extends Error {
  override readonly name = "ToolArgsError";
}

/**
 * The full argument vector of one run, without the binary: the command, the flags of `args`
 * (checked again against the tool's schema), the output flags, then `--` and the target.
 */
export function cmArgv<T extends RunnableTool>(
  tool: T,
  args: unknown,
  target: CmTarget,
  features: CmFeatures = {},
): string[] {
  const parsed = parseToolArgs(tool, args ?? {});
  if (!parsed.success) {
    throw new ToolArgsError(`The arguments of ${tool} are invalid`);
  }
  const definition = TOOL_COMMANDS[tool] as ToolCommand<T>;
  const options = [
    ...definition.command,
    ...definition.flags(parsed.data, features),
    ...CM_OUTPUT_FLAGS,
  ];
  for (const option of options) {
    if (FORBIDDEN_CM_FLAGS.some((name) => option === name || option.startsWith(`${name}=`))) {
      throw new ToolArgsError(`${option} is never passed to cm`);
    }
  }
  switch (target.kind) {
    case "url":
      return [...options, "--", target.url];
    case "file":
      return [...options, "--", target.path];
    case "none":
      return options;
  }
}

// What each tool's run uploads (spec decision 12: a bounded set). Text is sent inline up to the
// artifact text cap; images and videos are uploaded as `studio` assets. Not uploaded: the full
// `breakdown.json`, the stems, `sfx/`, `report.html` and every other file; the run's
// `data.cmItem` says where they are on the Mac.

/** Where a rule's files are: the item folder, or its `analysis/` folder. */
export type OutputBase = "item" | "analysis";

export type OutputRule =
  /** One text file sent inline. `transcript` renders `transcript.json` as timed plain text. */
  | {
      readonly type: "text";
      readonly role: string;
      readonly kind: "document" | "data";
      readonly base: OutputBase;
      readonly file: string;
      readonly required: boolean;
      /**
       * `transcript` renders `transcript.json` as timed plain text; `intel` maps cm's intel onto
       * `PostIntel` v1 (an intel that cannot be mapped is left out with a warning).
       */
      readonly render?: "transcript" | "intel";
      /** The artifact's title; defaults to the file name. */
      readonly title?: string;
    }
  /** One image file. */
  | {
      readonly type: "image";
      readonly role: string;
      readonly base: OutputBase;
      readonly file: string;
    }
  /** Images in a folder whose names match, sorted by name, at most `max`, evenly spread. */
  | {
      readonly type: "images";
      readonly role: string;
      readonly base: OutputBase;
      readonly folder: string;
      readonly pattern: RegExp;
      readonly max: number;
    }
  /** The media files `meta.json` names, only for a link target, each at most `maxBytes`. */
  | { readonly type: "media"; readonly role: string; readonly maxBytes: number };

const MiB = 1024 * 1024;

/** The most frames a decode uploads. */
export const DECODE_FRAMES_MAX = 24;
/** The most shot contact sheets an analysis uploads. */
export const ANALYSIS_SHOTS_MAX = 40;
/** The largest downloaded video uploaded. */
export const DOWNLOAD_MEDIA_MAX_BYTES = 300 * MiB;
/** The largest image uploaded. */
export const IMAGE_MAX_BYTES = 20 * MiB;

export const TOOL_OUTPUTS: { readonly [T in RunnableTool]: readonly OutputRule[] } = {
  "cm.download": [
    {
      type: "text",
      role: "download.meta",
      kind: "data",
      base: "item",
      file: "meta.json",
      required: true,
    },
    { type: "media", role: "download.media", maxBytes: DOWNLOAD_MEDIA_MAX_BYTES },
  ],
  "cm.decode": [
    {
      type: "text",
      role: "decode.transcript",
      kind: "document",
      base: "item",
      file: "transcript.json",
      required: false,
      render: "transcript",
      title: "transcript.txt",
    },
    {
      type: "text",
      role: "decode.timeline",
      kind: "data",
      base: "item",
      file: "timeline.json",
      required: true,
    },
    {
      type: "images",
      role: "decode.frames",
      base: "item",
      folder: "frames",
      pattern: /^t\d+\.\d+\.(jpe?g|png|webp)$/i,
      max: DECODE_FRAMES_MAX,
    },
  ],
  "cm.analyze": [
    {
      type: "text",
      role: "analysis.workflow",
      kind: "document",
      base: "analysis",
      file: "workflow.md",
      required: true,
    },
    {
      type: "text",
      role: "analysis.video",
      kind: "document",
      base: "analysis",
      file: "VIDEO.md",
      required: false,
    },
    {
      type: "text",
      role: "analysis.report",
      kind: "document",
      base: "analysis",
      file: "report.md",
      required: false,
    },
    {
      type: "text",
      role: "analysis.script",
      kind: "document",
      base: "analysis",
      file: "voiceover.txt",
      required: false,
    },
    { type: "image", role: "analysis.storyboard", base: "analysis", file: "storyboard.jpg" },
    {
      type: "images",
      role: "analysis.shots",
      base: "analysis",
      folder: "shots",
      // The contact sheet of each shot; its first, last and element frames stay on the Mac.
      pattern: /^shot_\d+\.(jpe?g|png|webp)$/i,
      max: ANALYSIS_SHOTS_MAX,
    },
    {
      type: "text",
      role: "analysis.workflow-data",
      kind: "data",
      base: "analysis",
      file: "workflow.json",
      required: false,
    },
    // Written with `--intel`: the post's research intel, which the server stores as research,
    // and its keyframe sprite. An older `cm` writes neither, and the run succeeds without them.
    {
      type: "text",
      role: "analysis.intel",
      kind: "data",
      base: "analysis",
      file: "intel.json",
      required: false,
      render: "intel",
    },
    { type: "image", role: "analysis.keyframes", base: "analysis", file: "keyframes.webp" },
  ],
};
