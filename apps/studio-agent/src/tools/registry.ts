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

interface ToolCommand<T extends RunnableTool> {
  /** The command path after `cm`, such as `["analyze"]`. */
  readonly command: readonly string[];
  /** The flags of the checked arguments, always in the same order. */
  readonly flags: (args: RunnableToolArgs<T>) => string[];
}

const flag = (on: boolean | undefined, name: string): string[] => (on === true ? [name] : []);

/** A number as `cm` reads it; the schemas keep it finite and positive. */
function numeric(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new ToolArgsError("A number argument is out of range");
  }
  return String(value);
}

const valued = (name: string, value: number | string | undefined): string[] =>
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
    flags: (args) => [
      ...valued("--lang", args.lang),
      ...flag(args.force, "--force"),
      ...flag(args.noOcr, "--no-ocr"),
      ...flag(args.noStems, "--no-stems"),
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
export function cmArgv<T extends RunnableTool>(tool: T, args: unknown, target: CmTarget): string[] {
  const parsed = parseToolArgs(tool, args ?? {});
  if (!parsed.success) {
    throw new ToolArgsError(`The arguments of ${tool} are invalid`);
  }
  const definition = TOOL_COMMANDS[tool] as ToolCommand<T>;
  const options = [...definition.command, ...definition.flags(parsed.data), ...CM_OUTPUT_FLAGS];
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
