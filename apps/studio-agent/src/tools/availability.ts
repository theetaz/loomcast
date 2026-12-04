import {
  type AgentCapabilities,
  type Credits,
  RESEARCH_REQUIRED_CM_COMMANDS,
  RESEARCH_TOOLS,
  type ResearchTool,
  RUNNABLE_TOOLS,
  type RunnableTool,
} from "@loomcast/contracts";

/** A tool this agent may take: a studio tool (`tool.run`) or a research tool (`research.run`). */
export type AgentTool = RunnableTool | ResearchTool;

/** What the start-up check found out about `cm`. */
export interface CmProbe {
  readonly cmPath: string;
  /** The Content Machine workspace root, resolved. */
  readonly cmRoot: string;
  /** Pass `cmRoot` to `cm` as `CM_ROOT` (set when the config names it). */
  readonly setCmRoot: boolean;
  /** `cm --version`, sent with every result and in `hello`. */
  readonly cmVersion: string;
  /**
   * Whether `cm doctor` found the breakdown engine set up. A `cm` too old to report the check
   * counts as ready.
   */
  readonly analyzeReady: boolean;
  /**
   * The catalogue commands `cm tools ls --json` lists as built (`status: "done"`), such as
   * `cm.extract`. Empty, or absent, for a `cm` without the catalogue: it then gets no research
   * work and no intel flags.
   */
  readonly commands?: readonly string[];
}

/** Whether `cm` lists every command the research tools need (`RESEARCH_REQUIRED_CM_COMMANDS`). */
export function researchReady(probe: CmProbe): boolean {
  const commands = new Set(probe.commands ?? []);
  return RESEARCH_REQUIRED_CM_COMMANDS.every((command) => commands.has(command));
}

/**
 * Whether this agent has a working `cm`, and which runnable and research tools it takes. Filled
 * in when `tool.run` is installed; read by `hello` and by the jobs that run `cm` (the eye review
 * needs the same `cm` and its breakdown engine, `research.run` the research commands).
 */
export class CmAvailability {
  #probe: CmProbe | null = null;
  readonly #tools = new Set<AgentTool>();

  /**
   * Records a passed start-up check. Without the breakdown engine `cm.analyze` is left out; the
   * research tools are taken only when `cm` lists every command they need.
   */
  set(probe: CmProbe): void {
    this.#probe = probe;
    this.#tools.clear();
    for (const tool of RUNNABLE_TOOLS) {
      if (tool !== "cm.analyze" || probe.analyzeReady) this.#tools.add(tool);
    }
    if (researchReady(probe)) {
      for (const tool of RESEARCH_TOOLS) this.#tools.add(tool);
    }
  }

  /** The passed start-up check, or null when `cm` is not usable on this Mac. */
  probe(): CmProbe | null {
    return this.#probe;
  }

  has(tool: AgentTool): boolean {
    return this.#tools.has(tool);
  }

  /** Whether the working `cm` lists a catalogue command as built, such as `cm.library.prune`. */
  supports(command: string): boolean {
    return this.#probe?.commands?.includes(command) ?? false;
  }

  /** The tools this agent takes: the runnable ones, then the research ones, in registry order. */
  tools(): AgentTool[] {
    return [...RUNNABLE_TOOLS, ...RESEARCH_TOOLS].filter((tool) => this.#tools.has(tool));
  }

  /** The research tools this agent takes, in registry order. */
  researchTools(): ResearchTool[] {
    return RESEARCH_TOOLS.filter((tool) => this.#tools.has(tool));
  }

  /**
   * Stops advertising a tool until the agent starts again and `cm doctor` passes, for example
   * `cm.analyze` after a run failed with `engine_missing`. Returns false when it was not offered.
   */
  withdraw(tool: AgentTool): boolean {
    return this.#tools.delete(tool);
  }
}

/**
 * `hello.capabilities`: the configured slots per class (the credits are the free ones), the
 * version of the working `cm` or null, and the runnable and research tools taken.
 */
export function agentCapabilities(slots: Credits, cm: CmAvailability): AgentCapabilities {
  const probe = cm.probe();
  return {
    slots: { ...slots },
    cm: probe === null ? null : { version: probe.cmVersion.slice(0, 64) || "unknown" },
    tools: probe === null ? [] : cm.tools(),
  };
}
