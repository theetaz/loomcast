import {
  isStudioSourceUrl,
  parseResearchToolArgs,
  type ResearchRunTarget,
  type ResearchTool,
  type ResearchToolArgs,
} from "@loomcast/contracts";
import { profileUrlFor } from "./profile-url";
import { CM_OUTPUT_FLAGS, FORBIDDEN_CM_FLAGS, ToolArgsError, valued } from "./registry";

// The fixed table of research tools (`research.run`): the `cm` command each runs and the flags its
// typed arguments map to (spec 6b). As for studio tools, nothing from a job reaches `cm` except
// these flags and the target, which always comes last after `--`:
//
//   research page --pipeline list --scan=<n> [--tab=<t>] [--since=<d>] --json --progress ndjson -- <profile url>
//   extract --depth=<d> [--lang=<l>] [--max-duration=<s>] --cleanup=all --json --progress ndjson -- <url>

interface ResearchCommand<T extends ResearchTool> {
  /** The command path and fixed options after `cm`. */
  readonly command: readonly string[];
  /** The flags of the checked arguments, always in the same order. */
  readonly flags: (args: ResearchToolArgs<T>) => string[];
}

export const RESEARCH_COMMANDS: { readonly [T in ResearchTool]: ResearchCommand<T> } = {
  "cm.research.page": {
    command: ["research", "page", "--pipeline", "list"],
    flags: (args) => [
      ...valued("--scan", args.scan),
      ...valued("--tab", args.tab),
      ...valued("--since", args.since),
    ],
  },
  "cm.extract": {
    command: ["extract"],
    // `--cleanup=all` is fixed: an extraction keeps only `meta.json` and `intel/` on the Mac.
    flags: (args) => [
      ...valued("--depth", args.depth),
      ...valued("--lang", args.lang),
      ...valued("--max-duration", args.maxDurationS),
      "--cleanup=all",
    ],
  },
};

/** What `cm` runs on, as the agent checked it: a profile URL it built, or a public post link. */
export function researchTargetArg(tool: ResearchTool, target: ResearchRunTarget): string {
  const wants = tool === "cm.research.page" ? "profile" : "url";
  if (target.kind !== wants) {
    throw new ToolArgsError(`${tool} runs on a ${wants}`);
  }
  if (target.kind === "profile") {
    return profileUrlFor(target.platform, target.handle);
  }
  if (!isStudioSourceUrl(target.url)) {
    throw new ToolArgsError("Only a public post link is extracted");
  }
  return target.url;
}

/**
 * The full argument vector of one research run, without the binary: the command, the flags of
 * `args` (checked again against the tool's schema), the output flags, then `--` and the target.
 */
export function researchArgv<T extends ResearchTool>(
  tool: T,
  args: unknown,
  target: ResearchRunTarget,
): string[] {
  const parsed = parseResearchToolArgs(tool, args ?? {});
  if (!parsed.success) {
    throw new ToolArgsError(`The arguments of ${tool} are invalid`);
  }
  const definition = RESEARCH_COMMANDS[tool] as ResearchCommand<T>;
  const options = [...definition.command, ...definition.flags(parsed.data), ...CM_OUTPUT_FLAGS];
  for (const option of options) {
    if (FORBIDDEN_CM_FLAGS.some((name) => option === name || option.startsWith(`${name}=`))) {
      throw new ToolArgsError(`${option} is never passed to cm`);
    }
  }
  return [...options, "--", researchTargetArg(tool, target)];
}
