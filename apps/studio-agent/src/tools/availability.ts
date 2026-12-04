import {
  type AgentCapabilities,
  type Credits,
  RUNNABLE_TOOLS,
  type RunnableTool,
} from "@loomcast/contracts";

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
}

/**
 * Whether this agent has a working `cm`, and which runnable tools it takes. Filled in when
 * `tool.run` is installed; read by `hello` and by the jobs that run `cm` (the eye review needs
 * the same `cm` and its breakdown engine).
 */
export class CmAvailability {
  #probe: CmProbe | null = null;
  readonly #tools = new Set<RunnableTool>();

  /** Records a passed start-up check. Without the breakdown engine `cm.analyze` is left out. */
  set(probe: CmProbe): void {
    this.#probe = probe;
    this.#tools.clear();
    for (const tool of RUNNABLE_TOOLS) {
      if (tool !== "cm.analyze" || probe.analyzeReady) this.#tools.add(tool);
    }
  }

  /** The passed start-up check, or null when `cm` is not usable on this Mac. */
  probe(): CmProbe | null {
    return this.#probe;
  }

  has(tool: RunnableTool): boolean {
    return this.#tools.has(tool);
  }

  /** The runnable tools this agent takes, in registry order. */
  tools(): RunnableTool[] {
    return RUNNABLE_TOOLS.filter((tool) => this.#tools.has(tool));
  }

  /**
   * Stops advertising a tool until the agent starts again and `cm doctor` passes, for example
   * `cm.analyze` after a run failed with `engine_missing`. Returns false when it was not offered.
   */
  withdraw(tool: RunnableTool): boolean {
    return this.#tools.delete(tool);
  }
}

/**
 * `hello.capabilities`: the configured slots per class (the credits are the free ones), the
 * version of the working `cm` or null, and the runnable tools taken.
 */
export function agentCapabilities(slots: Credits, cm: CmAvailability): AgentCapabilities {
  const probe = cm.probe();
  return {
    slots: { ...slots },
    cm: probe === null ? null : { version: probe.cmVersion.slice(0, 64) || "unknown" },
    tools: probe === null ? [] : cm.tools(),
  };
}
